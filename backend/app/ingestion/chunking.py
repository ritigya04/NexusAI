"""Text cleaning and chunking.

Why chunk at all? Embedding a whole 40-page document into one vector averages away the details, and
an LLM prompt cannot hold every document anyway. We split text into passages small enough to be
specific but large enough to be self-contained.

Strategy (structure-aware recursive splitting):
1. Never cross a page or section boundary, so citations stay precise.
2. Split a block into paragraphs; split oversize paragraphs into sentences; split oversize
   sentences by characters as a last resort.
3. Greedily pack pieces up to `chunk_size` characters.
4. Start each new chunk with the last ~`overlap` characters of the previous one, so a fact that
   straddles a boundary is fully present in at least one chunk.

Defaults: 1200 characters (~300 tokens) with 200 characters overlap. Smaller chunks give sharper
matches but lose context; larger chunks carry context but dilute the embedding and cost more
prompt tokens. These are tunable and should be validated with the evaluation suite.
"""

import re
import unicodedata
from dataclasses import dataclass

from app.ingestion.parsers import TextBlock

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_HYPHEN_BREAK = re.compile(r"(\w)-\n(\w)")
_SPACES = re.compile(r"[ \t\u00a0]+")
_BLANKS = re.compile(r"\n{3,}")
_SENTENCE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")

MIN_CHUNK_CHARS = 40


def clean_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL.sub("", text)
    text = _HYPHEN_BREAK.sub(r"\1\2", text)  # "configu-\nration" -> "configuration" (PDF line wraps)
    text = "\n".join(_SPACES.sub(" ", line).strip() for line in text.split("\n"))
    return _BLANKS.sub("\n\n", text).strip()


@dataclass
class Chunk:
    index: int
    text: str
    page: int | None
    section: str | None
    char_start: int
    char_end: int

    @property
    def token_estimate(self) -> int:
        return max(1, len(self.text) // 4)  # ~4 characters per token for English


def _pieces(text: str, size: int) -> list[str]:
    """Break text into units no longer than `size`, preferring paragraph then sentence boundaries."""
    out: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= size:
            out.append(para)
            continue
        for sent in _SENTENCE.split(para):
            sent = sent.strip()
            while len(sent) > size:
                cut = sent.rfind(" ", 0, size)
                cut = cut if cut > size // 2 else size
                out.append(sent[:cut].strip())
                sent = sent[cut:].strip()
            if sent:
                out.append(sent)
    return out


def _overlap_tail(text: str, overlap: int) -> str:
    if overlap <= 0 or len(text) <= overlap:
        return ""
    tail = text[-overlap:]
    space = tail.find(" ")
    return tail[space + 1:] if 0 <= space < len(tail) - 1 else tail


def chunk_blocks(blocks: list[TextBlock], chunk_size: int = 1200, overlap: int = 200) -> list[Chunk]:
    if overlap >= chunk_size:
        raise ValueError("overlap must be smaller than chunk_size")
    chunks: list[Chunk] = []
    offset = 0
    for block in blocks:
        text = clean_text(block.text)
        if not text:
            continue
        current = ""
        start = offset
        for piece in _pieces(text, chunk_size - overlap):
            candidate = f"{current}\n\n{piece}" if current else piece
            if len(candidate) <= chunk_size:
                current = candidate
                continue
            chunks.append(Chunk(len(chunks), current, block.page, block.section, start, start + len(current)))
            tail = _overlap_tail(current, overlap)
            start = start + len(current) - len(tail)
            current = f"{tail} {piece}".strip() if tail else piece
        if current:
            chunks.append(Chunk(len(chunks), current, block.page, block.section, start, start + len(current)))
        offset += len(text) + 2
    kept = [c for c in chunks if len(c.text) >= MIN_CHUNK_CHARS] or chunks[:1]
    for i, c in enumerate(kept):
        c.index = i
    return kept


def contextualize(title: str, section: str | None, text: str) -> str:
    """Text that gets *embedded*: a short header gives the chunk its document context.

    A chunk that says "Set it to 30 seconds" is ambiguous alone; "Payments API > Retries" fixes that.
    The stored and displayed text stays unchanged.
    """
    header = f"{title} > {section}" if section else title
    return f"{header}\n{text}"
