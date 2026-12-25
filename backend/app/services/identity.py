"""User registration, login and organization membership logic."""

import re
import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AuthError, ConflictError, ForbiddenError, NotFoundError
from app.core.security import hash_password, verify_password
from app.models import Organization, OrganizationMember, User
from app.schemas.identity import MembershipOut, OrganizationOut, SessionOut, UserOut

# Verifying against a dummy hash when the user does not exist keeps response time similar,
# so attackers cannot enumerate registered emails by timing.
_DUMMY_HASH = hash_password("dummy-password-for-timing-1A")


def slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "org"
    return f"{base}-{secrets.token_hex(3)}"


def create_organization(db: Session, name: str, owner: User) -> Organization:
    org = Organization(name=name.strip(), slug=slugify(name))
    db.add(org)
    db.flush()
    db.add(OrganizationMember(organization_id=org.id, user_id=owner.id, role="owner"))
    return org


def register(db: Session, *, email: str, full_name: str, password: str | None = None, org_name: str,
             password_hash: str | None = None, verified: bool = False) -> tuple[User, Organization]:
    email = email.lower().strip()
    if db.scalar(select(User).where(User.email == email)):
        raise ConflictError("An account with this email already exists", code="email_taken")
    if password_hash is None:
        assert password is not None  # noqa: S101 - programming error, not user input
        password_hash = hash_password(password)
    user = User(email=email, full_name=full_name.strip(), password_hash=password_hash,
                email_verified_at=datetime.now(UTC) if verified else None)
    db.add(user)
    db.flush()
    org = create_organization(db, org_name, user)
    db.commit()
    return user, org


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(User.email == email.lower().strip()))
    if user is None:
        verify_password(password, _DUMMY_HASH)
        raise AuthError("Invalid email or password", code="invalid_credentials")
    if not verify_password(password, user.password_hash) or not user.is_active:
        raise AuthError("Invalid email or password", code="invalid_credentials")
    user.last_login_at = datetime.now(UTC)
    db.commit()
    return user


def memberships(db: Session, user_id: uuid.UUID) -> list[OrganizationMember]:
    return list(db.scalars(
        select(OrganizationMember).where(OrganizationMember.user_id == user_id)
        .order_by(OrganizationMember.created_at)
    ))


def default_org_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    ms = memberships(db, user_id)
    return ms[0].organization_id if ms else None


def build_session(db: Session, user: User, org_id: uuid.UUID | None) -> SessionOut:
    ms = memberships(db, user.id)
    current = next((m for m in ms if m.organization_id == org_id), None)
    return SessionOut(
        user=UserOut.model_validate(user),
        organization=OrganizationOut.model_validate(current.organization) if current else None,
        role=current.role if current else None,
        memberships=[MembershipOut(organization=OrganizationOut.model_validate(m.organization), role=m.role)
                     for m in ms],
        is_owner=is_owner(user),
    )


def is_owner(user: User) -> bool:
    return user.email.lower() in get_settings().owner_emails


def require_membership(db: Session, user_id: uuid.UUID, org_id: uuid.UUID) -> OrganizationMember:
    m = db.scalar(select(OrganizationMember).where(
        OrganizationMember.user_id == user_id, OrganizationMember.organization_id == org_id))
    if m is None:
        raise ForbiddenError("You are not a member of this organization")
    return m


def get_member(db: Session, org_id: uuid.UUID, user_id: uuid.UUID) -> OrganizationMember:
    m = db.scalar(select(OrganizationMember).where(
        OrganizationMember.user_id == user_id, OrganizationMember.organization_id == org_id))
    if m is None:
        raise NotFoundError("Member not found")
    return m


def owner_count(db: Session, org_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(OrganizationMember).where(
        OrganizationMember.organization_id == org_id, OrganizationMember.role == "owner")) or 0
