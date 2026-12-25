"""Symmetric encryption for third-party credentials stored in the database."""

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings
from app.core.errors import ServiceUnavailableError


def _fernet() -> Fernet:
    settings = get_settings()
    key = settings.encryption_key
    if not key:
        if settings.is_production:
            raise ServiceUnavailableError("ENCRYPTION_KEY is not configured", code="encryption_unconfigured")
        # Development fallback: derive a key from the JWT secret so local setup works out of the box.
        key = base64.urlsafe_b64encode(hashlib.sha256(settings.jwt_secret.encode()).digest()).decode()
    return Fernet(key.encode())


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken as exc:
        raise ServiceUnavailableError(
            "Stored credential could not be decrypted (was ENCRYPTION_KEY changed?)",
            code="credential_decrypt_failed",
        ) from exc
