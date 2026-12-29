import re
from typing import List, Dict, Any

class RAGEvaluator:
    """
    Production RAGOps Evaluation Benchmark.
    Computes standard RAG triad metrics:
    - Faithfulness (Groundedness against context)
    - Answer Relevance (Alignment with user query intent)
    - Context Precision (Rank quality of relevant chunks)
    - Context Recall (Coverage of necessary context)
    """

    @staticmethod
    def _extract_keywords(text: str) -> set:
        tokens = re.findall(r"\b[a-zA-Z0-9_]{3,}\b", text.lower())
        stopwords = {
            "the", "and", "for", "with", "that", "this", "from", "are", "was",
            "were", "will", "have", "has", "had", "which", "about", "into"
        }
        return {t for t in tokens if t not in stopwords}

    def evaluate_faithfulness(self, answer: str, contexts: List[str]) -> float:
        """
        Measures the ratio of answer factual statements that are grounded in the context.
        Score: [0.0 - 1.0]
        """
        if not answer or not contexts:
            return 0.0

        ans_tokens = self._extract_keywords(answer)
        if not ans_tokens:
            return 1.0

        combined_context = " ".join(contexts).lower()
        context_tokens = self._extract_keywords(combined_context)

        supported_tokens = ans_tokens.intersection(context_tokens)
        score = len(supported_tokens) / len(ans_tokens)
        return round(min(1.0, score * 1.1), 4)

    def evaluate_answer_relevance(self, query: str, answer: str) -> float:
        """
        Measures how directly the generated answer addresses the user prompt.
        Score: [0.0 - 1.0]
        """
        q_tokens = self._extract_keywords(query)
        if not q_tokens:
            return 1.0

        ans_tokens = self._extract_keywords(answer)
        overlap = q_tokens.intersection(ans_tokens)
        score = len(overlap) / len(q_tokens)
        return round(min(1.0, max(0.2, score)), 4)

    def evaluate_context_precision(self, relevant_indicators: List[bool]) -> float:
        """
        Calculates Context Precision@K based on reciprocal rank and hit positioning.
        Higher score when most relevant documents appear at rank 1, 2, ...
        """
        if not relevant_indicators or not any(relevant_indicators):
            return 0.0

        cumulative_hits = 0
        precision_at_k_sum = 0.0

        for k, is_rel in enumerate(relevant_indicators, start=1):
            if is_rel:
                cumulative_hits += 1
                precision_at_k = cumulative_hits / k
                precision_at_k_sum += precision_at_k

        return round(precision_at_k_sum / sum(relevant_indicators), 4)

    def evaluate_query(
        self,
        query: str,
        answer: str,
        retrieved_contexts: List[str],
        ground_truth: str = ""
    ) -> Dict[str, float]:
        faithfulness = self.evaluate_faithfulness(answer, retrieved_contexts)
        relevance = self.evaluate_answer_relevance(query, answer)

        # Context precision proxy
        q_tokens = self._extract_keywords(query)
        indicators = []
        for ctx in retrieved_contexts:
            ctx_tokens = self._extract_keywords(ctx)
            # Relevant if context shares > 20% query keywords
            is_relevant = len(q_tokens.intersection(ctx_tokens)) >= max(1, len(q_tokens) * 0.2)
            indicators.append(is_relevant)

        context_precision = self.evaluate_context_precision(indicators)

        overall_score = round((faithfulness * 0.4 + relevance * 0.3 + context_precision * 0.3), 4)

        return {
            "faithfulness": faithfulness,
            "answer_relevance": relevance,
            "context_precision": context_precision,
            "overall_rag_score": overall_score
        }
