"""Concurrent job execution.

Users submit many tasks at once; the JobManager runs up to JOB_MAX_CONCURRENCY of them in parallel
(asyncio), honouring priority (1 = highest) and dependencies (a job starts only after every job it
depends on has completed; its prerequisites' results are passed in as context).

Guarantees:
- State lives in the database, so the queue survives restarts; jobs that were running when the
  process died are re-queued on startup.
- Jobs are claimed with a conditional UPDATE (status='queued' -> 'running'), so two dispatchers or
  API replicas sharing the database never execute the same job twice.
- A job is only marked `completed` after its run finished successfully and its output was stored.
- Failures are retried up to `max_attempts`; dependents of a failed/cancelled job fail with a reason.

The executor interface (`_execute`) is deliberately small so the in-process pool can be swapped for
Celery/Dramatiq workers on Redis when horizontal scaling is needed.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime

from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..hosting import abandoned
from ..models import Job, Run, dumps, iso, loads
from ..schemas import ChatRequest
from .events import bus, run_in_loop
from .notifications import notify

log = logging.getLogger("copilot.jobs")

ACTIVE = {"queued", "paused", "running"}
TERMINAL = {"completed", "failed", "cancelled"}


def job_dict(j: Job) -> dict:
    return {"id": j.id, "title": j.title, "prompt": j.prompt, "agent": j.agent, "priority": j.priority,
            "status": j.status, "depends_on": loads(j.depends_on, []), "attempts": j.attempts,
            "max_attempts": j.max_attempts, "conversation_id": j.conversation_id, "run_id": j.run_id,
            "result": j.result, "error": j.error, "created_at": iso(j.created_at),
            "workflow_id": j.workflow_id, "workflow_run": j.workflow_run,
            "started_at": iso(j.started_at), "finished_at": iso(j.finished_at)}


class JobError(ValueError):
    pass


class JobManager:
    def __init__(self, session_factory=SessionLocal, concurrency: int | None = None):
        self.session_factory = session_factory
        self.concurrency = concurrency or settings.job_max_concurrency
        self._running: dict[str, asyncio.Task] = {}
        self._wake = asyncio.Event()
        self._dispatcher: asyncio.Task | None = None
        self._event_loop: asyncio.AbstractEventLoop | None = None
        self._stopping = False

    # ------------------------------------------------------------ lifecycle
    async def start(self) -> None:
        self._stopping = False
        self._wake = asyncio.Event()  # bind to the running loop
        self._event_loop = asyncio.get_running_loop()
        self.recover()
        self._dispatcher = asyncio.create_task(self._loop(), name="job-dispatcher")
        log.info("Job manager started (concurrency=%s)", self.concurrency)

    async def stop(self) -> None:
        """Graceful shutdown: running jobs are interrupted and put back in the queue."""
        self._stopping = True
        if self._dispatcher:
            self._dispatcher.cancel()
        tasks = list(self._running.values())
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if self._dispatcher:
            await asyncio.gather(self._dispatcher, return_exceptions=True)

    def recover(self) -> int:
        with self.session_factory() as db:
            n = db.query(Job).filter(Job.status == "running", abandoned(Job.started_at)).update(
                {"status": "queued"}, synchronize_session=False)
            db.commit()
        if n:
            log.warning("Re-queued %s job(s) interrupted by a restart", n)
        return n

    def wake(self) -> None:
        """Safe to call from any thread (sync endpoints run in a worker pool)."""
        run_in_loop(self._event_loop, self._wake.set)

    @property
    def running_ids(self) -> list[str]:
        return list(self._running)

    # ----------------------------------------------------------- user API
    def submit(self, db: Session, user_id: str, *, title: str, prompt: str, agent: str = "auto", priority: int = 5,
               depends_on: list[str] | None = None, max_attempts: int | None = None) -> Job:
        deps = list(dict.fromkeys(depends_on or []))
        if deps:
            found = db.query(Job).filter(Job.id.in_(deps), Job.user_id == user_id).count()
            if found != len(deps):
                raise JobError("Every dependency must be one of your existing jobs.")
        job = Job(user_id=user_id, title=title, prompt=prompt, agent=agent, priority=priority,
                  depends_on=dumps(deps), max_attempts=max_attempts or settings.job_max_attempts)
        db.add(job)
        db.commit()
        self._publish(job)
        self.wake()
        return job

    def cancel(self, db: Session, job: Job) -> Job:
        if job.status in {"queued", "paused"}:
            self._finish(db, job, "cancelled", error="Cancelled by user.")
        elif job.status == "running":
            task = self._running.get(job.id)
            if task:
                run_in_loop(self._event_loop, task.cancel)  # _execute records the cancellation
            else:  # claimed by another process: mark it; that worker's result will be discarded
                self._finish(db, job, "cancelled", error="Cancelled by user.")
        else:
            raise JobError(f"A {job.status} job cannot be cancelled.")
        return job

    def pause(self, db: Session, job: Job) -> Job:
        if job.status != "queued":
            raise JobError("Only queued jobs can be paused (a running job can be cancelled).")
        job.status = "paused"
        db.commit()
        self._publish(job)
        return job

    def resume(self, db: Session, job: Job) -> Job:
        if job.status != "paused":
            raise JobError("Only paused jobs can be resumed.")
        job.status = "queued"
        db.commit()
        self._publish(job)
        self.wake()
        return job

    def retry(self, db: Session, job: Job) -> Job:
        if job.status not in {"failed", "cancelled"}:
            raise JobError("Only failed or cancelled jobs can be retried.")
        job.status, job.attempts, job.error, job.finished_at = "queued", 0, "", None
        db.commit()
        self._publish(job)
        self.wake()
        return job

    def set_priority(self, db: Session, job: Job, priority: int) -> Job:
        job.priority = priority
        db.commit()
        self._publish(job)
        self.wake()
        return job

    # ------------------------------------------------------------ dispatch
    async def _loop(self) -> None:
        while True:
            try:
                self.dispatch_once()
            except Exception:  # noqa: BLE001 - the dispatcher must never die
                log.exception("Dispatcher error")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=2.0)
            except TimeoutError:
                pass
            self._wake.clear()

    def dispatch_once(self) -> int:
        from . import control

        control.beat("jobs", 2.0)
        if control.is_halted():  # emergency stop: nothing new starts until operations are resumed
            return 0
        free = self.concurrency - len(self._running)
        if free <= 0 or self._stopping:
            return 0
        started = 0
        with self.session_factory() as db:
            queued = (db.query(Job).filter(Job.status == "queued")
                      .order_by(Job.priority, Job.created_at).limit(200).all())
            blocked = None
            for job in queued:
                if started >= free:
                    break
                if job.agent.startswith("ma-"):  # a paused or stopped control-center agent starts nothing new
                    if blocked is None:
                        from ..fleet.service import blocked_agents

                        blocked = blocked_agents(db)
                    if job.agent in blocked:
                        continue
                deps = loads(job.depends_on, [])
                if deps:
                    states = dict(db.query(Job.id, Job.status).filter(Job.id.in_(deps)).all())
                    broken = [d for d in deps if states.get(d, "cancelled") in {"failed", "cancelled"}]
                    if broken:
                        self._finish(db, job, "failed", error=f"Prerequisite job {broken[0][:8]} failed or was cancelled.")
                        continue
                    if any(states[d] != "completed" for d in deps):
                        continue
                claimed = (db.query(Job).filter(Job.id == job.id, Job.status == "queued")
                           .update({"status": "running", "started_at": datetime.now(UTC),
                                    "attempts": Job.attempts + 1}, synchronize_session=False))
                db.commit()
                if claimed != 1:
                    continue
                db.refresh(job)
                self._publish(job)
                self._running[job.id] = asyncio.create_task(self._execute(job.id), name=f"job-{job.id[:8]}")
                started += 1
        return started

    async def _execute(self, job_id: str) -> None:
        from .chat_service import execute_chat  # local import: avoids a cycle at module load

        db = self.session_factory()
        try:
            job = db.get(Job, job_id)
            prompt = self._prompt_with_dependencies(db, job)

            async def forward(event: dict) -> None:
                bus.publish(job.user_id, {"type": "job_event", "job_id": job.id, "event": event})

            try:
                resp = await asyncio.wait_for(
                    execute_chat(db, ChatRequest(message=prompt[:12000], agent=job.agent), job.user_id,
                                 sink=forward, title=job.title, interactive=False),
                    timeout=settings.job_timeout_seconds)
            except asyncio.CancelledError:
                db.rollback()
                db.refresh(job)
                if self._stopping:
                    job.status = "queued"  # resume after restart
                    db.commit()
                else:
                    self._finish(db, job, "cancelled", error="Cancelled by user.")
                raise
            except TimeoutError:
                self._failed_attempt(db, job, f"Timed out after {settings.job_timeout_seconds}s.")
                return
            except Exception as exc:  # noqa: BLE001
                log.exception("Job %s crashed", job_id)
                self._failed_attempt(db, job, f"{type(exc).__name__}: {exc}"[:2000])
                return

            db.refresh(job)
            job.conversation_id, job.run_id = resp.conversation_id, resp.run_id
            if job.status == "cancelled":  # cancelled from another process meanwhile
                db.commit()
                return
            if resp.status == "completed":
                job.result = resp.response
                self._finish(db, job, "completed")
            else:
                job.result = resp.response
                run = db.get(Run, resp.run_id)
                self._failed_attempt(db, job, (run.error if run and run.error else "The run reported a failure.")[:2000])
        finally:
            self._running.pop(job_id, None)
            db.close()
            self.wake()

    # -------------------------------------------------------------- helpers
    @staticmethod
    def _prompt_with_dependencies(db: Session, job: Job) -> str:
        deps = loads(job.depends_on, [])
        if not deps:
            return job.prompt
        rows = db.query(Job).filter(Job.id.in_(deps)).all()
        context = "\n\n".join(f"[{r.title}]\n{r.result[:3000]}" for r in rows)
        return f"{job.prompt}\n\nResults from prerequisite tasks (use them as input):\n{context}"

    def _failed_attempt(self, db: Session, job: Job, error: str) -> None:
        job.error = error
        if job.attempts < job.max_attempts and not self._stopping:
            job.status = "queued"
            db.commit()
            self._publish(job)
        else:
            self._finish(db, job, "failed", error=error)

    def _finish(self, db: Session, job: Job, status: str, error: str = "") -> None:
        job.status, job.finished_at = status, datetime.now(UTC)
        if error:
            job.error = error
        db.commit()
        self._publish(job)
        if job.workflow_run:  # workflow steps report to their workflow (one summary per run, not per step)
            from .workflows import on_job_finished

            try:
                on_job_finished(db, job)
            except Exception:  # noqa: BLE001 - bookkeeping must never break the job manager
                log.exception("Workflow bookkeeping failed for job %s", job.id)
            return
        try:  # a support case's Resolution Agent investigation records its evidence on the case
            from ..support.service import on_investigation_finished

            on_investigation_finished(db, job)
        except Exception:  # noqa: BLE001
            log.exception("Support bookkeeping failed for job %s", job.id)
        if status == "completed":
            notify(db, job.user_id, "job.completed", f"Task completed: {job.title}", job.result[:280], link="jobs")
        elif status == "failed":
            notify(db, job.user_id, "job.failed", f"Task failed: {job.title}", job.error[:280], link="jobs")

    @staticmethod
    def _publish(job: Job) -> None:
        bus.publish(job.user_id, {"type": "job", "data": job_dict(job)})


manager = JobManager()
