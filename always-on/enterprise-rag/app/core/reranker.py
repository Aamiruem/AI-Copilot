import re
from typing import List, Tuple, Dict, Any
from app.core.chunking import DocumentChunk

class HeuristicReranker:
    """
    Fast offline cross-encoder approximation.
    Computes token co-occurrence, contiguous n-gram matching, and proximity bonuses.
    """
    def rerank(
        self,
        query: str,
        candidates: List[Tuple[DocumentChunk, float, Dict[str, Any]]],
        top_k: int = 5
    ) -> List[Tuple[DocumentChunk, float, Dict[str, Any]]]:
        query_tokens = [t.lower() for t in re.findall(r"\b\w+\b", query)]
        if not query_tokens or not candidates:
            return candidates[:top_k]

        scored_candidates = []
        for orig_rank, (chunk, base_score, meta) in enumerate(candidates, start=1):
            text_lower = chunk.text.lower()
            text_tokens = re.findall(r"\b\w+\b", text_lower)
            text_token_set = set(text_tokens)

            # 1. Exact query phrase match bonus
            phrase_bonus = 2.0 if query.lower() in text_lower else 0.0

            # 2. Token overlap ratio
            matched_tokens = sum(1 for q in query_tokens if q in text_token_set)
            overlap_ratio = matched_tokens / len(query_tokens)

            # 3. Consecutive bigram match
            bigram_matches = 0
            for i in range(len(query_tokens) - 1):
                bigram = f"{query_tokens[i]} {query_tokens[i+1]}"
                if bigram in text_lower:
                    bigram_matches += 1

            # Rerank score combining base RRF with cross-token features
            rerank_score = (
                (base_score * 100.0)
                + (overlap_ratio * 4.0)
                + phrase_bonus
                + (bigram_matches * 1.5)
            )

            updated_meta = dict(meta)
            updated_meta["initial_rank"] = orig_rank
            updated_meta["rerank_score"] = round(rerank_score, 4)

            scored_candidates.append((chunk, rerank_score, updated_meta))

        scored_candidates.sort(key=lambda x: x[1], reverse=True)

        for new_rank, (chunk, score, meta) in enumerate(scored_candidates[:top_k], start=1):
            meta["final_rank"] = new_rank
            meta["rank_shift"] = meta["initial_rank"] - new_rank

        return scored_candidates[:top_k]

class CrossEncoderReranker:
    def __init__(self, model_name: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"):
        try:
            from sentence_transformers import CrossEncoder
            self.model = CrossEncoder(model_name)
            self.available = True
        except Exception:
            self.available = False
            self.fallback = HeuristicReranker()

    def rerank(
        self,
        query: str,
        candidates: List[Tuple[DocumentChunk, float, Dict[str, Any]]],
        top_k: int = 5
    ) -> List[Tuple[DocumentChunk, float, Dict[str, Any]]]:
        if not self.available:
            return self.fallback.rerank(query, candidates, top_k)

        pairs = [[query, chunk.text] for chunk, _, _ in candidates]
        scores = self.model.predict(pairs)

        scored = []
        for idx, ((chunk, base_score, meta), score) in enumerate(zip(candidates, scores), start=1):
            upd_meta = dict(meta)
            upd_meta["initial_rank"] = idx
            upd_meta["rerank_score"] = float(score)
            scored.append((chunk, float(score), upd_meta))

        scored.sort(key=lambda x: x[1], reverse=True)

        for new_rank, (chunk, score, meta) in enumerate(scored[:top_k], start=1):
            meta["final_rank"] = new_rank
            meta["rank_shift"] = meta["initial_rank"] - new_rank

        return scored[:top_k]

def get_reranker():
    return HeuristicReranker()
