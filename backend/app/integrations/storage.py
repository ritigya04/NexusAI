"""Storage for original uploaded files.

Local disk for development; any S3-compatible service (Cloudflare R2, AWS S3, MinIO) in production; or the
database itself (STORAGE_BACKEND=database) for free hosting with no object storage. Container filesystems on
free hosting tiers are ephemeral, so production must not use local disk.
"""

from functools import lru_cache
from pathlib import Path
from typing import Protocol

from app.core.config import get_settings
from app.core.errors import ServiceUnavailableError


class Storage(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> None: ...

    def get(self, key: str) -> bytes: ...

    def delete(self, key: str) -> None: ...


class LocalStorage:
    def __init__(self, root: str) -> None:
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root):  # path traversal guard
            raise ValueError("Invalid storage key")
        return path

    def put(self, key: str, data: bytes, content_type: str) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


class S3Storage:
    def __init__(self) -> None:
        import boto3

        s = get_settings()
        if not (s.s3_bucket and s.s3_access_key_id and s.s3_secret_access_key):
            raise ServiceUnavailableError("S3 storage is selected but not configured", code="storage_unconfigured")
        self.bucket = s.s3_bucket
        self.client = boto3.client(
            "s3", endpoint_url=s.s3_endpoint_url, aws_access_key_id=s.s3_access_key_id,
            aws_secret_access_key=s.s3_secret_access_key, region_name=s.s3_region,
        )

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def get(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)


class DatabaseStorage:
    """Files as rows in the stored_files table (PostgreSQL bytea). Each call uses its own short session."""

    def put(self, key: str, data: bytes, content_type: str) -> None:
        from app.db.session import session_factory
        from app.models import StoredFile

        with session_factory()() as db:
            db.merge(StoredFile(key=key, content_type=content_type, size=len(data), data=data))
            db.commit()

    def get(self, key: str) -> bytes:
        from app.db.session import session_factory
        from app.models import StoredFile

        with session_factory()() as db:
            row = db.get(StoredFile, key)
            if row is None:
                raise FileNotFoundError(key)
            return bytes(row.data)

    def delete(self, key: str) -> None:
        from app.db.session import session_factory
        from app.models import StoredFile

        with session_factory()() as db:
            row = db.get(StoredFile, key)
            if row is not None:
                db.delete(row)
                db.commit()


_override: Storage | None = None


def set_storage(storage: Storage | None) -> None:
    global _override
    _override = storage


@lru_cache
def _build() -> Storage:
    s = get_settings()
    if s.storage_backend == "s3":
        return S3Storage()
    if s.storage_backend == "database":
        return DatabaseStorage()
    return LocalStorage(s.local_storage_dir)


def get_storage() -> Storage:
    return _override or _build()
