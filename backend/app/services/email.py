"""Transactional email: password-reset links and sign-in codes.

Providers are called over HTTPS, not SMTP, because free hosts such as Render block outbound SMTP ports.
Failures are logged (status code only, never the message body, which contains the link or code) and never
raised to the caller: the API answers the same way whether or not an email was sent, so responses do not
reveal which addresses have accounts.
"""

import html
import logging
from collections import deque
from dataclasses import dataclass

import httpx

from app.core.config import get_settings

logger = logging.getLogger("nexusai.email")

# Development/test only: the last messages "sent" by the console provider, so tests can read the link.
outbox: deque["EmailMessage"] = deque(maxlen=50)


@dataclass(frozen=True)
class EmailMessage:
    to: str
    subject: str
    text: str
    html: str


_BODY = "margin:0;background:#f8fafc;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a"
_CARD = "max-width:480px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:32px"
_TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0"'


def _layout(heading: str, body_html: str) -> str:
    return (
        f'<!doctype html><html><body style="{_BODY}">'
        f'<table {_TABLE} style="padding:32px 12px"><tr><td align="center">'
        f'<table {_TABLE} style="{_CARD}">'
        '<tr><td style="font-size:18px;font-weight:600;padding-bottom:20px">NexusAI</td></tr>'
        f'<tr><td style="font-size:20px;font-weight:600;padding-bottom:12px">{html.escape(heading)}</td></tr>'
        f'<tr><td style="font-size:14px;line-height:1.6;color:#334155">{body_html}</td></tr>'
        "</table></td></tr></table></body></html>"
    )


def password_reset_message(to: str, name: str, link: str, ttl_minutes: int) -> EmailMessage:
    safe_link = html.escape(link, quote=True)
    body = (
        f"<p>Hi {html.escape(name)},</p><p>Someone asked to reset the password for your NexusAI account. "
        f"Use this button within {ttl_minutes} minutes. The link works once.</p>"
        f'<p style="padding:8px 0 16px"><a href="{safe_link}" style="background:#0284c7;color:#ffffff;'
        f'text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:600;display:inline-block">'
        f"Choose a new password</a></p>"
        f"<p>If you didn't ask for this, ignore this email. Your password stays the same.</p>"
    )
    text = (f"Hi {name},\n\nSomeone asked to reset the password for your NexusAI account. Open this link within "
            f"{ttl_minutes} minutes (it works once):\n\n{link}\n\nIf you didn't ask for this, ignore this email.")
    return EmailMessage(to, "Reset your NexusAI password", text, _layout("Reset your password", body))


def login_code_message(to: str, name: str, code: str, ttl_minutes: int) -> EmailMessage:
    body = (
        f"<p>Hi {html.escape(name)},</p><p>Your NexusAI sign-in code is:</p>"
        f'<p style="font-size:30px;font-weight:700;letter-spacing:8px;padding:4px 0 12px;color:#0f172a">{code}</p>'
        f"<p>It expires in {ttl_minutes} minutes. Never share it: NexusAI will never ask you for it.</p>"
        f"<p>If you didn't try to sign in, ignore this email.</p>"
    )
    text = (f"Hi {name},\n\nYour NexusAI sign-in code is {code}\n\nIt expires in {ttl_minutes} minutes. "
            "If you didn't try to sign in, ignore this email.")
    return EmailMessage(to, f"{code} is your NexusAI sign-in code", text, _layout("Your sign-in code", body))


def signup_code_message(to: str, name: str, code: str, ttl_minutes: int) -> EmailMessage:
    body = (
        f"<p>Hi {html.escape(name)},</p><p>Enter this code to finish creating your NexusAI account:</p>"
        f'<p style="font-size:30px;font-weight:700;letter-spacing:8px;padding:4px 0 12px;color:#0f172a">{code}</p>'
        f"<p>It expires in {ttl_minutes} minutes.</p>"
        f"<p>If you didn't sign up for NexusAI, ignore this email: no account is created without this code.</p>"
    )
    text = (f"Hi {name},\n\nYour NexusAI sign-up code is {code}\n\nIt expires in {ttl_minutes} minutes. If you "
            "didn't sign up, ignore this email: no account is created without this code.")
    return EmailMessage(to, f"{code} is your NexusAI sign-up code", text, _layout("Confirm your email", body))


def password_changed_message(to: str, name: str) -> EmailMessage:
    body = (f"<p>Hi {html.escape(name)},</p><p>The password for your NexusAI account was just changed, and every "
            "device was signed out.</p><p>If this wasn't you, reset your password right away and check who has "
            "access to your email.</p>")
    text = (f"Hi {name},\n\nThe password for your NexusAI account was just changed and every device was signed "
            "out. If this wasn't you, reset your password right away.")
    return EmailMessage(to, "Your NexusAI password was changed", text, _layout("Password changed", body))


def _send_brevo(msg: EmailMessage) -> httpx.Response:
    s = get_settings()
    return httpx.post(
        "https://api.brevo.com/v3/smtp/email",
        headers={"api-key": s.brevo_api_key or "", "accept": "application/json"},
        json={"sender": {"name": s.email_from_name, "email": s.email_from_address},
              "to": [{"email": msg.to}], "subject": msg.subject, "htmlContent": msg.html, "textContent": msg.text},
        timeout=15,
    )


def _send_resend(msg: EmailMessage) -> httpx.Response:
    s = get_settings()
    return httpx.post(
        "https://api.resend.com/emails",
        headers={"Authorization": f"Bearer {s.resend_api_key or ''}"},
        json={"from": f"{s.email_from_name} <{s.email_from_address}>", "to": [msg.to], "subject": msg.subject,
              "html": msg.html, "text": msg.text},
        timeout=15,
    )


def send_email(msg: EmailMessage) -> bool:
    """Send one email. Returns True on success; never raises."""
    s = get_settings()
    if not s.email_enabled:
        logger.warning("email not sent: no email provider is configured", extra={"fields": {"subject": msg.subject}})
        return False
    if s.email_provider == "console":
        outbox.append(msg)
        # Development only (email_enabled is False for console in production).
        logger.info("email (console provider, not sent)\nTo: %s\nSubject: %s\n\n%s", msg.to, msg.subject, msg.text)
        return True
    try:
        resp = _send_brevo(msg) if s.email_provider == "brevo" else _send_resend(msg)
    except httpx.HTTPError as exc:
        logger.warning("email provider unreachable", extra={"fields": {"provider": s.email_provider,
                                                                       "error": type(exc).__name__}})
        return False
    if resp.status_code >= 300:
        # The provider's error text explains what to fix (unverified sender, bad key) and contains no secrets.
        logger.warning("email provider rejected the message", extra={"fields": {
            "provider": s.email_provider, "status": resp.status_code, "detail": resp.text[:300]}})
        return False
    return True
