"""Minimal NexusAI API client for scripts. Run scripts with the backend's environment:

    uv run --project backend python evaluation/scripts/<script>.py --help
"""

import json
from collections.abc import Iterator
from pathlib import Path

import httpx


class Nexus:
    def __init__(self, base_url: str, email: str, password: str) -> None:
        self.client = httpx.Client(base_url=base_url.rstrip("/") + "/api/v1", timeout=120)
        resp = self.client.post("/auth/login", json={"email": email, "password": password})
        if resp.status_code != 200:
            raise SystemExit(f"Login failed ({resp.status_code}): {resp.text}")

    def _check(self, resp: httpx.Response) -> dict | list:
        if resp.status_code >= 400:
            raise RuntimeError(f"{resp.request.method} {resp.request.url.path} -> {resp.status_code}: {resp.text[:300]}")
        return resp.json() if resp.content else {}

    def get(self, path: str, **params) -> dict | list:
        return self._check(self.client.get(path, params=params))

    def post(self, path: str, body: dict | None = None) -> dict | list:
        return self._check(self.client.post(path, json=body))

    def upload(self, path: Path) -> dict:
        with path.open("rb") as f:
            resp = self.client.post("/documents", files={"file": (path.name, f.read())})
        if resp.status_code == 409:
            return {"skipped": path.name, "reason": resp.json()["error"]["message"]}
        return self._check(resp)  # type: ignore[return-value]

    def chat(self, message: str) -> dict:
        """Ask a question and collect the streamed answer."""
        answer, sources, done = [], [], {}
        with self.client.stream("POST", "/chat/stream", json={"message": message}) as resp:
            for event, data in _sse(resp.iter_lines()):
                if event == "sources":
                    sources = data["sources"]
                elif event == "token":
                    answer.append(data["text"])
                elif event == "done":
                    done = data
                elif event == "error":
                    raise RuntimeError(data["message"])
        return {"answer": "".join(answer), "sources": sources, **done}


def _sse(lines: Iterator[str]) -> Iterator[tuple[str, dict]]:
    event, data = "message", []
    for line in lines:
        if not line:
            if data:
                yield event, json.loads("\n".join(data))
            event, data = "message", []
        elif line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].strip())
