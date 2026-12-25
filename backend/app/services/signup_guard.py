"""Checks that run before a sign-up is accepted: temporary-email domains and the Cloudflare Turnstile bot check."""

import logging
from functools import lru_cache
from pathlib import Path

import httpx

from app.core.config import get_settings
from app.core.errors import AppError, ServiceUnavailableError

logger = logging.getLogger("nexusai.signup")

DISPOSABLE_FILE = Path(__file__).resolve().parent.parent / "data" / "disposable_domains.txt"
SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


@lru_cache
def disposable_domains() -> frozenset[str]:
    lines = DISPOSABLE_FILE.read_text(encoding="utf-8").splitlines()
    return frozenset(line.strip().lower() for line in lines if line.strip() and not line.startswith("#"))


def is_disposable(email: str) -> bool:
    """True if the address's domain, or any parent domain, is a known temporary-email domain."""
    domain = email.rsplit("@", 1)[-1].strip().lower().rstrip(".")
    blocked = disposable_domains()
    parts = domain.split(".")
    return any(".".join(parts[i:]) in blocked for i in range(len(parts) - 1))


def check_email_allowed(email: str) -> None:
    if get_settings().block_disposable_emails and is_disposable(email):
        raise AppError("Temporary email addresses can't be used. Sign up with an email address you keep.",
                       code="disposable_email", status_code=400)


# A transport can be injected by tests (Turnstile is a network call to Cloudflare).
_transport: httpx.BaseTransport | None = None


def set_transport(transport: httpx.BaseTransport | None) -> None:
    global _transport
    _transport = transport


def verify_turnstile(token: str | None, ip: str | None) -> None:
    """Validate a Turnstile token with Cloudflare's Siteverify API. A no-op when Turnstile is not configured.

    Tokens are single-use and expire after 5 minutes; the browser gets a fresh one after each attempt.
    If Cloudflare cannot be reached the sign-up is refused (fail closed), because skipping the check would
    let bots through exactly when someone is attacking.
    """
    s = get_settings()
    if not s.turnstile_enabled:
        return
    if not token:
        raise AppError("Complete the security check, then try again.", code="turnstile_required", status_code=400)
    data = {"secret": s.turnstile_secret_key, "response": token[:2048]}
    if ip:
        data["remoteip"] = ip
    try:
        with httpx.Client(timeout=10, transport=_transport) as client:
            result = client.post(SITEVERIFY_URL, data=data).json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("turnstile siteverify unreachable", extra={"fields": {"error": type(exc).__name__}})
        raise ServiceUnavailableError("The security check couldn't be completed. Try again in a moment.",
                                      code="turnstile_unavailable") from exc
    if not result.get("success"):
        logger.info("turnstile rejected", extra={"fields": {"codes": result.get("error-codes")}})
        raise AppError("The security check failed. Refresh the page and try again.", code="turnstile_failed",
                       status_code=400)
