"""Scheduling (tasks/reminders) and email tools."""
import re
import smtplib
from email.message import EmailMessage

from ..config import settings
from ..models import EmailDraft, Task, iso
from ..security.policy import EXTERNAL, WRITE
from .base import ToolError, register, schema

EMAIL_RE = re.compile(r"^[^@\s,;]+@[^@\s,;]+\.[A-Za-z]{2,}$")


def _recipients(to: str) -> list[str]:
    addrs = [a.strip() for a in re.split(r"[,;]", to) if a.strip()]
    if not addrs or len(addrs) > 10 or not all(EMAIL_RE.match(a) for a in addrs):
        raise ToolError("Provide 1-10 valid email addresses separated by commas.")
    return addrs


@register("create_task", "Create a task or reminder in the user's task list.",
          schema({"title": {"type": "string"}, "due": {"type": "string", "description": "ISO date/time, optional"},
                  "notes": {"type": "string"}, "priority": {"type": "string", "enum": ["low", "normal", "high"]}},
                 ["title"]), risk=WRITE, category="productivity")
def create_task(ctx, title: str, due: str = "", notes: str = "", priority: str = "normal") -> str:
    task = Task(user_id=ctx.user_id, title=title[:300], due=due[:40], notes=notes[:4000], priority=priority,
                created_by=ctx.agent)
    ctx.db.add(task)
    ctx.db.commit()
    return f"Task created (id {task.id}): {task.title}" + (f" — due {task.due}" if task.due else "")


@register("list_tasks", "List the user's tasks.",
          schema({"status": {"type": "string", "enum": ["open", "done", "all"]}}), category="productivity")
def list_tasks(ctx, status: str = "open") -> str:
    q = ctx.db.query(Task).filter(Task.user_id == ctx.user_id)
    if status != "all":
        q = q.filter(Task.status == status)
    rows = q.order_by(Task.created_at.desc()).limit(50).all()
    if not rows:
        return "No tasks."
    return "\n".join(f"- [{'x' if t.status == 'done' else ' '}] {t.title} (id {t.id}, priority {t.priority}"
                     f"{', due ' + t.due if t.due else ''})" for t in rows)


@register("complete_task", "Mark a task as done.", schema({"task_id": {"type": "string"}}, ["task_id"]),
          risk=WRITE, category="productivity")
def complete_task(ctx, task_id: str) -> str:
    task = ctx.db.get(Task, task_id)
    if not task or task.user_id != ctx.user_id:
        raise ToolError("Task not found.")
    task.status = "done"
    ctx.db.commit()
    return f"Completed: {task.title}"


@register("draft_email", "Save an email draft for the user to review. Does not send anything.",
          schema({"to": {"type": "string"}, "subject": {"type": "string"}, "body": {"type": "string"}},
                 ["to", "subject", "body"]), risk=WRITE, category="email")
def draft_email(ctx, to: str, subject: str, body: str) -> str:
    _recipients(to)
    draft = EmailDraft(user_id=ctx.user_id, to=to, subject=subject[:300], body=body)
    ctx.db.add(draft)
    ctx.db.commit()
    return f"Draft saved (id {draft.id}) to {to}: {subject}. Not sent."


@register("send_email", "Send an email via the configured SMTP server. Always requires human approval.",
          schema({"to": {"type": "string"}, "subject": {"type": "string"}, "body": {"type": "string"}},
                 ["to", "subject", "body"]), risk=EXTERNAL, requires_approval=True, category="email")
def send_email(ctx, to: str, subject: str, body: str) -> str:
    recipients = _recipients(to)
    if not (settings.smtp_host and settings.smtp_from):
        raise ToolError("SMTP is not configured (set SMTP_HOST, SMTP_FROM, SMTP_USER, SMTP_PASSWORD).")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, ", ".join(recipients), subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as smtp:
            if settings.smtp_use_tls:
                smtp.starttls()
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise ToolError(f"SMTP error: {type(exc).__name__}: {exc}") from exc
    ctx.db.add(EmailDraft(user_id=ctx.user_id, to=to, subject=subject, body=body, status="sent"))
    ctx.db.commit()
    return f"Email sent to {', '.join(recipients)}."


def task_dict(t: Task) -> dict:
    return {"id": t.id, "title": t.title, "notes": t.notes, "due": t.due, "priority": t.priority,
            "status": t.status, "created_by": t.created_by, "created_at": iso(t.created_at)}
