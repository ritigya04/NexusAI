import io

import pytest

from app.ingestion.chunking import chunk_blocks, clean_text, contextualize
from app.ingestion.parsers import TextBlock, UnsupportedFileError, detect_type, parse
from tests.conftest import PAYMENTS_MD, upload


def make_pdf(pages: list[str]) -> bytes:
    """Build a minimal valid PDF with one text line per page (no external tools)."""
    objs: list[bytes] = []
    kids = " ".join(f"{3 + i * 2} 0 R" for i in range(len(pages)))
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode())
    font_id = 3 + len(pages) * 2
    for i, text in enumerate(pages):
        content = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {4 + i * 2} 0 R "
                    f"/Resources << /Font << /F1 {font_id} 0 R >> >> >>".encode())
        objs.append(b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for n, body in enumerate(objs, start=1):
        offsets.append(out.tell())
        out.write(f"{n} 0 obj\n".encode() + body + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return out.getvalue()


def make_docx() -> bytes:
    import docx

    d = docx.Document()
    d.add_heading("Deployment Guide", level=1)
    d.add_paragraph("Deploy with the blue green strategy and verify the health endpoint returns 200.")
    d.add_heading("Rollback", level=2)
    d.add_paragraph("Run make rollback to restore the previous release within five minutes.")
    t = d.add_table(rows=2, cols=2)
    t.cell(0, 0).text, t.cell(0, 1).text = "Env", "URL"
    t.cell(1, 0).text, t.cell(1, 1).text = "prod", "https://example.internal"
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def test_detect_type_validates_content_not_just_extension():
    assert detect_type("a.md", b"# hi") == "md"
    with pytest.raises(UnsupportedFileError):
        detect_type("evil.pdf", b"MZ\x90\x00 not a pdf")
    with pytest.raises(UnsupportedFileError):
        detect_type("x.exe", b"MZ")
    with pytest.raises(UnsupportedFileError):
        detect_type("bin.txt", b"abc\x00\x01\x02")
    with pytest.raises(UnsupportedFileError):
        detect_type("fake.docx", b"PK\x03\x04garbage")


def test_markdown_sections_become_breadcrumbs():
    parsed = parse("md", PAYMENTS_MD.encode())
    sections = [b.section for b in parsed.blocks]
    assert "Payments API > Retries" in sections and "Payments API > Error codes" in sections
    assert parsed.metadata["title"] == "Payments API"


def test_markdown_code_fences_do_not_create_headings():
    md = "# Guide\n\n```bash\n# not a heading\necho hi\n```\n\n## Real\n\ntext here"
    sections = [b.section for b in parse("md", md.encode()).blocks]
    assert "Guide > not a heading" not in sections and "Guide > Real" in sections


def test_pdf_pages_preserved():
    parsed = parse("pdf", make_pdf(["Alpha page text about caching", "Beta page about queues"]))
    assert parsed.page_count == 2
    assert [b.page for b in parsed.blocks] == [1, 2]
    assert "Beta" in parsed.blocks[1].text


def test_docx_headings_and_tables():
    parsed = parse("docx", make_docx())
    sections = {b.section for b in parsed.blocks}
    assert {"Deployment Guide", "Rollback", "Table 1"} <= sections


def test_clean_text_fixes_pdf_artifacts():
    assert clean_text("configu-\nration   value\x07\n\n\n\nnext") == "configuration value\n\nnext"


def test_chunking_respects_size_overlap_and_boundaries():
    para = " ".join(f"Sentence number {i} explains a detail of the retry system." for i in range(80))
    blocks = [TextBlock(text=para, page=1), TextBlock(text="Short page two text that is long enough.", page=2)]
    chunks = chunk_blocks(blocks, chunk_size=400, overlap=80)
    assert all(len(c.text) <= 400 for c in chunks)
    assert [c.index for c in chunks] == list(range(len(chunks)))
    page1 = [c for c in chunks if c.page == 1]
    assert len(page1) > 3
    # consecutive chunks share overlapping text
    assert any(page1[0].text[-40:].split()[-1] in page1[1].text[:120] for _ in [0])
    assert chunks[-1].page == 2  # no chunk mixes pages


def test_chunking_rejects_bad_config():
    with pytest.raises(ValueError):
        chunk_blocks([TextBlock("x")], chunk_size=100, overlap=100)


def test_contextual_header():
    assert contextualize("API", "Retries", "Set it to 5").startswith("API > Retries\n")


def test_upload_pipeline_creates_chunks_and_vectors(client):
    doc = upload(client, "payments.md", PAYMENTS_MD)
    assert doc["title"] == "Payments API"
    assert doc["chunk_count"] >= 2 and doc["metadata"]["embedding_model"] == "hash"
    chunks = client.get(f"/api/v1/documents/{doc['id']}/chunks").json()["items"]
    assert chunks[0]["section"].startswith("Payments API")


def test_upload_pdf_and_docx(client):
    pdf = upload(client, "guide.pdf", make_pdf(["Cache invalidation happens every 60 seconds",
                                                  "Queue consumers scale horizontally"]))
    assert pdf["page_count"] == 2
    docx_doc = upload(client, "deploy.docx", make_docx())
    assert docx_doc["chunk_count"] >= 1


def test_upload_rejections(client, monkeypatch):
    from app.core.config import get_settings

    r = client.post("/api/v1/documents", files={"file": ("x.exe", b"MZ", "application/octet-stream")})
    assert r.status_code == 415 and r.json()["error"]["code"] == "unsupported_file"
    upload(client, "payments.md", PAYMENTS_MD)
    dup = client.post("/api/v1/documents", files={"file": ("copy.md", PAYMENTS_MD.encode(), "text/markdown")})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "duplicate_document"
    monkeypatch.setattr(get_settings(), "max_upload_mb", 0)
    big = client.post("/api/v1/documents", files={"file": ("big.txt", b"x" * 10, "text/plain")})
    assert big.status_code == 413


def test_failed_processing_is_reported(client):
    resp = client.post("/api/v1/documents", files={"file": ("scan.pdf", make_pdf([""]), "application/pdf")})
    doc = client.get(f"/api/v1/documents/{resp.json()['id']}").json()
    assert doc["status"] == "failed"
    assert "OCR" in doc["error_message"]


def test_search_list_reprocess_and_delete(client):
    doc = upload(client, "payments.md", PAYMENTS_MD)
    assert client.get("/api/v1/documents", params={"q": "payments"}).json()["total"] == 1
    assert client.get("/api/v1/documents", params={"q": "nothing"}).json()["total"] == 0
    re = client.post(f"/api/v1/documents/{doc['id']}/reprocess")
    assert re.status_code == 202
    again = client.get(f"/api/v1/documents/{doc['id']}").json()
    assert again["version"] == 2 and again["status"] == "ready"
    assert client.delete(f"/api/v1/documents/{doc['id']}").status_code == 204
    assert client.post("/api/v1/search", json={"query": "max_retry_attempts"}).json()["hits"] == []


def test_reindex_rebuilds_vectors_after_vector_store_loss(client):
    from qdrant_client import QdrantClient

    from app.rag.vector_store import VectorStore, set_vector_store

    upload(client, "payments.md", PAYMENTS_MD)
    client.post("/api/v1/incidents", json={"title": "Payments timing out", "logs": "ERROR PAY_TIMEOUT_504"})
    set_vector_store(VectorStore(QdrantClient(":memory:"), "test_chunks", 384))  # simulate a wiped cluster
    assert client.post("/api/v1/search", json={"query": "exponential backoff", "mode": "dense"}).json()["hits"] == []
    resp = client.post("/api/v1/documents/reindex")
    assert resp.status_code == 202 and resp.json() == {"documents": 1, "incidents": 1}
    assert client.post("/api/v1/search", json={"query": "exponential backoff", "mode": "dense"}).json()["hits"]
    assert client.post("/api/v1/incidents/similar", json={"query": "payments timing out"}).json()
