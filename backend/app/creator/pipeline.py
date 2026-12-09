"""The JARVIS creator orchestrator: one package = one background job moving through a state machine.

understanding -> researching -> planning -> generating -> editing -> producing -> validating
  -> waiting_for_approval (or needs_revision when the QA agent finds a critical problem)
  -> approved (only by the creator) -> published (only when a linked Social post is live)
Side states: paused (between steps, resumable), cancelled, failed (with the error; retry resumes at that step).

Each step is an agent: research (web sources), planning (the brief), script (the model writes), editor
(deterministic platform fixes), media (voice, thumbnail, videos), QA (quality report). A critical QA finding sends the
package back to the script agent once, with the problems listed. Nothing here can publish: approval creates Social
drafts, and every approval is tied to a content version, so edited content needs a new approval.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import CreatorApproval, CreatorPackage, SocialPost, dumps, iso, loads
from . import media, quality, studio
from .studio import CreatorError

log = logging.getLogger(__name__)

STEPS = ["understanding", "researching", "planning", "generating", "editing", "producing", "validating"]
RUNNING = set(STEPS)
LABELS = {
    "understanding": "Understanding", "researching": "Researching", "planning": "Planning",
    "generating": "Generating", "editing": "Editing", "producing": "Producing media", "validating": "Validating",
    "waiting_for_approval": "Waiting for approval", "needs_revision": "Needs revision", "approved": "Approved",
    "published": "Published", "rejected": "Rejected", "paused": "Paused", "cancelled": "Cancelled",
    "failed": "Failed",
}
AGENTS = {"researching": "Research agent", "planning": "Planning agent", "generating": "Script agent",
          "editing": "Editor agent", "producing": "Media agent", "validating": "QA agent"}
CONTENT_AREAS = {"Platform specs", "Completeness", "Language"}  # critical findings the script agent can fix
MAX_RUNNING_PER_USER = 2
MAX_FIX_ROUNDS = 1

_tasks: dict[str, asyncio.Task] = {}
_pause: set[str] = set()
_ctx: dict[str, dict] = {}
_sems: dict[int, asyncio.Semaphore] = {}


def _sem() -> asyncio.Semaphore:  # at most two packages are produced at once on this machine
    return _sems.setdefault(id(asyncio.get_running_loop()), asyncio.Semaphore(2))


def is_running(pkg_id: str) -> bool:
    t = _tasks.get(pkg_id)
    return bool(t and not t.done())


def _log(db: Session, pkg: CreatorPackage, stage: str, detail: str, level: str = "info") -> None:
    entries = loads(pkg.stage_log, []) or []
    entries.append({"stage": stage, "agent": AGENTS.get(stage, "Orchestrator"), "detail": detail[:600],
                    "level": level, "at": datetime.now(UTC).isoformat()})
    pkg.stage_log = dumps(entries[-80:])
    pkg.stage = stage
    pkg.updated_at = datetime.now(UTC)
    db.commit()


def refresh_stale(db: Session, pkg: CreatorPackage) -> CreatorPackage:
    """A job that was running when the server stopped cannot finish: say so instead of spinning forever."""
    if pkg.stage in RUNNING and not is_running(pkg.id):
        updated = pkg.updated_at if pkg.updated_at.tzinfo else pkg.updated_at.replace(tzinfo=UTC)
        if datetime.now(UTC) - updated > timedelta(seconds=30):
            pkg.resume_from = pkg.stage
            pkg.error = "Interrupted: the server restarted while this step was running. Press Retry."
            _log(db, pkg, "failed", pkg.error, "error")
    return pkg


# ===================================================================== starting and controlling jobs
def start(db: Session, user_id: str, topic: str, *, language: str = "en", full: bool = False,
          opportunity: dict | None = None, instructions: str = "") -> CreatorPackage:
    from ..llm import get_provider

    topic = topic.strip()
    if not topic:
        raise CreatorError("Choose a topic.")
    if language not in studio.LANGUAGES:
        raise CreatorError("Language must be en, hi or hinglish.")
    if not get_provider().available:
        raise CreatorError("Writing scripts needs a language model, and none is configured (LLM_PROVIDER=demo). "
                           "Opportunity research still works without one.", 409)
    busy = [p for p in db.query(CreatorPackage).filter(CreatorPackage.user_id == user_id,
                                                         CreatorPackage.stage.in_(RUNNING)).all()
            if is_running(p.id)]
    if len(busy) >= MAX_RUNNING_PER_USER:
        raise CreatorError(f"{len(busy)} packages are already being prepared. Wait for one to finish.", 429)
    pkg = CreatorPackage(user_id=user_id, topic=topic[:200], opportunity=dumps(opportunity or {}), language=language,
                         full=full, instructions=instructions[:2000], stage="understanding", status="draft",
                         content="{}")
    db.add(pkg)
    db.commit()
    launch(pkg.id, "understanding")
    return pkg


def launch(pkg_id: str, step: str) -> None:
    _pause.discard(pkg_id)
    task = asyncio.get_running_loop().create_task(_run(pkg_id, step))
    _tasks[pkg_id] = task
    task.add_done_callback(lambda t, k=pkg_id: _tasks.pop(k, None) if _tasks.get(k) is t else None)


def pause(db: Session, pkg: CreatorPackage) -> str:
    if not is_running(pkg.id):
        raise CreatorError("Only a package that is being prepared can be paused.", 409)
    _pause.add(pkg.id)
    return "Pausing after the current step."


def resume(db: Session, pkg: CreatorPackage) -> None:
    if pkg.stage != "paused" or is_running(pkg.id):
        raise CreatorError("This package is not paused.", 409)
    _log(db, pkg, pkg.resume_from or "understanding", "Resumed by you.")
    launch(pkg.id, pkg.resume_from or "understanding")


def cancel(db: Session, pkg: CreatorPackage) -> None:
    task = _tasks.get(pkg.id)
    if task and not task.done():
        task.cancel()  # the job records the cancellation itself
    elif pkg.stage in RUNNING | {"paused"}:
        _log(db, pkg, "cancelled", "Cancelled by you.", "warn")
    else:
        raise CreatorError("Nothing to cancel: the package is not being prepared.", 409)


def retry(db: Session, pkg: CreatorPackage) -> None:
    if is_running(pkg.id) or pkg.stage not in {"failed", "cancelled"}:
        raise CreatorError("Only a failed or cancelled package can be retried.", 409)
    step = pkg.resume_from if pkg.resume_from in STEPS else "understanding"
    pkg.error = ""
    _log(db, pkg, step, f"Retrying from {LABELS[step].lower()}.")
    launch(pkg.id, step)


def regenerate(db: Session, pkg: CreatorPackage, instructions: str = "", actor: str = "you") -> None:
    """Write the package again (same topic, sources and language), with the creator's notes and the QA findings."""
    if is_running(pkg.id):
        raise CreatorError("The package is still being prepared.", 409)
    if pkg.stage == "approved":
        withdraw(db, pkg, actor, "regenerated")
    q = loads(pkg.quality, {}) or {}
    _ctx[pkg.id] = {"feedback": [i["text"] for i in q.get("items", []) if i["level"] == "critical"]}
    if instructions:
        pkg.instructions = instructions[:2000]
    _clear_assets(db, pkg)
    pkg.version = (pkg.version or 1) + 1
    pkg.error = ""
    _log(db, pkg, "planning", "Regenerating" + (f" with your notes: {instructions[:200]}" if instructions else "."))
    launch(pkg.id, "planning")


def _clear_assets(db: Session, pkg: CreatorPackage) -> None:
    folder = studio.creator_dir(pkg.user_id)
    for f in (pkg.voice_file, pkg.short_voice_file):
        if f:
            (folder / f).unlink(missing_ok=True)
    media.drop_videos(pkg)
    pkg.voice_file = pkg.short_voice_file = pkg.subtitles = pkg.short_subtitles = ""
    pkg.voice_seconds = None
    pkg.thumbnail_media_id = None  # the old graphic stays in the media library


# ===================================================================== the steps (agents)
async def _understand(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    opp = loads(pkg.opportunity, {}) or {}
    parts = [f"Topic “{pkg.topic}”", studio.LANGUAGES.get(pkg.language, pkg.language),
             opp.get("format") or "Long video + Short + Reel",
             "full production (voice, thumbnail, videos)" if pkg.full else "script package"]
    if opp.get("score") is not None:
        parts.append(f"opportunity score {opp['score']}/100")
    _log(db, pkg, "understanding", " · ".join(parts) + ".")


async def _research(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    sources, notes = await studio._sources(pkg.topic)
    pkg.sources = dumps(sources)
    ctx["notes"] = notes
    tiers: dict[str, int] = {}
    for s in sources:
        t = quality.source_tier(s["url"])
        tiers[t] = tiers.get(t, 0) + 1
    _log(db, pkg, "researching", (f"{len(sources)} web sources (" + ", ".join(f"{n} {t}" for t, n in tiers.items())
                                  + ")." if sources else "No web sources found.") + (" " + " ".join(notes)
                                                                                      if notes else ""),
         "info" if sources else "warn")


async def _plan(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    pd = studio.profile_dict(studio.get_profile(db, pkg.user_id))
    opp = loads(pkg.opportunity, {}) or {}
    ctx["prompt"] = studio.build_prompt(pd, pkg.topic, opp, loads(pkg.sources, []), pkg.language, pkg.instructions,
                                        ctx.get("feedback"))
    measured = sum(1 for c in (opp.get("criteria") or {}).values() if c.get("basis") == "measured")
    _log(db, pkg, "planning", f"Brief ready: {measured} measured signals, {len(loads(pkg.sources, []))} sources, "
                              f"audience “{pd['audience'] or 'not set'}”"
                              + (f", {len(ctx['feedback'])} corrections" if ctx.get("feedback") else "") + ".")


async def _generate(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    from ..llm import get_provider

    if "prompt" not in ctx:
        await _plan(db, pkg, ctx)
        pkg.stage = "generating"
    provider = get_provider()
    try:
        reply = await provider.complete([{"role": "user", "content": ctx["prompt"]}])
    except Exception as exc:  # noqa: BLE001 - provider errors are shown to the user
        raise CreatorError(f"The language model failed: {exc}", 502) from exc
    content = studio.clean_content(studio._json(reply.content or ""))
    if not content["sections"] and not content["hook"]:
        raise CreatorError("The model returned an empty script. Try again.", 502)
    content["sources_count"] = len(loads(pkg.sources, []))
    content["notes"] = ctx.get("notes", [])
    pkg.content = dumps(content)
    pkg.model = (reply.model or getattr(provider, "model", ""))[:120]
    _log(db, pkg, "generating", f"{content['word_count']} words in {len(content['sections'])} sections, "
                                f"{len(content['titles'])} titles, Short and Reel scripts ({pkg.model}).")


async def _edit(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    c, fixes = studio.autofix(loads(pkg.content, {}))
    c = {**studio.derive(c), "sources_count": c.get("sources_count"), "notes": c.get("notes")}
    pkg.content = dumps(c)
    pkg.checks = dumps(studio.check(c))
    _log(db, pkg, "editing", ("Fixed: " + "; ".join(fixes) + "." if fixes else "Within platform limits; no fixes "
                              "needed.") + f" Chapters {len(c['chapters'])}, ~{c['est_seconds'] // 60}:"
                                           f"{c['est_seconds'] % 60:02d} at 150 words/min.")


async def _produce(db: Session, pkg: CreatorPackage, ctx: dict) -> None:
    if not pkg.full:
        _log(db, pkg, "producing", "Script package: voice, thumbnail and videos can be made from the package page.")
        return
    async def thumbnail():
        studio.make_thumbnail(db, pkg)

    done, failed = [], []
    for label, make in (("voiceover", lambda: studio.make_voiceover(db, pkg)),
                        ("thumbnail", thumbnail),
                        ("long video", lambda: media.render(db, pkg, "long")),
                        ("Short / Reel video", lambda: media.render(db, pkg, "short"))):
        if pkg.id in _pause:
            break
        _log(db, pkg, "producing", f"Making the {label}…")
        try:
            await make()
            done.append(label)
        except CreatorError as exc:
            db.rollback()
            failed.append(f"{label}: {exc}")
    _log(db, pkg, "producing", ("Made: " + ", ".join(done) + "." if done else "No media made.")
         + (" Failed: " + "; ".join(failed) if failed else ""), "warn" if failed else "info")


async def _validate(db: Session, pkg: CreatorPackage, ctx: dict) -> str | None:
    _log(db, pkg, "validating", "Checking platform specs, completeness, language, sources, originality and media.")
    items = quality.content_items(pkg) + quality.asset_items(db, pkg)
    fixable = [i for i in items if i["level"] == "critical" and i["area"] in CONTENT_AREAS]
    if fixable and ctx.get("rounds", 0) < MAX_FIX_ROUNDS:  # no model review for a draft that will be rewritten
        pkg.quality = dumps(quality.summarize(items, False))
        ctx["rounds"] = ctx.get("rounds", 0) + 1
        ctx["feedback"] = [i["text"] for i in fixable]
        ctx.pop("prompt", None)
        _log(db, pkg, "validating", "Critical problems sent back to the script agent: "
             + "; ".join(ctx["feedback"])[:400], "warn")
        return "generating"
    report = quality.summarize(items + await quality.ai_review(pkg), True)
    pkg.quality = dumps(report)
    final = "needs_revision" if report["status"] == "fail" else "waiting_for_approval"
    pkg.status = "draft"
    _log(db, pkg, final, f"Quality {report['status']} ({report['score']}/100): {report['critical']} critical, "
                         f"{report['warnings']} warnings." + (" Fix the critical items, then regenerate or edit."
                                                              if final == "needs_revision" else
                                                              " Ready for your approval."),
         "warn" if final == "needs_revision" else "info")
    return None


RUN = {"understanding": _understand, "researching": _research, "planning": _plan, "generating": _generate,
       "editing": _edit, "producing": _produce, "validating": _validate}


async def _run(pkg_id: str, step: str) -> None:
    from ..db import SessionLocal
    from ..services.notifications import notify

    async with _sem():
        with SessionLocal() as db:
            pkg = db.get(CreatorPackage, pkg_id)
            if pkg is None:
                return
            ctx = _ctx.pop(pkg_id, {})
            i = STEPS.index(step) if step in STEPS else 0
            try:
                while i < len(STEPS):
                    name = STEPS[i]
                    if pkg_id in _pause:
                        _pause.discard(pkg_id)
                        pkg.resume_from = name
                        _log(db, pkg, "paused", f"Paused before {LABELS[name].lower()}.", "warn")
                        return
                    pkg.stage, pkg.resume_from = name, name
                    pkg.updated_at = datetime.now(UTC)
                    db.commit()
                    nxt = await RUN[name](db, pkg, ctx)
                    i = STEPS.index(nxt) if nxt else i + 1
                pkg.resume_from = ""
                db.commit()
                if pkg.stage == "waiting_for_approval":
                    _apply_policy(db, pkg)
                notify(db, pkg.user_id, "creator.package",
                       f"{_READY.get(pkg.stage, 'Needs revision')}: "
                       f"{loads(pkg.content, {}).get('title') or pkg.topic}",
                       (loads(pkg.stage_log, []) or [{}])[-1].get("detail", ""), "/app/creator")
            except asyncio.CancelledError:
                db.rollback()
                pkg = db.get(CreatorPackage, pkg_id)
                if pkg is not None:
                    _log(db, pkg, "cancelled", "Cancelled by you.", "warn")
                raise
            except CreatorError as exc:
                db.rollback()
                pkg = db.get(CreatorPackage, pkg_id)
                pkg.error = str(exc)
                _log(db, pkg, "failed", str(exc), "error")
            except Exception as exc:  # noqa: BLE001 - shown to the user, full trace in the server log
                log.exception("creator pipeline failed")
                db.rollback()
                pkg = db.get(CreatorPackage, pkg_id)
                pkg.error = f"Unexpected error: {exc.__class__.__name__}: {exc}"
                _log(db, pkg, "failed", pkg.error, "error")


_READY = {"waiting_for_approval": "Ready for approval", "approved": "Approved under your policy"}


def _apply_policy(db: Session, pkg: CreatorPackage) -> None:
    """A confirmed publishing policy may approve a clean package; anything else keeps waiting for the creator."""
    from . import policy

    try:
        note = policy.auto_approve(db, pkg)
    except Exception as exc:  # noqa: BLE001 - the package stays waiting for a person
        log.exception("publishing policy failed")
        db.rollback()
        db.refresh(pkg)
        _log(db, pkg, "waiting_for_approval", f"The publishing policy could not apply ({exc}); waiting for you.",
             "warn")
        return
    if note:
        _log(db, pkg, "approved", note)
    else:
        why = policy.evaluate(db, pkg)
        if why["sensitive"]:
            _log(db, pkg, "waiting_for_approval", "Needs your fresh approval: "
                 + ", ".join(f["label"].lower() for f in why["sensitive"]) + ".", "warn")


# ===================================================================== approvals (versioned)
def content_hash(pkg: CreatorPackage) -> str:
    c = loads(pkg.content, {})
    keep = {k: c.get(k) for k in ("title", "hook", "sections", "cta", "description", "tags", "hashtags", "short",
                                  "reel", "thumbnail")}
    blob = json.dumps({"c": keep, "lang": pkg.language, "thumb": pkg.thumbnail_media_id,
                       "videos": {k: v.get("file") for k, v in (loads(pkg.videos, {}) or {}).items()}},
                      sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(blob.encode()).hexdigest()


def approve(db: Session, pkg: CreatorPackage, platforms: list[str], actor: str) -> tuple[CreatorApproval, list]:
    if pkg.stage != "waiting_for_approval":
        raise CreatorError({"needs_revision": "The QA agent found critical problems: fix them first.",
                            "approved": "This version is already approved."}.get(
            pkg.stage, f"Only a package waiting for approval can be approved (it is {LABELS.get(pkg.stage, pkg.stage)}"
                       ")."), 409)
    q = loads(pkg.quality, {}) or {}
    if q.get("status") == "fail":
        raise CreatorError("The quality report has critical problems: fix them first.", 409)
    platforms = [p for p in dict.fromkeys(platforms) if p in {"youtube", "instagram"}] or ["youtube", "instagram"]
    posts = studio.approve(db, pkg, actor, tuple(platforms))
    a = CreatorApproval(package_id=pkg.id, user_id=pkg.user_id, version=pkg.version or 1,
                        content_hash=content_hash(pkg), platforms=dumps([p.platform for p in posts]),
                        decision="approved", post_ids=dumps([p.id for p in posts]), actor=actor[:200])
    db.add(a)
    _log(db, pkg, "approved", f"Approved version {a.version} by {actor}: drafts created for "
                              f"{', '.join(p.platform for p in posts)}. Nothing has been published.")
    return a, posts


def reject(db: Session, pkg: CreatorPackage, reason: str, actor: str) -> CreatorApproval:
    if is_running(pkg.id) or pkg.stage not in {"waiting_for_approval", "needs_revision"}:
        raise CreatorError("Only a package waiting for approval can be rejected.", 409)
    a = CreatorApproval(package_id=pkg.id, user_id=pkg.user_id, version=pkg.version or 1,
                        content_hash=content_hash(pkg), decision="rejected", reason=reason[:1000], actor=actor[:200])
    db.add(a)
    _log(db, pkg, "rejected", f"Rejected by {actor}" + (f": {reason[:300]}" if reason else "."), "warn")
    return a


def withdraw(db: Session, pkg: CreatorPackage, actor: str, why: str = "edited") -> int:
    """Approved content is about to change: supersede the approval and remove its unpublished drafts."""
    removed = 0
    for a in db.query(CreatorApproval).filter(CreatorApproval.package_id == pkg.id,
                                              CreatorApproval.decision == "approved").all():
        a.decision = "superseded"
        a.reason = f"Content {why} after approval by {actor}."
    kept = []
    for pid in loads(pkg.post_ids, []):
        p = db.get(SocialPost, pid)
        if p is None:
            continue
        if p.status in {"draft", "pending_approval"} and not p.published_at:
            db.delete(p)
            removed += 1
        else:
            kept.append(pid)
    pkg.post_ids = dumps(kept)
    pkg.status = "draft"
    _log(db, pkg, "waiting_for_approval", f"Approval withdrawn ({why}); {removed} unpublished draft(s) removed"
                                          + (f", {len(kept)} already scheduled or live kept" if kept else "")
                                          + ". Needs approval again.", "warn")
    return removed


def history(db: Session, pkg: CreatorPackage) -> list[dict]:
    rows = (db.query(CreatorApproval).filter(CreatorApproval.package_id == pkg.id)
            .order_by(CreatorApproval.created_at.desc()).all())
    current = content_hash(pkg)
    return [{"id": a.id, "version": a.version, "decision": a.decision, "reason": a.reason, "actor": a.actor,
             "platforms": loads(a.platforms, []), "post_ids": loads(a.post_ids, []), "at": iso(a.created_at),
             "matches_current": a.content_hash == current} for a in rows]


# ===================================================================== overview (dashboard numbers, all real)
def overview(db: Session, user_id: str) -> dict:
    from ..models import CreatorReport

    pkgs = db.query(CreatorPackage).filter(CreatorPackage.user_id == user_id).all()
    stages: dict[str, int] = {}
    for p in pkgs:
        refresh_stale(db, p)
        d = studio.package_dict(db, p, full=False)
        stages[d["stage"]] = stages.get(d["stage"], 0) + 1
    today = datetime.now(UTC).date()
    days = [(today - timedelta(days=13 - i)) for i in range(14)]
    per_day = {d.isoformat(): 0 for d in days}
    for p in pkgs:
        k = (p.created_at if p.created_at.tzinfo else p.created_at.replace(tzinfo=UTC)).date().isoformat()
        if k in per_day:
            per_day[k] += 1
    latest = (db.query(CreatorReport).filter(CreatorReport.user_id == user_id)
              .order_by(CreatorReport.created_at.desc()).first())
    opps = loads(latest.opportunities, []) if latest else []
    approvals = db.query(CreatorApproval).filter(CreatorApproval.user_id == user_id).count()
    post_ids = [pid for p in pkgs for pid in loads(p.post_ids, [])]
    posts = db.query(SocialPost).filter(SocialPost.id.in_(post_ids)).all() if post_ids else []
    q = [loads(p.quality, {}).get("score") for p in pkgs if loads(p.quality, {}).get("score") is not None]
    return {
        "stages": stages,
        "in_progress": sum(n for s, n in stages.items() if s in RUNNING),
        "waiting": stages.get("waiting_for_approval", 0), "needs_revision": stages.get("needs_revision", 0),
        "approved": stages.get("approved", 0) + stages.get("published", 0), "published": stages.get("published", 0),
        "packages": len(pkgs), "approvals": approvals,
        "drafts": {s: sum(1 for p in posts if p.status == s) for s in {p.status for p in posts}},
        "avg_quality": round(sum(q) / len(q)) if q else None,
        "per_day": [{"day": k, "packages": v} for k, v in per_day.items()],
        "report": {"id": latest.id, "niche": latest.niche, "at": iso(latest.created_at), "text": latest.text,
                   "count": len(opps),
                   "top": [{"topic": o["topic"], "score": o["score"], "confidence": o["confidence_label"],
                            "format": o["format"]} for o in opps[:3]]} if latest else None,
        "labels": LABELS,
    }


# ===================================================================== real progress
# Weights of each agent's share of a package. Percentages come only from steps that have actually finished (and,
# while media is produced, from the media files that really exist); a running step counts as 0 until it completes.
PROGRESS = [("researching", "Research", 15), ("planning", "Planning", 5), ("generating", "Script", 25),
            ("editing", "Editing and SEO", 10), ("producing", "Voice, thumbnail and video", 30),
            ("validating", "Quality verification", 15)]


def _media_done(pkg: CreatorPackage) -> tuple[int, int]:
    vids = loads(pkg.videos, {}) or {}
    have = [bool(pkg.voice_file), bool(pkg.thumbnail_media_id), "long" in vids, "short" in vids]
    return sum(have), len(have)


def progress(pkg: CreatorPackage) -> dict:
    stage = pkg.stage
    if stage in RUNNING:
        at = "researching" if stage == "understanding" else stage
    elif stage in {"paused", "failed", "cancelled"}:
        at = pkg.resume_from or "understanding"
        at = "researching" if at == "understanding" else at
    else:
        at = None  # validated: every agent step is done
    order = [s for s, _, _ in PROGRESS]
    idx = order.index(at) if at in order else len(order)
    steps, total, done = [], 0.0, 0.0
    for i, (sid, label, weight) in enumerate(PROGRESS):
        if sid == "producing" and not pkg.full:
            steps.append({"id": sid, "label": label, "state": "skipped", "percent": None})
            continue
        total += weight
        if i < idx:
            state, pct = "done", 100
        elif i == idx:
            state = {"paused": "paused", "failed": "failed", "cancelled": "failed"}.get(stage, "active")
            pct = 0
            if sid == "producing":
                n, of = _media_done(pkg)
                pct = round(100 * n / of)
        else:
            state, pct = "pending", 0
        done += weight * pct / 100
        steps.append({"id": sid, "label": label, "state": state, "percent": pct})
    publish = {"waiting_for_approval": "Waiting for your approval", "needs_revision": "Needs revision",
               "approved": "Approved: drafts in Social", "rejected": "Rejected"}.get(stage, "Pending approval")
    current = next((s["label"] for s in steps if s["state"] in {"active", "paused", "failed"}), "")
    return {"percent": round(100 * done / total) if total else 0, "steps": steps, "current": current,
            "publishing": publish, "task_id": pkg.id[:8].upper()}
