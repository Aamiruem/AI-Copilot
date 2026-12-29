from typing import List, Dict, Tuple, Any
from app.core.chunking import DocumentChunk

def reciprocal_rank_fusion(
    dense_results: List[Tuple[DocumentChunk, float]],
    sparse_results: List[Tuple[DocumentChunk, float]],
    k: int = 60,
    top_n: int = 10
) -> List[Tuple[DocumentChunk, float, Dict[str, Any]]]:
    """
    Applies Reciprocal Rank Fusion (RRF) across Dense and Sparse retrieval result sets.
    RRF Score: sum(1 / (k + rank)) across ranking systems.
    
    Returns:
        List of (chunk, rrf_score, debug_meta)
    """
    rrf_scores: Dict[str, float] = {}
    chunk_map: Dict[str, DocumentChunk] = {}
    dense_rank_map: Dict[str, int] = {}
    sparse_rank_map: Dict[str, int] = {}
    dense_score_map: Dict[str, float] = {}
    sparse_score_map: Dict[str, float] = {}

    for rank, (chunk, score) in enumerate(dense_results, start=1):
        c_id = chunk.chunk_id
        chunk_map[c_id] = chunk
        dense_rank_map[c_id] = rank
        dense_score_map[c_id] = score
        rrf_scores[c_id] = rrf_scores.get(c_id, 0.0) + (1.0 / (k + rank))

    for rank, (chunk, score) in enumerate(sparse_results, start=1):
        c_id = chunk.chunk_id
        chunk_map[c_id] = chunk
        sparse_rank_map[c_id] = rank
        sparse_score_map[c_id] = score
        rrf_scores[c_id] = rrf_scores.get(c_id, 0.0) + (1.0 / (k + rank))

    # Sort descending by fused RRF score
    sorted_items = sorted(rrf_scores.items(), key=lambda item: item[1], reverse=True)

    fused_results = []
    for c_id, score in sorted_items[:top_n]:
        meta = {
            "dense_rank": dense_rank_map.get(c_id, None),
            "sparse_rank": sparse_rank_map.get(c_id, None),
            "dense_similarity": dense_score_map.get(c_id, 0.0),
            "bm25_score": sparse_score_map.get(c_id, 0.0),
            "rrf_score": score
        }
        fused_results.append((chunk_map[c_id], score, meta))

    return fused_results
