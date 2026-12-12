"""Query rewriting and grounded prompt construction."""
import logging

from app.services.llm import LLMError, get_llm
from app.vectorstore import Hit

log = logging.getLogger(__name__)

REWRITE_PROMPT = (
    "Rewrite the user's latest message as a standalone search query that includes any needed "
    "context from the conversation. Return only the query, nothing else."
)


async def rewrite_query(message: str, history: list[dict]) -> str:
    """Turn a follow-up ('what about its price?') into a standalone query."""
    if not history:
        return message
    convo = "\n".join(f"{m['role']}: {m['content'][:500]}" for m in history[-6:])
    try:
        q = await get_llm().complete(
            [{"role": "system", "content": REWRITE_PROMPT},
             {"role": "user", "content": f"Conversation:\n{convo}\n\nLatest message: {message}"}],
            temperature=0, max_tokens=80)
        q = q.strip().strip('"')
        return q if 3 < len(q) < 400 else message
    except LLMError as e:
        log.warning("query rewrite failed: %s", e)
        return message


def build_context(hits: list[Hit]) -> tuple[str, list[dict]]:
    blocks, citations = [], []
    for i, h in enumerate(hits, 1):
        page = f", page {h.chunk.page}" if h.chunk.page else ""
        blocks.append(f"[{i}] (source: {h.chunk.filename}{page})\n{h.chunk.text}")
        citations.append({"index": i, "document_id": h.chunk.document_id, "filename": h.chunk.filename,
                          "page": h.chunk.page, "score": h.score, "snippet": h.chunk.text[:300]})
    return "\n\n".join(blocks), citations
