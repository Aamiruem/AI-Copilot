"""Human-in-the-loop approvals: gated tool calls wait here until a person decides."""
import logging
from datetime import datetime, UTC

from sqlalchemy.orm import Session

from ..models import Approval, Conversation, Message, dumps, iso, loads
from ..tools import REGISTRY, ToolContext, ToolError, invoke
from .audit import record
from .notifications import notify

log = logging.getLogger("copilot.approvals")


def create(db: Session, *, user_id: str | None, tool: str, arguments: dict, agent: str, run_id: str | None,
           conversation_id: str | None, reason: str = "") -> Approval:
    item = Approval(user_id=user_id, tool=tool, arguments=dumps(arguments), agent=agent, run_id=run_id,
                    conversation_id=conversation_id, reason=reason)
    db.add(item)
    db.commit()
    record(db, "approval.requested", f"id={item.id}; tool={tool}; agent={agent}", actor=agent, user_id=user_id)
    notify(db, user_id, "approval.required", f"Approval needed: {tool}",
           f"The {agent} agent wants to run {tool}. Nothing happens until you decide.", link="approvals")
    return item


def as_dict(a: Approval) -> dict:
    return {"id": a.id, "tool": a.tool, "agent": a.agent, "arguments": loads(a.arguments, {}), "reason": a.reason,
            "status": a.status, "result": a.result, "run_id": a.run_id, "conversation_id": a.conversation_id,
            "risk": REGISTRY[a.tool].risk if a.tool in REGISTRY else "unknown",
            "created_at": iso(a.created_at), "decided_at": iso(a.decided_at)}


async def decide(db: Session, item: Approval, approved: bool, note: str = "") -> Approval:
    """Record the decision; when approved, execute the exact stored tool call and report back."""
    item.decided_at = datetime.now(UTC)
    item.status = "approved" if approved else "rejected"
    db.commit()
    record(db, "approval.decided", f"id={item.id}; decision={item.status}; note={note[:200]}", actor="user",
           user_id=item.user_id)

    if approved:
        tool = REGISTRY.get(item.tool)
        if tool is None:
            item.status, item.result = "failed", "Tool no longer exists."
        else:
            try:
                item.result = await invoke(tool, loads(item.arguments, {}),
                                           ToolContext(db=db, user_id=item.user_id, run_id=item.run_id,
                                                       conversation_id=item.conversation_id, agent=item.agent))
                item.status = "executed"
            except ToolError as exc:
                item.status, item.result = "failed", f"ERROR: {exc}"
            except Exception as exc:  # noqa: BLE001
                log.exception("Approved tool %s crashed", item.tool)
                item.status, item.result = "failed", f"ERROR: unexpected {type(exc).__name__}"
        db.commit()
        record(db, "approval.executed", f"id={item.id}; tool={item.tool}; status={item.status}", actor="user",
               user_id=item.user_id)

    if item.conversation_id and db.get(Conversation, item.conversation_id):
        if approved:
            icon = "✅" if item.status == "executed" else "❌"
            text = f"{icon} Approved action `{item.tool}` {item.status}.\n\n```\n{item.result[:3000]}\n```"
        else:
            text = f"🚫 Action `{item.tool}` was rejected and not executed."
        db.add(Message(conversation_id=item.conversation_id, run_id=item.run_id, role="assistant",
                       content=text, agent=item.agent or "orchestrator"))
        db.commit()
    return item
