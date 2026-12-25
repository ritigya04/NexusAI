"""Thin GitHub REST API client.

Authentication: a fine-grained personal access token per organization, restricted by the user to selected
repositories with read-only Contents/Metadata/Issues permissions (plus Issues: write only if issue creation
is wanted). That is least privilege without registering an OAuth/GitHub App (see docs for the upgrade path).

Limitations: 5,000 requests/hour per token; code search requires the repository to be indexed by GitHub
(default branch only) and has its own lower rate limit; file content via the contents API is limited to 1 MB.
"""

import base64
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError

MAX_FILE_BYTES = 1_000_000


class GitHubError(AppError):
    status_code = 502
    code = "github_error"


class GitHubClient:
    def __init__(self, token: str, transport: httpx.BaseTransport | None = None) -> None:
        self._client = httpx.Client(
            base_url=get_settings().github_api_url, timeout=20.0, transport=transport,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                     "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "NexusAI"},
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "GitHubClient":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        try:
            resp = self._client.request(method, path, **kwargs)
        except httpx.HTTPError as exc:
            raise GitHubError(f"Could not reach GitHub ({type(exc).__name__})") from exc
        if resp.status_code == 401:
            # Never 401: in this API a 401 means "your NexusAI session is invalid" and makes the browser sign
            # the user out. A token GitHub rejects while connecting is bad input (400); a stored token that
            # stopped working later is an upstream failure (502).
            raise GitHubError("GitHub rejected the token. Check that it is copied completely and has not "
                              "expired or been revoked.", code="github_auth_failed",
                              status_code=400 if path == "/user" else 502)
        if resp.status_code == 403 and resp.headers.get("x-ratelimit-remaining") == "0":
            raise GitHubError("GitHub API rate limit exceeded. Try again later.", code="github_rate_limited",
                              status_code=429)
        if resp.status_code in (403, 404):
            raise NotFoundError("Not found on GitHub, or the token lacks access to it", code="github_not_found")
        if resp.status_code == 422:
            raise GitHubError(f"GitHub rejected the request: {resp.json().get('message', '')}",
                              code="github_validation", status_code=422)
        if resp.status_code >= 400:
            raise GitHubError(f"GitHub returned HTTP {resp.status_code}")
        return resp

    def get(self, url_path: str, /, **params: Any) -> Any:
        return self._request("GET", url_path, params={k: v for k, v in params.items() if v is not None}).json()

    # --- Endpoints ---
    def user(self) -> tuple[dict, str | None]:
        resp = self._request("GET", "/user")
        return resp.json(), resp.headers.get("x-oauth-scopes")

    def list_repos(self, page: int = 1) -> list[dict]:
        return self.get("/user/repos", per_page=50, page=page, sort="updated",
                        affiliation="owner,collaborator,organization_member")

    def repo(self, full_name: str) -> dict:
        return self.get(f"/repos/{full_name}")

    def tree(self, full_name: str, path: str = "", ref: str | None = None) -> list[dict]:
        data = self.get(f"/repos/{full_name}/contents/{path.strip('/')}", ref=ref)
        if isinstance(data, dict):  # a file, not a directory
            return [data]
        return sorted(data, key=lambda e: (e.get("type") != "dir", e.get("name", "").lower()))

    def file(self, full_name: str, path: str, ref: str | None = None) -> dict:
        data = self.get(f"/repos/{full_name}/contents/{path.strip('/')}", ref=ref)
        if isinstance(data, list) or data.get("type") != "file":
            raise GitHubError("Path is a directory, not a file", code="github_not_a_file", status_code=400)
        if data.get("size", 0) > MAX_FILE_BYTES or data.get("encoding") != "base64":
            raise GitHubError("File is too large to display (over 1 MB)", code="github_file_too_large",
                              status_code=413)
        raw = base64.b64decode(data.get("content", ""))
        try:
            content = raw.decode("utf-8")
            binary = False
        except UnicodeDecodeError:
            content, binary = "", True
        return {"path": data["path"], "sha": data["sha"], "size": data["size"], "html_url": data.get("html_url"),
                "content": content, "binary": binary}

    def commits(self, full_name: str, path: str | None = None, per_page: int = 20) -> list[dict]:
        return self.get(f"/repos/{full_name}/commits", path=path, per_page=per_page)

    def commit(self, full_name: str, sha: str) -> dict:
        return self.get(f"/repos/{full_name}/commits/{sha}")

    def issues(self, full_name: str, state: str = "open", per_page: int = 30) -> list[dict]:
        items = self.get(f"/repos/{full_name}/issues", state=state, per_page=per_page)
        return [i for i in items if "pull_request" not in i]  # the issues API also returns PRs

    def search_code(self, full_name: str, query: str, per_page: int = 20) -> dict:
        return self.get("/search/code", q=f"{query} repo:{full_name}", per_page=per_page)

    def languages(self, full_name: str) -> dict:
        return self.get(f"/repos/{full_name}/languages")

    def readme(self, full_name: str) -> str | None:
        try:
            data = self.get(f"/repos/{full_name}/readme")
        except NotFoundError:
            return None
        return base64.b64decode(data.get("content", "")).decode("utf-8", errors="replace")

    def create_issue(self, full_name: str, title: str, body: str, labels: list[str] | None = None) -> dict:
        payload: dict[str, Any] = {"title": title, "body": body}
        if labels:
            payload["labels"] = labels
        return self._request("POST", f"/repos/{full_name}/issues", json=payload).json()
