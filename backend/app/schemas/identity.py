import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.common import ORMModel

Role = Literal["owner", "admin", "member", "viewer"]


def _password_strength(value: str) -> str:
    if len(value) < 10:
        raise ValueError("Password must be at least 10 characters")
    if value.lower() == value or value.upper() == value or not any(c.isdigit() for c in value):
        raise ValueError("Password must mix upper and lower case letters and include a digit")
    return value


class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=120)
    password: str = Field(max_length=128)
    organization_name: str = Field(min_length=2, max_length=120)
    # Cloudflare Turnstile token from the sign-up page (required only when Turnstile is configured).
    turnstile_token: str | None = Field(default=None, max_length=4096)

    _pw = field_validator("password")(_password_strength)


class VerificationPendingOut(BaseModel):
    status: Literal["verification_required"] = "verification_required"
    email: str
    message: str


class SignupVerifyRequest(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\s*\d{6}\s*$")


class SignupResendRequest(BaseModel):
    email: EmailStr


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class UserOut(ORMModel):
    id: uuid.UUID
    email: str
    full_name: str
    created_at: datetime
    last_login_at: datetime | None = None


class OrganizationOut(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    created_at: datetime


class MembershipOut(BaseModel):
    organization: OrganizationOut
    role: Role


class SessionOut(BaseModel):
    user: UserOut
    organization: OrganizationOut | None
    role: Role | None
    memberships: list[MembershipOut]
    # True only for the platform owner(s) in OWNER_EMAILS: shows the Insights link. The Insights API
    # checks this again on the server; hiding the link is not the protection.
    is_owner: bool = False


class UpdateProfileRequest(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(max_length=128)

    _pw = field_validator("new_password")(_password_strength)


class CreateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)


class UpdateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)


class SwitchOrganizationRequest(BaseModel):
    organization_id: uuid.UUID


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    full_name: str
    role: Role
    joined_at: datetime


class AddMemberRequest(BaseModel):
    email: EmailStr
    role: Role = "member"


class UpdateMemberRequest(BaseModel):
    role: Role


class CreateApiTokenRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    scopes: list[Literal["read", "write"]] = Field(default_factory=lambda: ["read"])
    expires_in_days: int | None = Field(default=90, ge=1, le=365)


class ApiTokenOut(ORMModel):
    id: uuid.UUID
    name: str
    token_prefix: str
    scopes: list[str]
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
    revoked_at: datetime | None


class ApiTokenCreated(ApiTokenOut):
    token: str = Field(description="Shown once. Store it securely.")


class AuditLogOut(ORMModel):
    id: uuid.UUID
    action: str
    target_type: str | None
    target_id: str | None
    details: dict
    user_id: uuid.UUID | None
    ip_address: str | None
    created_at: datetime


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(max_length=128)

    _pw = field_validator("password")(_password_strength)


class LoginCodeRequest(BaseModel):
    email: EmailStr


class LoginCodeVerify(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\s*\d{6}\s*$")


class AuthOptions(BaseModel):
    email_sign_in: bool  # password reset and sign-in codes are available
    signup_verification: bool = False  # sign-up asks for an emailed code
    turnstile_site_key: str | None = None  # public key for the sign-up bot check, when configured


class AcceptedOut(BaseModel):
    status: str = "accepted"
    message: str
