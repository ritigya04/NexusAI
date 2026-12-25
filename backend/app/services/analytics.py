"""Owner analytics: anonymous page views from the browser, plus product numbers from existing tables.

Privacy rules (also in docs/ANALYTICS.md):
- The raw IP address and user-agent string are never stored. A visitor is HMAC(IP + user-agent) with a key
  derived from JWT_SECRET: it counts unique visitors but cannot be turned back into an IP.
- Do Not Track / Global Privacy Control, known bots and the owner's own visits are not recorded.
- Paths are stored with ids replaced by ":id"; referrers are reduced to a site name such as "linkedin".
- Events older than ANALYTICS_RETENTION_DAYS are deleted.

Product numbers (sign-ups, documents, questions...) are counted from the tables the app already has, so they
are exact and include activity from before analytics existed.
"""

import hashlib
import hmac
import re
import time
import uuid
from collections import Counter, defaultdict
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import Request
from sqlalchemy import delete, distinct, func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import (
    AgentRun,
    AnalyticsEvent,
    AuditLog,
    Conversation,
    Document,
    EvalRun,
    Incident,
    LlmCall,
    Message,
    Organization,
    User,
)

OS_VALUES = ("ios", "ipados", "android", "windows", "macos", "linux", "chromeos", "other")
DEVICE_VALUES = ("phone", "tablet", "desktop")
BROWSER_VALUES = ("chrome", "safari", "edge", "firefox", "samsung", "opera", "other")
EVENT_NAMES = ("page_view", "client_error")

OS_LABELS = {"ios": "iPhone (iOS)", "ipados": "iPad (iPadOS)", "android": "Android", "windows": "Windows",
             "macos": "Mac (macOS)", "linux": "Linux", "chromeos": "ChromeOS", "other": "Other"}
BROWSER_LABELS = {"chrome": "Chrome", "safari": "Safari", "edge": "Edge", "firefox": "Firefox",
                  "samsung": "Samsung Internet", "opera": "Opera", "other": "Other"}
DEVICE_LABELS = {"phone": "Phone", "tablet": "Tablet", "desktop": "Desktop"}

_BOT_RE = re.compile(r"bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|curl|wget|python-|"
                     r"httpclient|go-http|node-fetch|axios|monitor|uptime", re.IGNORECASE)
_ID_RE = re.compile(r"/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|[0-9a-f]{16,})(?=/|$)",
                    re.IGNORECASE)
_HOST_RE = re.compile(r"^[a-z0-9.-]{1,253}$")

# Referrer host (or its ending) -> label shown on the Insights page.
_REFERRERS = (
    ("linkedin.com", "LinkedIn"), ("lnkd.in", "LinkedIn"), ("google.", "Google"), ("bing.com", "Bing"),
    ("duckduckgo.com", "DuckDuckGo"), ("yahoo.", "Yahoo"), ("github.com", "GitHub"), ("x.com", "X (Twitter)"),
    ("t.co", "X (Twitter)"), ("twitter.com", "X (Twitter)"), ("facebook.com", "Facebook"),
    ("instagram.com", "Instagram"), ("whatsapp.com", "WhatsApp"), ("wa.me", "WhatsApp"),
    ("youtube.com", "YouTube"), ("reddit.com", "Reddit"), ("chatgpt.com", "ChatGPT"), ("openai.com", "ChatGPT"),
    ("claude.ai", "Claude"), ("perplexity.ai", "Perplexity"), ("gemini.google.com", "Gemini"),
    ("t.me", "Telegram"), ("telegram.org", "Telegram"), ("medium.com", "Medium"), ("dev.to", "DEV"),
    ("news.ycombinator.com", "Hacker News"),
)


# --- Classification helpers (the browser sends its own classification; these are the fallback) ---------

def classify_user_agent(ua: str) -> tuple[str, str, str]:
    """(device, os, browser) from a user-agent string. iPads that report a Mac UA are found by the browser."""
    u = ua.lower()
    if "ipad" in u:
        os_, device = "ipados", "tablet"
    elif "iphone" in u or "ipod" in u:
        os_, device = "ios", "phone"
    elif "android" in u:
        os_, device = "android", ("phone" if "mobile" in u else "tablet")
    elif "cros" in u:
        os_, device = "chromeos", "desktop"
    elif "windows" in u:
        os_, device = "windows", "desktop"
    elif "mac os x" in u or "macintosh" in u:
        os_, device = "macos", "desktop"
    elif "linux" in u:
        os_, device = "linux", "desktop"
    else:
        os_, device = "other", "desktop"
    if "samsungbrowser" in u:
        browser = "samsung"
    elif "edg/" in u or "edga/" in u or "edgios/" in u:
        browser = "edge"
    elif "opr/" in u or "opera" in u:
        browser = "opera"
    elif "firefox/" in u or "fxios/" in u:
        browser = "firefox"
    elif "chrome/" in u or "crios/" in u:
        browser = "chrome"
    elif "safari/" in u:
        browser = "safari"
    else:
        browser = "other"
    return device, os_, browser


def is_bot(ua: str) -> bool:
    return not ua or bool(_BOT_RE.search(ua))


def referrer_label(host: str | None) -> str | None:
    """A site name for the referring host, or None for direct visits and invalid input."""
    if not host:
        return None
    h = host.strip().lower().removeprefix("www.").removeprefix("m.").removeprefix("l.")
    if not _HOST_RE.match(h) or "." not in h:
        return None
    for needle, label in _REFERRERS:
        if needle.endswith("."):
            if h.startswith(needle) or f".{needle}" in f".{h}":
                return label
        elif h == needle or h.endswith(f".{needle}"):
            return label
    return h[-40:]


def normalize_path(path: str | None) -> str | None:
    if not path or not path.startswith("/"):
        return None
    clean = path.split("?", 1)[0].split("#", 1)[0]
    clean = _ID_RE.sub("/:id", clean)
    return clean[:120]


def visitor_id(ip: str, ua: str) -> str:
    key = hashlib.sha256(("nexus-analytics:" + get_settings().jwt_secret).encode()).digest()
    return hmac.new(key, f"{ip}|{ua}".encode(), hashlib.sha256).hexdigest()[:32]


def _tz() -> ZoneInfo:
    try:
        return ZoneInfo(get_settings().analytics_timezone)
    except Exception:  # noqa: BLE001 - unknown zone name: fall back to UTC rather than failing requests
        return ZoneInfo("UTC")


def local_day(moment: datetime) -> date:
    moment = moment if moment.tzinfo else moment.replace(tzinfo=UTC)
    return moment.astimezone(_tz()).date()


def tracking_refused(request: Request) -> bool:
    return request.headers.get("dnt") == "1" or request.headers.get("sec-gpc") == "1"


# --- Ingest -------------------------------------------------------------------------------------------

def record_events(db: Session, request: Request, events: list[dict], *, ip: str, country: str | None,
                  user_id: uuid.UUID | None, org_id: uuid.UUID | None) -> int:
    ua = request.headers.get("user-agent", "")[:400]
    if is_bot(ua) or tracking_refused(request):
        return 0
    fallback = classify_user_agent(ua)
    visitor = visitor_id(ip, ua)
    now = datetime.now(UTC)
    day = local_day(now)
    stored = 0
    for e in events:
        path = normalize_path(e.get("path"))
        if path is None or path.startswith("/owner"):
            continue
        device = e.get("device") if e.get("device") in DEVICE_VALUES else fallback[0]
        os_ = e.get("os") if e.get("os") in OS_VALUES else fallback[1]
        browser = e.get("browser") if e.get("browser") in BROWSER_VALUES else fallback[2]
        props: dict = {}
        if e["name"] == "client_error" and isinstance(e.get("kind"), str):
            props["kind"] = re.sub(r"[^a-z0-9_]", "", e["kind"].lower())[:40]
        db.add(AnalyticsEvent(
            created_at=now, day=day, name=e["name"], path=path, visitor=visitor,
            session_id=re.sub(r"[^A-Za-z0-9]", "", e.get("session_id") or "")[:32] or None,
            user_id=user_id, org_id=org_id, device=device, os=os_, browser=browser, country=country,
            referrer=referrer_label(e.get("referrer")), props=props,
        ))
        stored += 1
    if stored:
        db.commit()
    return stored


_last_purge = 0.0


def purge_old_events(db: Session) -> None:
    """Delete events past the retention period, at most once an hour."""
    global _last_purge
    if time.monotonic() - _last_purge < 3600:
        return
    _last_purge = time.monotonic()
    cutoff = datetime.now(UTC) - timedelta(days=get_settings().analytics_retention_days)
    db.execute(delete(AnalyticsEvent).where(AnalyticsEvent.created_at < cutoff))
    db.commit()


# --- Insights -----------------------------------------------------------------------------------------

def _ranked(rows, labels: dict[str, str] | None = None, limit: int = 10) -> list[dict]:
    out = [{"label": (labels or {}).get(k, k) if k else "Unknown", "key": k or "unknown", "count": int(c)}
           for k, c in rows]
    out.sort(key=lambda r: -r["count"])
    return out[:limit]


def _created_days(db: Session, column, since: datetime, *where) -> list[date]:
    return [local_day(v) for v in db.scalars(select(column).where(column >= since, *where))]


def build_insights(db: Session, days: int) -> dict:
    tz = _tz()
    today = datetime.now(tz).date()
    start_day = today - timedelta(days=days - 1)
    since = datetime.combine(start_day, datetime.min.time(), tzinfo=tz).astimezone(UTC)
    in_range = (AnalyticsEvent.day >= start_day, AnalyticsEvent.name == "page_view")

    # Visitors
    unique = db.scalar(select(func.count(distinct(AnalyticsEvent.visitor))).where(*in_range)) or 0
    visits = db.scalar(select(func.count(distinct(AnalyticsEvent.session_id))).where(*in_range)) or 0
    page_views = db.scalar(select(func.count()).select_from(AnalyticsEvent).where(*in_range)) or 0
    first_seen = (select(AnalyticsEvent.visitor, func.min(AnalyticsEvent.day).label("first"))
                  .where(AnalyticsEvent.name == "page_view").group_by(AnalyticsEvent.visitor).subquery())
    active_visitors = select(AnalyticsEvent.visitor).where(*in_range).distinct()
    new_visitors = db.scalar(select(func.count()).select_from(first_seen).where(
        first_seen.c.first >= start_day, first_seen.c.visitor.in_(active_visitors))) or 0
    day_counts = (select(AnalyticsEvent.visitor, func.count(distinct(AnalyticsEvent.day)).label("n"))
                  .where(AnalyticsEvent.name == "page_view").group_by(AnalyticsEvent.visitor).subquery())
    returning = db.scalar(select(func.count()).select_from(day_counts).where(
        day_counts.c.n >= 2, day_counts.c.visitor.in_(active_visitors))) or 0
    active_users = db.scalar(select(func.count(distinct(AnalyticsEvent.user_id))).where(
        *in_range, AnalyticsEvent.user_id.is_not(None))) or 0

    # Daily series
    series: dict[date, dict] = {start_day + timedelta(days=i): {"visitors": 0, "visits": 0, "page_views": 0,
                                                                "signups": 0, "questions": 0}
                                for i in range(days)}
    for d, v, s, pv in db.execute(select(AnalyticsEvent.day, func.count(distinct(AnalyticsEvent.visitor)),
                                         func.count(distinct(AnalyticsEvent.session_id)), func.count())
                                  .where(*in_range).group_by(AnalyticsEvent.day)):
        if d in series:
            series[d].update(visitors=int(v), visits=int(s), page_views=int(pv))
    signup_days = _created_days(db, User.created_at, since)
    question_days = _created_days(db, Message.created_at, since, Message.role == "user")
    for d in signup_days:
        if d in series:
            series[d]["signups"] += 1
    for d in question_days:
        if d in series:
            series[d]["questions"] += 1

    def group(column, labels=None, limit=10):
        rows = db.execute(select(column, func.count(distinct(AnalyticsEvent.visitor))).where(*in_range)
                          .group_by(column)).all()
        return _ranked(rows, labels, limit)

    # The browser sends the referrer only with a visit's first page, so a visit counts under its referrer and
    # every visit without one is "Direct or unknown".
    referrer_rows = [(r, int(c)) for r, c in db.execute(
        select(AnalyticsEvent.referrer, func.count(distinct(AnalyticsEvent.session_id)))
        .where(*in_range, AnalyticsEvent.referrer.is_not(None)).group_by(AnalyticsEvent.referrer))]
    direct = max(0, int(visits) - sum(c for _, c in referrer_rows))
    referrers = _ranked(referrer_rows + ([("Direct or unknown", direct)] if direct else []), limit=12)
    pages = _ranked(db.execute(select(AnalyticsEvent.path, func.count()).where(*in_range)
                               .group_by(AnalyticsEvent.path)).all(), limit=12)
    client_errors = db.execute(
        select(AnalyticsEvent.props, AnalyticsEvent.path)
        .where(AnalyticsEvent.day >= start_day, AnalyticsEvent.name == "client_error")).all()
    error_kinds = Counter((p or {}).get("kind") or "unknown" for p, _ in client_errors)

    # Product numbers from the app's own tables
    new_users = list(db.scalars(select(User.id).where(User.created_at >= since)))
    uploaded = set(db.scalars(select(Document.uploaded_by).where(Document.uploaded_by.in_(new_users)).distinct()))
    asked = set(db.scalars(
        select(Conversation.user_id).join(Message, Message.conversation_id == Conversation.id)
        .where(Conversation.user_id.in_(new_users), Message.role == "user").distinct()))
    logins = Counter()
    for details in db.scalars(select(AuditLog.details).where(AuditLog.action == "user.login",
                                                             AuditLog.created_at >= since)):
        logins[(details or {}).get("method", "password")] += 1
    resets = db.scalar(select(func.count()).select_from(AuditLog).where(
        AuditLog.action == "user.password_reset", AuditLog.created_at >= since)) or 0

    llm_total = db.scalar(select(func.count()).select_from(LlmCall).where(LlmCall.created_at >= since)) or 0
    llm_failed = db.scalar(select(func.count()).select_from(LlmCall).where(
        LlmCall.created_at >= since, LlmCall.status != "success")) or 0
    llm_rate_limited = db.scalar(select(func.count()).select_from(LlmCall).where(
        LlmCall.created_at >= since, LlmCall.status != "success", LlmCall.error.contains("429"))) or 0
    latencies = sorted(db.scalars(select(Message.latency_ms).where(
        Message.created_at >= since, Message.role == "assistant", Message.latency_ms.is_not(None))))
    p50 = latencies[len(latencies) // 2] if latencies else None
    p95 = latencies[min(len(latencies) - 1, int(len(latencies) * 0.95))] if latencies else None

    count_since = lambda model, *w: db.scalar(  # noqa: E731
        select(func.count()).select_from(model).where(model.created_at >= since, *w)) or 0

    by_org: dict[str, int] = defaultdict(int)
    for org_id in db.scalars(select(Message.organization_id).where(Message.created_at >= since,
                                                                    Message.role == "user")):
        by_org[str(org_id)] += 1
    org_names = {str(o.id): o.name for o in db.scalars(select(Organization).where(
        Organization.id.in_([uuid.UUID(k) for k in by_org])))} if by_org else {}
    top_workspaces = sorted(({"label": org_names.get(k, "Deleted workspace"), "key": k, "count": v}
                             for k, v in by_org.items()), key=lambda r: -r["count"])[:8]

    return {
        "range": {"days": days, "from": start_day.isoformat(), "to": today.isoformat(),
                  "timezone": get_settings().analytics_timezone},
        "visitors": {
            "unique": int(unique), "new": int(new_visitors), "returning": int(returning), "visits": int(visits),
            "page_views": int(page_views), "active_users": int(active_users),
            "visits_per_visitor": round(visits / unique, 2) if unique else 0,
        },
        "daily": [{"day": d.isoformat(), **v} for d, v in sorted(series.items())],
        "devices": group(AnalyticsEvent.device, DEVICE_LABELS),
        "os": group(AnalyticsEvent.os, OS_LABELS),
        "browsers": group(AnalyticsEvent.browser, BROWSER_LABELS),
        "countries": group(AnalyticsEvent.country, limit=12),
        "referrers": referrers,
        "pages": pages,
        "product": {
            "signups": len(new_users),
            "workspaces": count_since(Organization),
            "documents": count_since(Document),
            "questions": len(question_days),
            "investigations": count_since(AgentRun),
            "incidents": count_since(Incident),
            "evaluations": count_since(EvalRun),
            "logins_password": logins.get("password", 0),
            "logins_code": logins.get("code", 0),
            "password_resets": int(resets),
        },
        "funnel": [
            {"label": "Visited the site", "count": int(unique)},
            {"label": "Signed up", "count": len(new_users)},
            {"label": "Uploaded a document", "count": len(uploaded)},
            {"label": "Asked a question", "count": len(asked)},
        ],
        "top_workspaces": top_workspaces,
        "health": {
            "llm_calls": int(llm_total), "llm_failed": int(llm_failed), "llm_rate_limited": int(llm_rate_limited),
            "answer_p50_ms": p50, "answer_p95_ms": p95, "client_errors": len(client_errors),
            "client_error_kinds": [{"label": k, "key": k, "count": c} for k, c in error_kinds.most_common(8)],
        },
        "totals": {
            "users": db.scalar(select(func.count()).select_from(User)) or 0,
            "workspaces": db.scalar(select(func.count()).select_from(Organization)) or 0,
            "documents": db.scalar(select(func.count()).select_from(Document)) or 0,
        },
    }
