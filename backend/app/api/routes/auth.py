"""Registration, login, logout and current session.

The session is a signed JWT stored in an httpOnly, SameSite=Lax cookie. JavaScript can never read it,
which protects it from XSS token theft; SameSite=Lax blocks cross-site form POSTs (CSRF).
"""

from fastapi import APIRouter, Request, Response, status

from app.api.deps import DB, client_ip, get_current_user
from app.core.config import get_settings
from app.core.rate_limit import rate_limiter
from app.core.security import create_session_token
from app.schemas.identity import LoginRequest, RegisterRequest, SessionOut
from app.services import audit, identity

router = APIRouter(prefix="/auth", tags=["auth"])


def set_session_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name, token, max_age=s.session_ttl_minutes * 60, httponly=True,
        secure=s.cookie_secure, samesite="lax", path="/",
    )


@router.post("/register", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, request: Request, response: Response, db: DB) -> SessionOut:
    rate_limiter.check(f"register:{client_ip(request)}", get_settings().rate_limit_login_per_min)
    user, org = identity.register(db, email=body.email, full_name=body.full_name, password=body.password,
                                  org_name=body.organization_name)
    audit.record(db, "user.register", org_id=org.id, user_id=user.id, target_type="user", target_id=user.id,
                 ip=client_ip(request))
    set_session_cookie(response, create_session_token(user.id, org.id))
    return identity.build_session(db, user, org.id)


@router.post("/login", response_model=SessionOut)
def login(body: LoginRequest, request: Request, response: Response, db: DB) -> SessionOut:
    ip = client_ip(request)
    rate_limiter.check(f"login:{ip}", get_settings().rate_limit_login_per_min)
    rate_limiter.check(f"login-email:{body.email.lower()}", get_settings().rate_limit_login_per_min)
    user = identity.authenticate(db, body.email, body.password)
    org_id = identity.default_org_id(db, user.id)
    audit.record(db, "user.login", org_id=org_id, user_id=user.id, ip=ip)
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
