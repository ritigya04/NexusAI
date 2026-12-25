"""One-time password-reset tokens and email sign-in codes.

Rules both share: only a hash is stored, each value works once, it expires, and issuing a new one cancels
the previous unused ones of the same kind (so only the latest email works).
"""

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import hash_password
from app.models import AuthCode, User

PASSWORD_RESET = "password_reset"  # noqa: S105 - a purpose label, not a secret
LOGIN_CODE = "login_code"

INVALID_RESET = "This reset link is invalid or has expired. Request a new one."
INVALID_CODE = "That code is incorrect or has expired. Check the latest email or request a new code."


def invalid_code_error() -> AppError:
    return AppError(INVALID_CODE, code="invalid_code", status_code=400)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)  # SQLite returns naive datetimes


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _hash_code(row_id: uuid.UUID, code: str) -> str:
    # Keyed by JWT_SECRET and bound to the row's random id, so equal codes never produce equal hashes and a
    # leaked table cannot be checked against all one million codes without the key.
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"{row_id}:{code}".encode(), hashlib.sha256).hexdigest()


def _cancel_unused(db: Session, user_id: uuid.UUID, purpose: str) -> None:
    db.execute(update(AuthCode).where(AuthCode.user_id == user_id, AuthCode.purpose == purpose,
                                      AuthCode.used_at.is_(None)).values(used_at=_now()))


def issue_password_reset(db: Session, user: User) -> str:
    _cancel_unused(db, user.id, PASSWORD_RESET)
    token = secrets.token_urlsafe(32)
    db.add(AuthCode(user_id=user.id, purpose=PASSWORD_RESET, code_hash=_hash_token(token),
                    expires_at=_now() + timedelta(minutes=get_settings().password_reset_ttl_minutes)))
    db.commit()
    return token


def reset_password(db: Session, token: str, new_password: str) -> User:
    """Set a new password with a reset token, then sign the account out everywhere."""
    row = db.scalar(select(AuthCode).where(AuthCode.code_hash == _hash_token(token),
                                           AuthCode.purpose == PASSWORD_RESET))
    if row is None or row.used_at is not None or _aware(row.expires_at) < _now():
        raise AppError(INVALID_RESET, code="invalid_token", status_code=400)
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise AppError(INVALID_RESET, code="invalid_token", status_code=400)
    now = _now()
    row.used_at = now
    user.password_hash = hash_password(new_password)
    user.sessions_valid_after = now
    _cancel_unused(db, user.id, PASSWORD_RESET)
    _cancel_unused(db, user.id, LOGIN_CODE)
    db.commit()
    return user


def issue_login_code(db: Session, user: User) -> str:
    _cancel_unused(db, user.id, LOGIN_CODE)
    code = f"{secrets.randbelow(1_000_000):06d}"
    row_id = uuid.uuid4()
    db.add(AuthCode(id=row_id, user_id=user.id, purpose=LOGIN_CODE, code_hash=_hash_code(row_id, code),
                    expires_at=_now() + timedelta(minutes=get_settings().login_code_ttl_minutes)))
    db.commit()
    return code


def verify_login_code(db: Session, user: User, code: str) -> None:
    """Accept the latest unused code for this user, or raise. Too many wrong tries cancel the code."""
    row = db.scalar(select(AuthCode).where(AuthCode.user_id == user.id, AuthCode.purpose == LOGIN_CODE,
                                           AuthCode.used_at.is_(None))
                    .order_by(AuthCode.created_at.desc()).limit(1))
    if row is None or _aware(row.expires_at) < _now():
        raise invalid_code_error()
    if not hmac.compare_digest(row.code_hash, _hash_code(row.id, code.strip())):
        row.attempts += 1
        if row.attempts >= get_settings().login_code_max_attempts:
            row.used_at = _now()
            db.commit()
            raise AppError("Too many wrong codes. Request a new code.", code="invalid_code", status_code=400)
        db.commit()
        raise invalid_code_error()
    row.used_at = _now()
    user.last_login_at = _now()
    db.commit()
