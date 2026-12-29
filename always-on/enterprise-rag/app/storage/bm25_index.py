import math
import re
from typing import List, Dict, Any, Tuple
from collections import Counter
from app.core.chunking import DocumentChunk

class BM25Index:
    """
    Production-grade BM25 (Okapi) Sparse Lexical Index.
    Handles exact keyword, alphanumeric SKU, and term frequency matching.
    """
    def __init__(self, k1: float = 1.5, b: float = 0.75):
        self.k1 = k1
        self.b = b
        self.corpus_size = 0
        self.avg_doc_len = 0.0
        self.doc_lens: List[int] = []
        self.doc_freqs: Dict[str, int] = {}
        self.term_freqs: List[Counter] = []
        self.chunks: List[DocumentChunk] = []

    def _tokenize(self, text: str) -> List[str]:
        # Lowercase and match words/alphanumerics
        return re.findall(r"\b\w+\b", text.lower())

    def index_chunks(self, chunks: List[DocumentChunk]):
        self.chunks = chunks
        self.corpus_size = len(chunks)
        self.doc_lens = []
        self.term_freqs = []
        self.doc_freqs = {}

        total_tokens = 0
        for chunk in chunks:
            tokens = self._tokenize(chunk.text)
            self.doc_lens.append(len(tokens))
            total_tokens += len(tokens)
            
            tf = Counter(tokens)
            self.term_freqs.append(tf)

            for token in set(tokens):
                self.doc_freqs[token] = self.doc_freqs.get(token, 0) + 1

        self.avg_doc_len = (total_tokens / self.corpus_size) if self.corpus_size > 0 else 0.0

    def search(self, query: str, top_k: int = 10) -> List[Tuple[DocumentChunk, float]]:
        if self.corpus_size == 0:
            return []

        tokens = self._tokenize(query)
        scores = [0.0] * self.corpus_size

        for token in tokens:
            if token not in self.doc_freqs:
                continue

            n_q = self.doc_freqs[token]
            # Standard Okapi IDF
            idf = math.log((self.corpus_size - n_q + 0.5) / (n_q + 0.5) + 1.0)

            for idx, tf in enumerate(self.term_freqs):
                freq = tf.get(token, 0)
                if freq == 0:
                    continue

                doc_len = self.doc_lens[idx]
                numerator = freq * (self.k1 + 1.0)
                denominator = freq + self.k1 * (1.0 - self.b + self.b * (doc_len / (self.avg_doc_len or 1.0)))
                scores[idx] += idf * (numerator / denominator)

        # Pair chunks with scores
        scored_pairs = [(self.chunks[i], scores[i]) for i in range(self.corpus_size) if scores[i] > 0]
        scored_pairs.sort(key=lambda x: x[1], reverse=True)
        return scored_pairs[:top_k]
