from fastapi import APIRouter, Request

from app.api.deps import DB, Ctx, client_ip
from app.core.errors import AppError, ForbiddenError
from app.core.security import hash_password, verify_password
from app.schemas.common import Message
from app.schemas.identity import ChangePasswordRequest, UpdateProfileRequest, UserOut
from app.services import audit

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserOut)
def me(ctx: Ctx) -> UserOut:
    return UserOut.model_validate(ctx.user)


@router.patch("/me", response_model=UserOut)
def update_me(body: UpdateProfileRequest, ctx: Ctx, db: DB) -> UserOut:
    user = db.merge(ctx.user)
    user.full_name = body.full_name.strip()
    db.commit()
    return UserOut.model_validate(user)


@router.post("/me/password", response_model=Message)
def change_password(body: ChangePasswordRequest, request: Request, ctx: Ctx, db: DB) -> Message:
    # 403/400 rather than 401: a 401 tells the browser the session is gone and signs the user out.
    if ctx.via != "session":
        raise ForbiddenError("Passwords can only be changed from an interactive session")
    user = db.merge(ctx.user)
    if not verify_password(body.current_password, user.password_hash):
        raise AppError("Current password is incorrect", code="invalid_credentials", status_code=400)
    user.password_hash = hash_password(body.new_password)
    db.commit()
    audit.record(db, "user.password_changed", org_id=ctx.org_id, user_id=user.id, ip=client_ip(request))
    return Message(message="Password updated")
