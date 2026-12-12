"""Recursive character chunking that prefers paragraph > line > sentence > word boundaries."""
import re

SEPARATORS = ["\n\n", "\n", r"(?<=[.!?])\s+", " "]


def _split(text: str, size: int, seps: list[str]) -> list[str]:
    if len(text) <= size:
        return [text]
    if not seps:
        return [text[i:i + size] for i in range(0, len(text), size)]
    sep, rest = seps[0], seps[1:]
    parts = re.split(sep, text) if sep.startswith("(?") else text.split(sep)
    joiner = " " if sep.startswith("(?") else sep
    out, buf = [], ""
    for p in parts:
        if not p:
            continue
        candidate = f"{buf}{joiner}{p}" if buf else p
        if len(candidate) <= size:
            buf = candidate
            continue
        if buf:
            out.append(buf)
        if len(p) > size:
            out.extend(_split(p, size, rest))
            buf = ""
        else:
            buf = p
    if buf:
        out.append(buf)
    return out


def chunk_text(text: str, size: int = 900, overlap: int = 150) -> list[str]:
    pieces = [p.strip() for p in _split(text, size, SEPARATORS) if p.strip()]
    if overlap <= 0 or len(pieces) < 2:
        return pieces
    chunks = [pieces[0]]
    for prev, cur in zip(pieces, pieces[1:]):
        tail = prev[-overlap:]
        cut = tail.find(" ")
        tail = tail[cut + 1:] if 0 <= cut < len(tail) - 1 else tail
        chunks.append(f"{tail} {cur}".strip())
    return chunks
