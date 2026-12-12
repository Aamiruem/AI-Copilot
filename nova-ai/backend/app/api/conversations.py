"""Conversation history: list/search, read, rename, delete, export, message feedback."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import get_current_user
from app.database.session import get_db
from app.models import Conversation, Message, User
from app.schemas import ConversationDetail, ConversationOut, ConversationUpdate, FeedbackIn

router = APIRouter(prefix="/conversations", tags=["conversations"])


async def _owned(db: AsyncSession, user: User, cid: uuid.UUID, with_messages=False) -> Conversation:
    q = select(Conversation).where(Conversation.id == cid, Conversation.user_id == user.id)
    if with_messages:
        q = q.options(selectinload(Conversation.messages))
    conv = (await db.execute(q)).scalar_one_or_none()
    if conv is None:
        raise HTTPException(404, "Conversation not found")
    return conv


@router.get("", response_model=list[ConversationOut])
async def list_conversations(q: str | None = Query(None, max_length=200), limit: int = Query(100, le=500),
                             user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    stmt = select(Conversation).where(Conversation.user_id == user.id)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Conversation.title.ilike(like), Conversation.id.in_(
            select(Message.conversation_id).where(Message.content.ilike(like)))))
    stmt = stmt.order_by(Conversation.updated_at.desc()).limit(limit)
    return (await db.execute(stmt)).scalars().all()


@router.get("/{cid}", response_model=ConversationDetail)
async def get_conversation(cid: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await _owned(db, user, cid, with_messages=True)


@router.patch("/{cid}", response_model=ConversationOut)
async def rename(cid: uuid.UUID, body: ConversationUpdate, user: User = Depends(get_current_user),
                 db: AsyncSession = Depends(get_db)):
    conv = await _owned(db, user, cid)
    conv.title = body.title
    await db.commit()
    return conv


@router.delete("/{cid}", status_code=204)
async def delete_conversation(cid: uuid.UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await db.delete(await _owned(db, user, cid))
    await db.commit()


@router.get("/{cid}/export")
async def export(cid: uuid.UUID, format: str = Query("md", pattern="^(md|txt|pdf)$"),
                 user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    conv = await _owned(db, user, cid, with_messages=True)
    safe = "".join(c for c in conv.title if c.isalnum() or c in " -_")[:50].strip() or "chat"
    if format == "md":
        body = f"# {conv.title}\n\n" + "\n\n".join(
            f"**{'You' if m.role == 'user' else 'Assistant'}:**\n\n{m.content}" for m in conv.messages)
        return Response(body, media_type="text/markdown",
                        headers={"Content-Disposition": f'attachment; filename="{safe}.md"'})
    if format == "txt":
        body = f"{conv.title}\n{'=' * len(conv.title)}\n\n" + "\n\n".join(
            f"{'You' if m.role == 'user' else 'Assistant'}: {m.content}" for m in conv.messages)
        return Response(body, media_type="text/plain",
                        headers={"Content-Disposition": f'attachment; filename="{safe}.txt"'})
    from fpdf import FPDF
    pdf = FPDF()
    pdf.set_auto_page_break(True, 15)
    pdf.add_page()

    def latin(s: str) -> str:  # core fonts are latin-1; add a TTF font for full Unicode
        return s.encode("latin-1", "replace").decode("latin-1")
    pdf.set_font("Helvetica", "B", 16)
    pdf.multi_cell(0, 9, latin(conv.title), new_x="LMARGIN", new_y="NEXT")
    for m in conv.messages:
        pdf.ln(3)
        pdf.set_font("Helvetica", "B", 11)
        pdf.multi_cell(0, 7, "You" if m.role == "user" else "Assistant", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 10)
        pdf.multi_cell(0, 5, latin(m.content), new_x="LMARGIN", new_y="NEXT")
    return Response(bytes(pdf.output()), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{safe}.pdf"'})


@router.post("/messages/{mid}/feedback", status_code=204)
async def feedback(mid: uuid.UUID, body: FeedbackIn, user: User = Depends(get_current_user),
                   db: AsyncSession = Depends(get_db)):
    msg = await db.get(Message, mid)
    if msg is None or (await db.get(Conversation, msg.conversation_id)).user_id != user.id:
        raise HTTPException(404, "Message not found")
    msg.feedback = body.value
    await db.commit()
