"""Knowledge base (RAG) tools."""
from ..memory.knowledge import search
from ..models import KnowledgeDoc
from ..security.policy import WRITE
from .base import register, schema


@register("knowledge_search", "Search the user's private knowledge base (uploaded notes and documents).",
          schema({"query": {"type": "string"}, "k": {"type": "integer", "description": "results, default 4"}},
                 ["query"]), category="memory")
def knowledge_search(ctx, query: str, k: int = 4) -> str:
    hits = search(ctx.db, query, max(1, min(int(k), 8)), user_id=ctx.user_id)
    if not hits:
        return "No relevant knowledge found."
    return "\n\n".join(f"[{i + 1}] {h.title} (score {h.score})\n{h.text}" for i, h in enumerate(hits))


@register("knowledge_add", "Save a note or fact to the knowledge base for future recall.",
          schema({"title": {"type": "string"}, "content": {"type": "string"}}, ["title", "content"]),
          risk=WRITE, category="memory")
def knowledge_add(ctx, title: str, content: str) -> str:
    doc = KnowledgeDoc(user_id=ctx.user_id, title=title[:300], content=content[:500_000], source=f"agent:{ctx.agent}")
    ctx.db.add(doc)
    ctx.db.commit()
    return f"Saved to knowledge base (id {doc.id})."
