"""Document ingestion: validation + text extraction for PDF, DOCX, XLSX, PPTX, CSV, TXT, Markdown, HTML, JSON,
XML and RTF.

Security: extension allow-list, size limit, magic-byte sniffing (a renamed .exe is rejected), zip-bomb
guard for Office files, and nothing is ever executed — files are only parsed for text.
"""
import csv
import io
import re
import zipfile
from xml.etree import ElementTree

from ..config import settings

TEXT_TYPES = {".txt": "text/plain", ".md": "text/markdown", ".markdown": "text/markdown", ".csv": "text/csv",
              ".tsv": "text/tab-separated-values", ".json": "application/json", ".log": "text/plain",
              ".html": "text/html", ".htm": "text/html", ".xml": "application/xml",
              ".rtf": "application/rtf"}
BINARY_TYPES = {".pdf": "application/pdf",
                ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation"}
OFFICE = {".docx", ".xlsx", ".pptx"}
SUPPORTED = {**TEXT_TYPES, **BINARY_TYPES}
MAX_UNZIPPED = 80_000_000
MAX_CHARS = 2_000_000


class IngestError(ValueError):
    pass


def extension(filename: str) -> str:
    name = filename.lower().strip()
    return name[name.rfind("."):] if "." in name else ""


def validate(filename: str, data: bytes) -> str:
    ext = extension(filename)
    if ext not in SUPPORTED:
        raise IngestError(f"Unsupported file type '{ext or filename}'. Supported: {', '.join(sorted(SUPPORTED))}.")
    if len(data) > settings.upload_max_mb * 1024 * 1024:
        raise IngestError(f"File is larger than {settings.upload_max_mb} MB.")
    if not data:
        raise IngestError("File is empty.")
    if ext == ".pdf" and not data.startswith(b"%PDF"):
        raise IngestError("File content is not a PDF.")
    if ext in OFFICE and not data.startswith(b"PK"):
        raise IngestError(f"File content is not a valid {ext} document.")
    if ext in TEXT_TYPES and b"\x00" in data[:4096]:
        raise IngestError("Text file contains binary data.")
    return SUPPORTED[ext]


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _zip(data: bytes) -> zipfile.ZipFile:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise IngestError("Corrupt Office document.") from exc
    if sum(i.file_size for i in zf.infolist()) > MAX_UNZIPPED:
        raise IngestError("Document expands to an unsafe size.")
    return zf


def _docx(data: bytes) -> str:
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    with _zip(data) as zf:
        try:
            root = ElementTree.fromstring(zf.read("word/document.xml"))
        except KeyError as exc:
            raise IngestError("DOCX has no document body.") from exc
    paragraphs = []
    for p in root.iter(f"{ns}p"):
        text = "".join(t.text or "" for t in p.iter(f"{ns}t"))
        if text.strip():
            paragraphs.append(text)
    return "\n\n".join(paragraphs)


def _xlsx(data: bytes) -> str:
    import openpyxl

    _zip(data).close()  # size guard before openpyxl unpacks it
    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001 - openpyxl raises many types for bad files
        raise IngestError(f"Could not read spreadsheet ({type(exc).__name__}).") from exc
    parts = []
    for ws in wb.worksheets:
        rows = []
        for row in ws.iter_rows(values_only=True):
            if any(v is not None for v in row):
                rows.append(", ".join("" if v is None else str(v) for v in row))
            if len(rows) >= 20000:
                break
        if rows:
            parts.append(f"## Sheet: {ws.title}\n" + "\n".join(rows))
    wb.close()
    return "\n\n".join(parts)


def _pptx(data: bytes) -> str:
    ns = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    with _zip(data) as zf:
        names = [n for n in zf.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)]
        names.sort(key=lambda n: int(re.sub(r"\D", "", n.rsplit("/", 1)[1])))
        slides = []
        for i, name in enumerate(names[:500], 1):
            root = ElementTree.fromstring(zf.read(name))
            lines = ["".join(t.text or "" for t in p.iter(f"{ns}t")) for p in root.iter(f"{ns}p")]
            text = "\n".join(line for line in lines if line.strip())
            if text:
                slides.append(f"[Slide {i}]\n{text}")
    return "\n\n".join(slides)


def _rtf(raw: str) -> str:
    """Plain text from RTF: drop font/colour tables, control words and braces (good enough to read it)."""
    text = re.sub(r"\{\\(?:\*|fonttbl|colortbl|stylesheet|info)(?:[^{}]|\{[^{}]*\})*\}", "", raw)
    text = re.sub(r"\\(?:par|pard|line)\b ?", "\n", text)
    text = re.sub(r"\\'([0-9a-fA-F]{2})", lambda m: bytes.fromhex(m.group(1)).decode("cp1252", "replace"), text)
    text = re.sub(r"\\[a-zA-Z]+-?\d* ?|\\[^a-zA-Z]", "", text)
    return text.replace("{", "").replace("}", "")


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise IngestError("Encrypted PDFs are not supported.")
        pages = [(page.extract_text() or "").strip() for page in reader.pages[:500]]
    except PdfReadError as exc:
        raise IngestError(f"Could not read PDF ({exc}).") from exc
    text = "\n\n".join(f"[Page {i + 1}]\n{t}" for i, t in enumerate(pages) if t)
    if not text:
        raise IngestError("No extractable text in this PDF (scanned PDFs need OCR, which is not enabled).")
    return text


def _csv(text: str, delimiter: str) -> str:
    rows = list(csv.reader(io.StringIO(text), delimiter=delimiter))
    if not rows:
        return ""
    header = rows[0]
    lines = [f"Columns: {', '.join(header)}"]
    for r in rows[1:20001]:
        lines.append("; ".join(f"{h}: {v}" for h, v in zip(header, r, strict=False) if v != ""))
    return "\n".join(lines)


def extract_text(filename: str, data: bytes) -> tuple[str, str]:
    """Validate and extract plain text. Returns (text, mime)."""
    mime = validate(filename, data)
    ext = extension(filename)
    if ext == ".pdf":
        text = _pdf(data)
    elif ext == ".docx":
        text = _docx(data)
    elif ext == ".xlsx":
        text = _xlsx(data)
    elif ext == ".pptx":
        text = _pptx(data)
    else:
        raw = _decode(data)
        if ext in {".html", ".htm"}:
            from ..tools.web import html_to_text

            title, body = html_to_text(raw)
            text = f"{title}\n\n{body}" if title else body
        elif ext == ".rtf":
            text = _rtf(raw)
        elif ext in {".csv", ".tsv"}:
            text = _csv(raw, "\t" if ext == ".tsv" else ",")
        else:
            text = raw
    text = re.sub(r"[ \t]+\n", "\n", text).strip()
    if not text:
        raise IngestError("No text could be extracted from this file.")
    return text[:MAX_CHARS], mime
