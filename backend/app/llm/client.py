"""LLM client abstraction with a Gemini implementation, plus usage tracking.

Business logic depends on the `LLMClient` protocol, not on Gemini, so the provider can be swapped
(or faked in tests) without touching the RAG or agent code.
"""

import json
import logging
import re
import time
import uuid
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from app.core.config import get_settings
from app.core.errors import ServiceUnavailableError

logger = logging.getLogger("nexusai.llm")


@dataclass
class ChatTurn:
    role: Literal["user", "assistant"]
    content: str


@dataclass
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0


@dataclass
class LLMResult:
    text: str
    model: str
    usage: Usage = field(default_factory=Usage)


class LLMNotConfiguredError(ServiceUnavailableError):
    code = "llm_not_configured"


class LLMError(ServiceUnavailableError):
    code = "llm_error"
    provider_status: int | None = None  # HTTP status from the provider, e.g. 429
    retry_after: float | None = None  # seconds the provider asked us to wait, if it said


def retry_after_seconds(exc: Exception) -> float | None:
    """Read Google's RetryInfo ("retryDelay": "37s") or a "retry in 37.2s" hint from a provider error."""
    details = getattr(exc, "details", None)
    error = details.get("error", details) if isinstance(details, dict) else None
    for d in (error or {}).get("details", []) if isinstance(error, dict) else []:
        delay = d.get("retryDelay") if isinstance(d, dict) else None
        if isinstance(delay, str) and delay.endswith("s"):
            try:
                return float(delay[:-1])
            except ValueError:
                pass
    m = re.search(r"retry in ([0-9.]+)\s*s", str(getattr(exc, "message", None) or exc), re.IGNORECASE)
    return float(m.group(1)) if m else None


def to_llm_error(exc: Exception, model: str) -> LLMError:
    err = LLMError(describe_llm_failure(exc, model))
    code = getattr(exc, "code", None)
    err.provider_status = code if isinstance(code, int) else None
    err.retry_after = retry_after_seconds(exc)
    return err


class LLMClient(Protocol):
    model: str

    def complete(self, system: str, turns: Sequence[ChatTurn], *, json_mode: bool = False,
                 temperature: float | None = None) -> LLMResult: ...

    def stream(self, system: str, turns: Sequence[ChatTurn], usage: Usage,
               temperature: float | None = None) -> Iterator[str]: ...


_KEY_PATTERN = re.compile(r"AIza[0-9A-Za-z_\-]{10,}")


def describe_llm_failure(exc: Exception, model: str) -> str:
    """Turn a provider exception into a message that says what went wrong and how to fix it.

    google-genai's APIError carries the HTTP code, a status and Google's own message. Google's message
    never contains the key, but anything key-shaped is redacted anyway before it is logged or shown.
    """
    code = getattr(exc, "code", None)
    status = getattr(exc, "status", None) or ""
    detail = _KEY_PATTERN.sub("[redacted]", str(getattr(exc, "message", None) or exc))[:300]
    lowered = detail.lower()
    if code == 400 and "api key" in lowered:
        hint = "Google rejected the API key. Check GEMINI_API_KEY in backend/.env."
    elif code in (401, 403):
        hint = (f"This API key may not use model '{model}'. Set GEMINI_MODEL in backend/.env to a model "
                "your key can use (for example gemini-3.5-flash-lite) and restart the backend.")
    elif code == 404:
        hint = (f"Model '{model}' is not available to this key. Set GEMINI_MODEL in backend/.env "
                "(for example gemini-3.5-flash-lite) and restart the backend.")
    elif code == 429:
        hint = "The Gemini quota or rate limit was reached. Wait a minute or check your quota in AI Studio."
    elif isinstance(code, int) and code >= 500:
        hint = ("Gemini did not answer in time or had a server error (it was retried once). This is usually "
                "temporary load on Google's side: try again in a minute. If it keeps happening, set "
                f"GEMINI_MODEL in backend/.env to a different model than '{model}'.")
    elif code is None:
        return f"The language model request failed ({type(exc).__name__}): {detail}"
    else:
        hint = "The language model request was rejected."
    return f"{hint} [Gemini {code} {status}: {detail}]"


def is_transient(exc: Exception) -> bool:
    """Server errors, rate limits and timeouts are worth one retry; bad keys and bad requests are not."""
    code = getattr(exc, "code", None)
    if isinstance(code, int):
        return code == 429 or code >= 500
    return isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower()


class GeminiClient:
    RETRY_DELAY_S = 2.0

    def __init__(self, api_key: str, model: str, timeout_s: float, thinking_level: str = "") -> None:
        from google import genai
        from google.genai import types

        self._types = types
        self.model = model
        # Gemini 3 models think at "high" by default, which is slow for RAG answers that only need to
        # summarise retrieved passages. 2.x models do not accept thinking_level, so it is skipped there.
        self._thinking_level = "" if model.startswith("gemini-2") else thinking_level.strip().upper()
        self._client = genai.Client(api_key=api_key,
                                    http_options=types.HttpOptions(timeout=int(timeout_s * 1000)))

    def _contents(self, turns: Sequence[ChatTurn]) -> list[Any]:
        t = self._types
        return [t.Content(role="model" if x.role == "assistant" else "user", parts=[t.Part(text=x.content)])
                for x in turns]

    def _config(self, system: str, json_mode: bool, temperature: float | None) -> Any:
        t = self._types
        return t.GenerateContentConfig(
            system_instruction=system,
            temperature=get_settings().llm_temperature if temperature is None else temperature,
            response_mime_type="application/json" if json_mode else None,
            thinking_config=t.ThinkingConfig(thinking_level=self._thinking_level) if self._thinking_level else None,
            automatic_function_calling=t.AutomaticFunctionCallingConfig(disable=True),
        )

    @staticmethod
    def _usage(meta: Any) -> Usage:
        if meta is None:
            return Usage()
        return Usage(prompt_tokens=meta.prompt_token_count or 0,
                     completion_tokens=(meta.candidates_token_count or 0) + (getattr(meta, "thoughts_token_count", 0)
                                                                            or 0))

    def complete(self, system: str, turns: Sequence[ChatTurn], *, json_mode: bool = False,
                 temperature: float | None = None) -> LLMResult:
        for attempt in (1, 2):
            try:
                resp = self._client.models.generate_content(model=self.model, contents=self._contents(turns),
                                                            config=self._config(system, json_mode, temperature))
                break
            except Exception as exc:
                if attempt == 1 and is_transient(exc):
                    logger.warning("gemini request failed, retrying once: %s", describe_llm_failure(exc, self.model))
                    time.sleep(self.RETRY_DELAY_S)
                    continue
                err = to_llm_error(exc, self.model)
                logger.warning("gemini request failed: %s", err.message)
                raise err from exc
        return LLMResult(text=resp.text or "", model=self.model, usage=self._usage(resp.usage_metadata))

    def stream(self, system: str, turns: Sequence[ChatTurn], usage: Usage,
               temperature: float | None = None) -> Iterator[str]:
        yielded = False
        for attempt in (1, 2):
            try:
                for chunk in self._client.models.generate_content_stream(
                        model=self.model, contents=self._contents(turns),
                        config=self._config(system, False, temperature)):
                    if chunk.usage_metadata is not None:
                        u = self._usage(chunk.usage_metadata)
                        usage.prompt_tokens, usage.completion_tokens = u.prompt_tokens, u.completion_tokens
                    if chunk.text:
                        yielded = True
                        yield chunk.text
                return
            except Exception as exc:
                # Retry only before any text went out; a retry after that would duplicate the answer.
                if attempt == 1 and not yielded and is_transient(exc):
                    logger.warning("gemini stream failed, retrying once: %s", describe_llm_failure(exc, self.model))
                    time.sleep(self.RETRY_DELAY_S)
                    continue
                err = to_llm_error(exc, self.model)
                logger.warning("gemini stream failed: %s", err.message)
                raise err from exc


_override: LLMClient | None = None
_client_cache: LLMClient | None = None


def set_llm(client: LLMClient | None) -> None:
    global _override
    _override = client


def get_llm() -> LLMClient:
    global _client_cache
    if _override is not None:
        return _override
    s = get_settings()
    if s.llm_provider == "none" or not s.gemini_api_key:
        raise LLMNotConfiguredError(
            "No LLM is configured. Set GEMINI_API_KEY in backend/.env (get one at https://aistudio.google.com).")
    if _client_cache is None:
        _client_cache = GeminiClient(s.gemini_api_key, s.gemini_model, s.llm_timeout_seconds,
                                     s.gemini_thinking_level)
    return _client_cache


def llm_available() -> bool:
    try:
        get_llm()
        return True
    except LLMNotConfiguredError:
        return False


def estimate_cost(usage: Usage) -> float:
    s = get_settings()
    return round(usage.prompt_tokens / 1e6 * s.llm_input_price_per_m
                 + usage.completion_tokens / 1e6 * s.llm_output_price_per_m, 6)


def record_call(org_id: uuid.UUID | None, user_id: uuid.UUID | None, purpose: str, model: str, usage: Usage,
                latency_ms: int, status: str = "success", error: str | None = None) -> None:
    """Persist one LLM call for the monitoring dashboard (own session, never breaks the caller)."""
    from app.db.session import session_factory
    from app.models import LlmCall

    try:
        with session_factory()() as db:
            db.add(LlmCall(organization_id=org_id, user_id=user_id, purpose=purpose, model=model, status=status,
                           prompt_tokens=usage.prompt_tokens, completion_tokens=usage.completion_tokens,
                           latency_ms=latency_ms, estimated_cost_usd=estimate_cost(usage), error=error))
            db.commit()
    except Exception:
        logger.exception("failed to record llm call")
    _langfuse_generation(purpose, model, usage, latency_ms, status)


def _langfuse_generation(purpose: str, model: str, usage: Usage, latency_ms: int, status: str) -> None:
    """Optional: mirror usage to Langfuse when keys are configured and the extra is installed.

    Only metadata is sent (no prompts or document text), which keeps tenant data out of the trace store.
    """
    s = get_settings()
    if not (s.langfuse_public_key and s.langfuse_secret_key):
        return
    try:
        from langfuse import get_client

        with get_client().start_as_current_observation(
            name=f"nexusai.{purpose}", as_type="generation", model=model,
            usage_details={"input": usage.prompt_tokens, "output": usage.completion_tokens},
            metadata={"latency_ms": latency_ms, "status": status},
        ):
            pass
    except Exception:
        logger.debug("langfuse export skipped", exc_info=True)


def complete_tracked(org_id: uuid.UUID | None, user_id: uuid.UUID | None, purpose: str, system: str,
                     turns: Sequence[ChatTurn], *, json_mode: bool = False,
                     temperature: float | None = None) -> LLMResult:
    llm = get_llm()
    start = time.perf_counter()
    try:
        result = llm.complete(system, turns, json_mode=json_mode, temperature=temperature)
    except Exception as exc:
        record_call(org_id, user_id, purpose, llm.model, Usage(), int((time.perf_counter() - start) * 1000),
                    "error", str(exc)[:500])
        raise
    record_call(org_id, user_id, purpose, result.model, result.usage, int((time.perf_counter() - start) * 1000))
    return result


_JSON_BLOCK = re.compile(r"\{.*\}", re.DOTALL)


def parse_json(text: str) -> dict:
    """Parse a JSON object from model output, tolerating ```json fences and surrounding prose."""
    text = text.strip()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        match = _JSON_BLOCK.search(text)
        if not match:
            raise LLMError("The model did not return valid JSON") from None
        try:
            data = json.loads(match.group(0))
        except json.JSONDecodeError as exc:
            raise LLMError("The model did not return valid JSON") from exc
    if not isinstance(data, dict):
        raise LLMError("The model returned JSON that is not an object")
    return data
