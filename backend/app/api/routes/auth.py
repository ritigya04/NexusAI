"""Registration, login (password or emailed code), password reset, logout and current session.

The session is a signed JWT stored in an httpOnly, SameSite=Lax cookie. JavaScript can never read it,
which protects it from XSS token theft; SameSite=Lax blocks cross-site form POSTs (CSRF).
"""

from fastapi import APIRouter, BackgroundTasks, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import select

from app.api.deps import DB, client_ip, get_current_user
from app.core.config import get_settings
from app.core.errors import AppError, AuthError, ServiceUnavailableError
from app.core.rate_limit import rate_limiter
from app.core.security import create_session_token, verify_password
from app.models import User
from app.schemas.identity import (
    AcceptedOut,
    AuthOptions,
    ForgotPasswordRequest,
    LoginCodeRequest,
    LoginCodeVerify,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionOut,
    SignupResendRequest,
    SignupVerifyRequest,
    VerificationPendingOut,
)
from app.services import audit, auth_codes, email, identity, signup_guard

router = APIRouter(prefix="/auth", tags=["auth"])


def set_session_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name, token, max_age=s.session_ttl_minutes * 60, httponly=True,
        secure=s.cookie_secure, samesite="lax", path="/",
    )


@router.post("/register", response_model=SessionOut | VerificationPendingOut, status_code=status.HTTP_201_CREATED,
             responses={202: {"model": VerificationPendingOut}})
def register(body: RegisterRequest, request: Request, response: Response, background: BackgroundTasks,
             db: DB) -> SessionOut | JSONResponse:
    """Sign up. With email verification on, nothing is created yet: a code is emailed (202) and the account is
    created by POST /auth/register/verify. Without an email provider the account is created at once (201)."""
    s = get_settings()
    ip = client_ip(request)
    rate_limiter.check_all((f"register:{ip}", s.rate_limit_login_per_min, 60),
                           (f"register-hour:{ip}", s.rate_limit_register_per_hour, 3600))
    signup_guard.check_email_allowed(body.email)
    signup_guard.verify_turnstile(body.turnstile_token, ip)

    if s.signup_verification_required:
        address = body.email.lower().strip()
        rate_limiter.check(f"signup-email:{address}", s.rate_limit_email_per_hour, 3600)
        code = auth_codes.start_signup(db, email=address, full_name=body.full_name, password=body.password,
                                       org_name=body.organization_name)
        background.add_task(email.send_email, email.signup_code_message(address, body.full_name, code,
                                                                         s.login_code_ttl_minutes))
        out = VerificationPendingOut(email=address, message=f"We sent a 6-digit code to {address}.")
        return JSONResponse(out.model_dump(), status_code=status.HTTP_202_ACCEPTED, background=background)

    user, org = identity.register(db, email=body.email, full_name=body.full_name, password=body.password,
                                  org_name=body.organization_name)
    audit.record(db, "user.register", org_id=org.id, user_id=user.id, target_type="user", target_id=user.id, ip=ip)
    set_session_cookie(response, create_session_token(user.id, org.id))
    return identity.build_session(db, user, org.id)


@router.post("/register/verify", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def verify_signup(body: SignupVerifyRequest, request: Request, response: Response, db: DB) -> SessionOut:
    ip = client_ip(request)
    address = body.email.lower().strip()
    rate_limiter.check_all((f"login:{ip}", get_settings().rate_limit_login_per_min, 60),
                           (f"login-email:{address}", get_settings().rate_limit_login_per_min, 60))
    user, org = auth_codes.complete_signup(db, address, body.code)
    audit.record(db, "user.register", org_id=org.id, user_id=user.id, target_type="user", target_id=user.id, ip=ip,
                 details={"verified": True})
    set_session_cookie(response, create_session_token(user.id, org.id))
    return identity.build_session(db, user, org.id)


@router.post("/register/resend", response_model=AcceptedOut, status_code=status.HTTP_202_ACCEPTED)
def resend_signup_code(body: SignupResendRequest, request: Request, background: BackgroundTasks,
                       db: DB) -> AcceptedOut:
    _require_email()
    address = body.email.lower().strip()
    _email_rules(request, "signup", address)
    result = auth_codes.resend_signup_code(db, address)
    if result is not None:
        row, code = result
        background.add_task(email.send_email, email.signup_code_message(
            address, row.full_name, code, get_settings().login_code_ttl_minutes))
    return AcceptedOut(message="If a sign-up is waiting for that email, we've sent a new code.")


@router.post("/login", response_model=SessionOut)
def login(body: LoginRequest, request: Request, response: Response, db: DB) -> SessionOut:
    ip = client_ip(request)
    rate_limiter.check(f"login:{ip}", get_settings().rate_limit_login_per_min)
    rate_limiter.check(f"login-email:{body.email.lower()}", get_settings().rate_limit_login_per_min)
    try:
        user = identity.authenticate(db, body.email, body.password)
    except AuthError:
        # Someone who started signing up but never entered the code: with the right password, tell them to
        # finish instead of "invalid password". The password check keeps this from revealing pending sign-ups.
        pending = auth_codes.pending_signup(db, body.email)
        if pending is not None and verify_password(body.password, pending.password_hash):
            raise AppError("Finish signing up first: enter the 6-digit code we emailed you, or send a new one.",
                           code="email_not_verified", status_code=403) from None
        raise
    org_id = identity.default_org_id(db, user.id)
    audit.record(db, "user.login", org_id=org_id, user_id=user.id, ip=ip, details={"method": "password"})
    set_session_cookie(response, create_session_token(user.id, org_id))
    return identity.build_session(db, user, org_id)


# --- Email sign-in and password reset -------------------------------------------------------------------
#
# Every request endpoint answers 202 with the same message whether or not the address has an account, and
# the email is sent in a background task, so neither the response nor its timing reveals who is registered.

SENT_RESET = "If an account exists for that email, we've sent a link to reset the password."
SENT_CODE = "If an account exists for that email, we've sent a 6-digit sign-in code."


def _require_email() -> None:
    if not get_settings().email_enabled:
        raise ServiceUnavailableError(
            "Email sign-in isn't set up on this server yet. Sign in with your password, or ask the "
            "administrator to configure an email provider.", code="email_not_configured")


def _email_rules(request: Request, kind: str, address: str) -> None:
    s = get_settings()
    rate_limiter.check_all(
        (f"{kind}:{client_ip(request)}", s.rate_limit_login_per_min, 60),
        (f"{kind}-email:{address}", s.rate_limit_email_per_hour, 3600),
    )


def _active_user(db: DB, address: str) -> User | None:
    user = db.scalar(select(User).where(User.email == address))
    return user if user is not None and user.is_active else None


@router.get("/options", response_model=AuthOptions)
def options() -> AuthOptions:
    """Which sign-in options this server offers (the login page hides the email ones when unavailable)."""
    s = get_settings()
    return AuthOptions(email_sign_in=s.email_enabled, signup_verification=s.signup_verification_required,
                       turnstile_site_key=s.turnstile_site_key if s.turnstile_enabled else None)


@router.post("/password/forgot", response_model=AcceptedOut, status_code=status.HTTP_202_ACCEPTED)
def forgot_password(body: ForgotPasswordRequest, request: Request, background: BackgroundTasks,
                    db: DB) -> AcceptedOut:
    _require_email()
    address = body.email.lower().strip()
    _email_rules(request, "forgot", address)
    user = _active_user(db, address)
    if user is not None:
        s = get_settings()
        token = auth_codes.issue_password_reset(db, user)
        # The token goes in the URL fragment (#), which browsers never send to servers or in Referer headers.
        link = f"{s.frontend_origin.rstrip('/')}/reset-password#token={token}"
        background.add_task(email.send_email, email.password_reset_message(
            user.email, user.full_name, link, s.password_reset_ttl_minutes))
        audit.record(db, "user.password_reset_requested", org_id=None, user_id=user.id, ip=client_ip(request))
    return AcceptedOut(message=SENT_RESET)


@router.post("/password/reset", response_model=AcceptedOut)
def reset_password(body: ResetPasswordRequest, request: Request, background: BackgroundTasks, db: DB) -> AcceptedOut:
    rate_limiter.check(f"reset:{client_ip(request)}", get_settings().rate_limit_login_per_min)
    user = auth_codes.reset_password(db, body.token, body.password)
    audit.record(db, "user.password_reset", org_id=None, user_id=user.id, ip=client_ip(request))
    background.add_task(email.send_email, email.password_changed_message(user.email, user.full_name))
    return AcceptedOut(status="ok", message="Your password was changed. Sign in with the new password.")


@router.post("/code/request", response_model=AcceptedOut, status_code=status.HTTP_202_ACCEPTED)
def request_login_code(body: LoginCodeRequest, request: Request, background: BackgroundTasks,
                       db: DB) -> AcceptedOut:
    _require_email()
    address = body.email.lower().strip()
    _email_rules(request, "code", address)
    user = _active_user(db, address)
    if user is not None:
        s = get_settings()
        code = auth_codes.issue_login_code(db, user)
        background.add_task(email.send_email, email.login_code_message(
            user.email, user.full_name, code, s.login_code_ttl_minutes))
    return AcceptedOut(message=SENT_CODE)


@router.post("/code/verify", response_model=SessionOut)
def verify_login_code(body: LoginCodeVerify, request: Request, response: Response, db: DB) -> SessionOut:
    ip = client_ip(request)
    address = body.email.lower().strip()
    rate_limiter.check_all((f"login:{ip}", get_settings().rate_limit_login_per_min, 60),
                           (f"login-email:{address}", get_settings().rate_limit_login_per_min, 60))
    user = _active_user(db, address)
    if user is None:
        raise auth_codes.invalid_code_error()
    auth_codes.verify_login_code(db, user, body.code)
    org_id = identity.default_org_id(db, user.id)
    audit.record(db, "user.login", org_id=org_id, user_id=user.id, ip=ip, details={"method": "code"})
    set_session_cookie(response, create_session_token(user.id, org_id))
    return identity.build_session(db, user, org_id)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: DB) -> Response:
    try:
        user, org_id = get_current_user(request, db)
        audit.record(db, "user.logout", org_id=org_id, user_id=user.id, ip=client_ip(request))
    except Exception:  # noqa: BLE001,S110 - logging out an invalid session is still a successful logout
        pass
    response.delete_cookie(get_settings().session_cookie_name, path="/")
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/session", response_model=SessionOut)
def session(request: Request, db: DB) -> SessionOut:
    user, org_id = get_current_user(request, db)
    return identity.build_session(db, user, org_id)
