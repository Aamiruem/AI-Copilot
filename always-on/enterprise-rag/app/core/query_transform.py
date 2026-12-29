from typing import List

class QueryTransformer:
    """
    Query transformation and expansion module.
    Includes HyDE (Hypothetical Document Embeddings) and Multi-Query Expansion.
    """
    def __init__(self, llm_generator=None):
        self.llm = llm_generator

    def generate_hyde_passage(self, query: str) -> str:
        """
        Creates a hypothetical answer document to bridge vocabulary gaps
        between a short user prompt and detailed target text passages.
        """
        if self.llm and hasattr(self.llm, "generate_sync"):
            prompt = (
                f"Write a brief, authoritative passage that answers the following question:\n"
                f"Question: {query}\n"
                f"Passage:"
            )
            return self.llm.generate_sync(prompt)
        
        # Rule-based fallback hypothetical expansion
        return (
            f"Regarding {query}: In enterprise architecture and operations, "
            f"key factors include implementation details, performance metrics, "
            f"specifications, operational requirements, and technical constraints."
        )

    def expand_query(self, query: str) -> List[str]:
        """
        Expands user query into lexical variants and sub-questions.
        """
        variants = [query]
        # Common acronym & synonym mapping
        replacements = {
            "rag": "retrieval augmented generation",
            "llm": "large language model",
            "kpi": "key performance indicators",
            "q3": "third quarter financial results",
            "arr": "annual recurring revenue",
            "api": "application programming interface"
        }
        lower_q = query.lower()
        for term, expanded in replacements.items():
            if term in lower_q:
                new_q = lower_q.replace(term, expanded)
                if new_q not in variants:
                    variants.append(new_q)

        return variants
