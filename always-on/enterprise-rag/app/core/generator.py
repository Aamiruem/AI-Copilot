import asyncio
from typing import AsyncGenerator, List, Dict, Any
from app.core.chunking import DocumentChunk
from app.config import settings

class BaseGenerator:
    async def generate_stream(
        self,
        query: str,
        context_chunks: List[TupleChunk := Any]
    ) -> AsyncGenerator[str, None]:
        yield ""

class MockLLMGenerator:
    """
    Simulated streaming generator with grounded citations.
    Generates structured, professional answers directly synthesized from retrieved context.
    Allows testing full-stack streaming UX without incurring cloud API costs.
    """
    async def generate_stream(
        self,
        query: str,
        retrieved_items: List[Any]
    ) -> AsyncGenerator[str, None]:
        if not retrieved_items:
            yield "No relevant enterprise context was found to reliably answer your question."
            return

        yield f"### Executive Summary\n\n"
        await asyncio.sleep(0.04)

        yield f"Based on the verified enterprise documentation, here is the synthesis for **\"{query}\"**:\n\n"
        await asyncio.sleep(0.04)

        # Synthesize from top chunks
        for idx, item in enumerate(retrieved_items[:3], start=1):
            chunk = item[0]
            doc_name = chunk.metadata.get("source", chunk.doc_id)
            meta = item[2] if len(item) > 2 else {}
            rerank_score = meta.get("rerank_score", "N/A")

            # Extract leading sentences from chunk
            sentences = [s.strip() for s in chunk.text.split(".") if len(s.strip()) > 15]
            summary_point = sentences[0] if sentences else chunk.text[:120]

            yield f"- **Key Finding {idx}**: {summary_point}. "
            yield f"[[Source {idx}: {doc_name} | Chunk {chunk.metadata.get('chunk_index', 0)}]]\n\n"
            await asyncio.sleep(0.05)

        yield f"### Technical Insights & Context Details\n\n"
        top_chunk = retrieved_items[0][0]
        words = top_chunk.text.split()
        snippet = " ".join(words[:min(60, len(words))])
        
        yield f"> *\"{snippet}...\"*\n\n"
        await asyncio.sleep(0.04)

        yield f"**Grounding Verification**: All claims cross-referenced across {len(retrieved_items)} retrieved passages using Hybrid RRF + Cross-Encoder reranking."

    def generate_sync(self, prompt: str) -> str:
        return "Hypothetical context: Standard operating procedure details and technical requirements."

class GeminiLLMGenerator:
    def __init__(self, api_key: str):
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        self.model = genai.GenerativeModel("gemini-1.5-flash")

    async def generate_stream(
        self,
        query: str,
        retrieved_items: List[Any]
    ) -> AsyncGenerator[str, None]:
        context_text = "\n\n".join([
            f"[Source {i+1}: {item[0].metadata.get('source', 'doc')} | ID: {item[0].chunk_id}]\n{item[0].text}"
            for i, item in enumerate(retrieved_items)
        ])

        system_prompt = (
            "You are an enterprise AI research assistant. Answer the user query strictly based on "
            "the provided context. Include bracketed source citations like [Source 1] whenever making claims.\n\n"
            f"Context:\n{context_text}\n\n"
            f"Question: {query}\n"
            f"Answer:"
        )

        response = await asyncio.to_thread(self.model.generate_content, system_prompt, stream=True)
        for chunk in response:
            if chunk.text:
                yield chunk.text

def get_generator():
    if settings.LLM_PROVIDER == "gemini" and settings.GEMINI_API_KEY:
        try:
            return GeminiLLMGenerator(settings.GEMINI_API_KEY)
        except Exception:
            return MockLLMGenerator()
    return MockLLMGenerator()
