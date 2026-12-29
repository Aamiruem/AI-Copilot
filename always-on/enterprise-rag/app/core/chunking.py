import re
import uuid
from typing import List, Dict, Any, Optional

class DocumentChunk:
    def __init__(
        self,
        chunk_id: str,
        doc_id: str,
        text: str,
        metadata: Optional[Dict[str, Any]] = None
    ):
        self.chunk_id = chunk_id
        self.doc_id = doc_id
        self.text = text
        self.metadata = metadata or {}

    def to_dict(self) -> Dict[str, Any]:
        return {
            "chunk_id": self.chunk_id,
            "doc_id": self.doc_id,
            "text": self.text,
            "metadata": self.metadata
        }

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "DocumentChunk":
        return cls(
            chunk_id=data["chunk_id"],
            doc_id=data["doc_id"],
            text=data["text"],
            metadata=data.get("metadata", {})
        )

class RecursiveCharacterTextSplitter:
    """
    Splits text recursively by paragraphs, sentences, words, and characters
    to retain semantic coherence while respecting chunk size and overlap boundaries.
    """
    def __init__(
        self,
        chunk_size: int = 500,
        chunk_overlap: int = 100,
        separators: Optional[List[str]] = None
    ):
        self.chunk_size = chunk_size
        self.chunk_overlap = chunk_overlap
        self.separators = separators or ["\n\n", "\n", ". ", "? ", "! ", " ", ""]

    def split_text(self, text: str) -> List[str]:
        return self._split(text, self.separators)

    def _split(self, text: str, separators: List[str]) -> List[str]:
        final_chunks: List[str] = []
        separator = separators[-1]
        new_separators = []

        for i, sep in enumerate(separators):
            if sep == "":
                separator = sep
                break
            if sep in text:
                separator = sep
                new_separators = separators[i + 1:]
                break

        splits = text.split(separator) if separator else list(text)

        current_doc: List[str] = []
        total_len = 0

        for s in splits:
            item = s if separator == "" else s + separator
            item_len = len(item)

            if total_len + item_len > self.chunk_size:
                if current_doc:
                    doc_content = "".join(current_doc).strip()
                    if doc_content:
                        final_chunks.append(doc_content)

                    # Compute overlap from end of current_doc
                    while total_len > self.chunk_overlap and current_doc:
                        removed = current_doc.pop(0)
                        total_len -= len(removed)

                if item_len > self.chunk_size and new_separators:
                    sub_chunks = self._split(item, new_separators)
                    final_chunks.extend(sub_chunks)
                    current_doc = []
                    total_len = 0
                else:
                    current_doc.append(item)
                    total_len += item_len
            else:
                current_doc.append(item)
                total_len += item_len

        if current_doc:
            doc_content = "".join(current_doc).strip()
            if doc_content:
                final_chunks.append(doc_content)

        return final_chunks

    def split_documents(
        self,
        doc_id: str,
        text: str,
        metadata: Optional[Dict[str, Any]] = None
    ) -> List[DocumentChunk]:
        raw_chunks = self.split_text(text)
        chunks: List[DocumentChunk] = []

        for idx, chunk_text in enumerate(raw_chunks):
            chunk_meta = dict(metadata or {})
            chunk_meta.update({
                "chunk_index": idx,
                "total_chunks": len(raw_chunks),
                "char_count": len(chunk_text)
            })
            chunk = DocumentChunk(
                chunk_id=f"{doc_id}_{idx}",
                doc_id=doc_id,
                text=chunk_text,
                metadata=chunk_meta
            )
            chunks.append(chunk)

        return chunks
