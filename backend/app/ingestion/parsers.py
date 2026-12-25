"""File validation and text extraction.

Each parser returns `TextBlock`s that keep page and section information, so every chunk created from
them can be cited precisely ("runbook.pdf, page 4" or "api.md > Retries").
"""

import io
import re
import zipfile
from dataclasses import dataclass, field

from app.core.errors import AppError

ALLOWED_EXTENSIONS = {".pdf": "pdf", ".txt": "txt", ".md": "md", ".markdown": "md", ".docx": "docx"}
MIME_TYPES = {
    "pdf": "application/pdf",
    "txt": "text/plain",
    "md": "text/markdown",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


class UnsupportedFileError(AppError):
    status_code = 415
    code = "unsupported_file"


@dataclass
class TextBlock:
    text: str
    page: int | None = None
    section: str | None = None


@dataclass
class ParsedDocument:
    blocks: list[TextBlock]
    page_count: int | None = None
    metadata: dict = field(default_factory=dict)


def detect_type(filename: str, data: bytes) -> str:
    """Validate by extension AND content signature; never trust the client's Content-Type."""
    lower = filename.lower()
    ext = next((e for e in ALLOWED_EXTENSIONS if lower.endswith(e)), None)
    if ext is None:
        raise UnsupportedFileError("Only PDF, DOCX, Markdown and TXT files are supported")
    kind = ALLOWED_EXTENSIONS[ext]
    if not data:
        raise UnsupportedFileError("The file is empty")
    if kind == "pdf" and not data.startswith(b"%PDF-"):
        raise UnsupportedFileError("File has a .pdf extension but is not a PDF")
    if kind == "docx":
        if not data.startswith(b"PK\x03\x04"):
            raise UnsupportedFileError("File has a .docx extension but is not a DOCX document")
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                if "word/document.xml" not in zf.namelist():
                    raise UnsupportedFileError("DOCX archive is missing word/document.xml")
        except zipfile.BadZipFile as exc:
            raise UnsupportedFileError("DOCX file is corrupted") from exc
    if kind in ("txt", "md"):
        if b"\x00" in data[:8192]:
            raise UnsupportedFileError("Text file appears to be binary")
    return kind


def _decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def parse_pdf(data: bytes) -> ParsedDocument:
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise UnsupportedFileError("Encrypted PDFs are not supported")
        blocks = []
        for i, page in enumerate(reader.pages, start=1):
            text = page.extract_text() or ""
            if text.strip():
                blocks.append(TextBlock(text=text, page=i))
        meta = {}
        if reader.metadata:
            meta = {k: str(v) for k, v in {"title": reader.metadata.title,
                                           "author": reader.metadata.author}.items() if v}
        if not blocks:
            raise UnsupportedFileError(
                "No extractable text found. Scanned PDFs need OCR, which is not supported yet.")
        return ParsedDocument(blocks=blocks, page_count=len(reader.pages), metadata=meta)
    except PdfReadError as exc:
        raise UnsupportedFileError(f"Could not read PDF: {exc}") from exc


def parse_docx(data: bytes) -> ParsedDocument:
    import docx

    document = docx.Document(io.BytesIO(data))
    blocks: list[TextBlock] = []
    section: str | None = None
    buffer: list[str] = []

    def flush() -> None:
        if buffer:
            blocks.append(TextBlock(text="\n\n".join(buffer), section=section))
            buffer.clear()

    for para in document.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style = (para.style.name or "").lower() if para.style is not None else ""
        if style.startswith("heading") or style == "title":
            flush()
            section = text[:255]
        else:
            buffer.append(text)
    flush()
    for t_index, table in enumerate(document.tables, start=1):
        rows = [" | ".join(cell.text.strip() for cell in row.cells) for row in table.rows]
        if any(r.strip(" |") for r in rows):
            blocks.append(TextBlock(text="\n".join(rows), section=f"Table {t_index}"))
    props = document.core_properties
    meta = {k: v for k, v in {"title": props.title, "author": props.author}.items() if v}
    if not blocks:
        raise UnsupportedFileError("The DOCX document contains no text")
    return ParsedDocument(blocks=blocks, metadata=meta)


_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
_FENCE = re.compile(r"^\s*(```|~~~)")


def parse_markdown(data: bytes) -> ParsedDocument:
    text = _decode_text(data)
    blocks: list[TextBlock] = []
    path: list[str] = []  # heading breadcrumb, e.g. ["Payments API", "Retries"]
    buffer: list[str] = []
    in_code = False

    def flush() -> None:
        body = "\n".join(buffer).strip()
        if body:
            blocks.append(TextBlock(text=body, section=" > ".join(path)[:255] or None))
        buffer.clear()

    for line in text.splitlines():
        if _FENCE.match(line):
            in_code = not in_code
        m = None if in_code else _HEADING.match(line)
        if m:
            flush()
            level = len(m.group(1))
            path[:] = path[: level - 1] + [m.group(2).strip()]
        else:
            buffer.append(line)
    flush()
    if not blocks:
        raise UnsupportedFileError("The Markdown file contains no text")
    meta = {"title": path[0]} if path else {}
    first_h1 = next((b.section.split(" > ")[0] for b in blocks if b.section), None)
    if first_h1:
        meta["title"] = first_h1
    return ParsedDocument(blocks=blocks, metadata=meta)


def parse_text(data: bytes) -> ParsedDocument:
    text = _decode_text(data)
    if not text.strip():
        raise UnsupportedFileError("The text file is empty")
    return ParsedDocument(blocks=[TextBlock(text=text)])


PARSERS = {"pdf": parse_pdf, "docx": parse_docx, "md": parse_markdown, "txt": parse_text}


def parse(kind: str, data: bytes) -> ParsedDocument:
    return PARSERS[kind](data)
