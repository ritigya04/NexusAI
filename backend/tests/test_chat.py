import json

from app.services.chat import extract_citations
from tests.conftest import PAYMENTS_MD, RUNBOOK_MD, upload


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        if block.startswith(":"):  # keep-alive comment
            continue
        lines = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def ask(client, message, conversation_id=None):
    body = {"message": message}
    if conversation_id:
        body["conversation_id"] = conversation_id
    resp = client.post("/api/v1/chat/stream", json=body)
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    return parse_sse(resp.text)


def test_extract_citations_ignores_invented_ids():
    sources = [{"id": "S1", "chunk_id": "a"}, {"id": "S2", "chunk_id": "b"}]
    cited = extract_citations("x [S2] y [S1][S2] z [S7]", sources)
    assert [c["id"] for c in cited] == ["S2", "S1"]


def test_streaming_answer_with_citations(client, fake_llm):
    upload(client, "payments.md", PAYMENTS_MD)
    upload(client, "runbook.md", RUNBOOK_MD)
    events = ask(client, "How do payment retries work?")
    names = [e for e, _ in events]
    assert names[0] == "start" and names[1] == "sources" and names[-1] == "done"
    assert names.count("token") > 1
    sources = events[1][1]["sources"]
    assert sources and {"title", "page", "section", "snippet", "document_id"} <= set(sources[0])
    done = events[-1][1]
    assert done["grounded"] is True
    assert [c["id"] for c in done["citations"]][0] == "S1"
    assert "S99" not in [c["id"] for c in done["citations"]]
    conv_id = events[0][1]["conversation_id"]
    conv = client.get(f"/api/v1/conversations/{conv_id}").json()
    assert [m["role"] for m in conv["messages"]] == ["user", "assistant"]
    assert conv["messages"][1]["retrieval"]["usage"]["prompt_tokens"] == 300
    assert conv["title"].startswith("How do payment retries work")


def test_follow_up_question_is_rewritten(client, fake_llm):
    upload(client, "payments.md", PAYMENTS_MD)
    first = ask(client, "How do payment retries work?")
    conv_id = first[0][1]["conversation_id"]
    follow = ask(client, "what about the delay?", conv_id)
    sources_event = follow[1][1]
    assert sources_event["rewritten"] is True
    assert "payments retry policy" in sources_event["query"]
    assert len(client.get(f"/api/v1/conversations/{conv_id}").json()["messages"]) == 4


def test_insufficient_evidence_skips_llm(client, fake_llm):
    events = ask(client, "What is our vacation policy?")
    done = events[-1][1]
    assert done["grounded"] is False and done["citations"] == []
    text = "".join(d["text"] for e, d in events if e == "token")
    assert "don't have enough information" in text
    assert not any("source" in prompt for _, prompt in fake_llm.calls)


def test_llm_not_configured_returns_error_event(client):
    upload(client, "payments.md", PAYMENTS_MD)
    events = ask(client, "How do retries work?")
    assert events[-1][0] == "error" and events[-1][1]["code"] == "llm_not_configured"


def test_conversation_management_and_feedback(client, fake_llm):
    upload(client, "payments.md", PAYMENTS_MD)
    events = ask(client, "How do payment retries work?")
    conv_id = events[0][1]["conversation_id"]
    message_id = events[-1][1]["message_id"]
    assert client.patch(f"/api/v1/conversations/{conv_id}", json={"title": "Retries"}).json()["title"] == "Retries"
    assert client.get("/api/v1/conversations", params={"q": "retr"}).json()["total"] == 1
    assert client.post("/api/v1/feedback", json={"message_id": message_id, "rating": 1}).status_code == 200
    assert client.post("/api/v1/feedback", json={"message_id": message_id, "rating": -1,
                                                 "comment": "missing detail"}).json()["rating"] == -1
    msgs = client.get(f"/api/v1/conversations/{conv_id}").json()["messages"]
    assert msgs[1]["feedback"] == -1
    assert client.delete(f"/api/v1/conversations/{conv_id}").status_code == 204
    assert client.get(f"/api/v1/conversations/{conv_id}").status_code == 404


def test_monitoring_metrics_reflect_real_usage(client, fake_llm):
    upload(client, "payments.md", PAYMENTS_MD)
    ask(client, "How do payment retries work?")
    m = client.get("/api/v1/evaluations/metrics").json()
    assert m["totals"]["questions"] == 1 and m["totals"]["llm_calls"] == 1
    assert m["totals"]["prompt_tokens"] == 300 and m["totals"]["estimated_cost_usd"] > 0
    assert m["documents_by_status"] == {"ready": 1}
    assert sum(d["questions"] for d in m["daily"]) == 1


def test_llm_failures_explain_the_cause_and_redact_keys():
    from app.llm.client import describe_llm_failure

    class FakeAPIError(Exception):
        def __init__(self, code, status, message):
            super().__init__(message)
            self.code, self.status, self.message = code, status, message

    not_found = describe_llm_failure(FakeAPIError(404, "NOT_FOUND", "models/x is not found"), "x")
    assert "GEMINI_MODEL" in not_found and "404" in not_found
    bad_key = describe_llm_failure(
        FakeAPIError(400, "INVALID_ARGUMENT", "API key not valid: AIzaSyA1234567890abcdef"), "m")
    assert "GEMINI_API_KEY" in bad_key and "AIzaSy" not in bad_key and "[redacted]" in bad_key
    assert "quota" in describe_llm_failure(FakeAPIError(429, "RESOURCE_EXHAUSTED", "quota"), "m")
    assert "TimeoutError" in describe_llm_failure(TimeoutError("slow"), "m")


def test_pump_sends_keepalives_while_the_source_is_silent():
    import time as _time

    from app.services.chat import pump

    def slow():
        _time.sleep(0.25)
        yield "a"
        yield "b"

    items = list(pump(slow(), interval=0.05))
    assert items.count(None) >= 2 and [x for x in items if x is not None] == ["a", "b"]

    def broken():
        raise RuntimeError("boom")
        yield  # pragma: no cover

    import pytest as _pytest
    with _pytest.raises(RuntimeError):
        list(pump(broken(), interval=0.05))


def test_only_transient_llm_errors_are_retried():
    from app.llm.client import is_transient

    class E(Exception):
        def __init__(self, code):
            self.code = code

    assert is_transient(E(504)) and is_transient(E(429)) and is_transient(TimeoutError())
    assert not is_transient(E(400)) and not is_transient(E(404))


def test_chat_stream_emits_keepalives_for_a_slow_model(client, fake_llm, monkeypatch):
    """A model that is silent longer than the keep-alive interval must not leave the SSE stream idle
    (the Next.js proxy would close it after 30 s and the browser would show a network error)."""
    import time as _time

    from app.services import chat as chat_service

    real_pump = chat_service.pump
    monkeypatch.setattr(chat_service, "pump", lambda source, interval=0.05: real_pump(source, 0.05))
    real_stream = fake_llm.stream

    def slow_stream(*args, **kwargs):
        _time.sleep(0.3)
        yield from real_stream(*args, **kwargs)

    monkeypatch.setattr(fake_llm, "stream", slow_stream)
    upload(client, "payments.md", PAYMENTS_MD)
    resp = client.post("/api/v1/chat/stream", json={"message": "How do payment retries work?"})
    assert ": keep-alive" in resp.text
    events = parse_sse(resp.text)
    assert events[-1][0] == "done" and events[-1][1]["grounded"] is True


def test_refusals_are_not_counted_as_grounded(client, fake_llm, monkeypatch):
    from app.services.chat import is_refusal

    assert is_refusal("I don\u2019t have enough information in the knowledge base to answer [S1].")
    assert not is_refusal("Retries use backoff [S1].")
    monkeypatch.setattr(type(fake_llm), "_answer", staticmethod(
        lambda prompt: "I don't have enough information in the knowledge base about Kubernetes [S1]."))
    upload(client, "payments.md", PAYMENTS_MD)
    done = ask(client, "What is our Kubernetes upgrade schedule?")[-1][1]
    assert done["grounded"] is False
