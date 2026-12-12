"""Text extraction for PDF, DOCX, PPTX, XLSX, CSV, TXT/MD. Returns page-aware segments."""
import csv
import io
import re
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Segment:
    text: str
    page: int | None  # page / slide / sheet number (1-based) where meaningful


SUPPORTED = {".pdf", ".docx", ".pptx", ".xlsx", ".csv", ".txt", ".md", ".json"}


class UnsupportedFile(ValueError):
    pass


def clean(text: str) -> str:
    text = text.replace("\x00", " ")
    text = re.sub(r"-\n(\w)", r"\1", text)          # de-hyphenate line breaks
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _table_to_md(rows: list[list]) -> str:
    rows = [[("" if c is None else str(c)).replace("|", "/").strip() for c in r] for r in rows if any(r)]
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    head = "| " + " | ".join(rows[0]) + " |\n|" + "---|" * width + "\n"
    return head + "\n".join("| " + " | ".join(r) + " |" for r in rows[1:])


def extract(path: str | Path, filename: str) -> list[Segment]:
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED:
        raise UnsupportedFile(f"Unsupported file type: {ext}")
    data = Path(path).read_bytes()

    if ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        segs = [Segment(clean(p.extract_text() or ""), i + 1) for i, p in enumerate(reader.pages)]
        segs = [s for s in segs if s.text]
        if not segs:
            raise UnsupportedFile("No extractable text (scanned PDF? OCR arrives in phase 2).")
        return segs

    if ext == ".docx":
        import docx
        d = docx.Document(io.BytesIO(data))
        parts = [p.text for p in d.paragraphs if p.text.strip()]
        for t in d.tables:
            parts.append(_table_to_md([[c.text for c in r.cells] for r in t.rows]))
        return [Segment(clean("\n".join(parts)), None)]

    if ext == ".pptx":
        from pptx import Presentation
        prs = Presentation(io.BytesIO(data))
        segs = []
        for i, slide in enumerate(prs.slides, 1):
            texts = [sh.text_frame.text for sh in slide.shapes if sh.has_text_frame and sh.text_frame.text.strip()]
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
                texts.append("Notes: " + slide.notes_slide.notes_text_frame.text)
            if texts:
                segs.append(Segment(clean("\n".join(texts)), i))
        return segs

    if ext == ".xlsx":
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        segs = []
        for i, ws in enumerate(wb.worksheets, 1):
            rows = [list(r) for _, r in zip(range(2000), ws.iter_rows(values_only=True))]
            md = _table_to_md(rows)
            if md:
                segs.append(Segment(f"Sheet: {ws.title}\n{md}", i))
        return segs

    text = data.decode("utf-8", errors="ignore")
    if ext == ".csv":
        rows = list(csv.reader(io.StringIO(text)))[:2000]
        return [Segment(_table_to_md(rows), None)]
    return [Segment(clean(text), None)]
