import uuid

from fastapi import APIRouter, Query, Request, Response, status
from sqlalchemy import func, select

from app.api.deps import DB, AdminCtx, Ctx, OwnerCtx, client_ip, get_current_user
from app.api.routes.auth import set_session_cookie
from app.core.errors import ConflictError, ForbiddenError, NotFoundError
from app.core.security import create_session_token
from app.models import AuditLog, Organization, OrganizationMember, User
from app.schemas.common import Page
from app.schemas.identity import (
    AddMemberRequest,
    AuditLogOut,
    CreateOrganizationRequest,
    MemberOut,
    OrganizationOut,
    SessionOut,
    SwitchOrganizationRequest,
    UpdateMemberRequest,
    UpdateOrganizationRequest,
)
from app.services import audit, identity

router = APIRouter(prefix="/organizations", tags=["organizations"])


@router.post("", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def create_org(body: CreateOrganizationRequest, request: Request, response: Response, db: DB) -> SessionOut:
    user, _ = get_current_user(request, db)
    org = identity.create_organization(db, body.name, user)
    db.commit()
    audit.record(db, "organization.create", org_id=org.id, user_id=user.id, target_type="organization",
                 target_id=org.id, ip=client_ip(request))
    set_session_cookie(response, create_session_token(user.id, org.id))
    return identity.build_session(db, user, org.id)


@router.post("/switch", response_model=SessionOut)
def switch_org(body: SwitchOrganizationRequest, request: Request, response: Response, db: DB) -> SessionOut:
    user, _ = get_current_user(request, db)
    identity.require_membership(db, user.id, body.organization_id)
    set_session_cookie(response, create_session_token(user.id, body.organization_id))
    return identity.build_session(db, user, body.organization_id)


@router.get("/current", response_model=OrganizationOut)
def current(ctx: Ctx, db: DB) -> OrganizationOut:
    return OrganizationOut.model_validate(db.get(Organization, ctx.org_id))


@router.patch("/current", response_model=OrganizationOut)
def update_current(body: UpdateOrganizationRequest, request: Request, ctx: AdminCtx, db: DB) -> OrganizationOut:
    org = db.get(Organization, ctx.org_id)
    assert org is not None
    org.name = body.name.strip()
    db.commit()
    audit.record(db, "organization.update", org_id=ctx.org_id, user_id=ctx.user_id, target_type="organization",
                 target_id=org.id, details={"name": org.name}, ip=client_ip(request))
    return OrganizationOut.model_validate(org)


@router.get("/current/members", response_model=list[MemberOut])
def list_members(ctx: Ctx, db: DB) -> list[MemberOut]:
    rows = db.execute(
        select(OrganizationMember, User).join(User, User.id == OrganizationMember.user_id)
        .where(OrganizationMember.organization_id == ctx.org_id).order_by(OrganizationMember.created_at)
    ).all()
    return [MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, role=m.role, joined_at=m.created_at)
            for m, u in rows]


@router.post("/current/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(body: AddMemberRequest, request: Request, ctx: AdminCtx, db: DB) -> MemberOut:
    """Add an existing NexusAI user to this organization (no email invites in this version)."""
    if body.role == "owner" and ctx.role != "owner":
        raise ForbiddenError("Only owners can add other owners")
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if user is None:
        raise NotFoundError("No user with that email. Ask them to register first.", code="user_not_found")
    exists = db.scalar(select(OrganizationMember).where(
        OrganizationMember.organization_id == ctx.org_id, OrganizationMember.user_id == user.id))
    if exists:
        raise ConflictError("User is already a member")
    m = OrganizationMember(organization_id=ctx.org_id, user_id=user.id, role=body.role)
    db.add(m)
    db.commit()
    audit.record(db, "member.add", org_id=ctx.org_id, user_id=ctx.user_id, target_type="user", target_id=user.id,
                 details={"role": body.role}, ip=client_ip(request))
    return MemberOut(user_id=user.id, email=user.email, full_name=user.full_name, role=m.role,
                     joined_at=m.created_at)


@router.patch("/current/members/{user_id}", response_model=MemberOut)
def update_member(user_id: uuid.UUID, body: UpdateMemberRequest, request: Request, ctx: AdminCtx,
                  db: DB) -> MemberOut:
    m = identity.get_member(db, ctx.org_id, user_id)
    if "owner" in (m.role, body.role) and ctx.role != "owner":
        raise ForbiddenError("Only owners can grant or remove the owner role")
    if m.role == "owner" and body.role != "owner" and identity.owner_count(db, ctx.org_id) <= 1:
        raise ConflictError("An organization must keep at least one owner")
    old = m.role
    m.role = body.role
    db.commit()
    audit.record(db, "member.role_change", org_id=ctx.org_id, user_id=ctx.user_id, target_type="user",
                 target_id=user_id, details={"from": old, "to": body.role}, ip=client_ip(request))
    u = db.get(User, user_id)
    assert u is not None
    return MemberOut(user_id=u.id, email=u.email, full_name=u.full_name, role=m.role, joined_at=m.created_at)


@router.delete("/current/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(user_id: uuid.UUID, request: Request, ctx: AdminCtx, db: DB) -> Response:
    m = identity.get_member(db, ctx.org_id, user_id)
    if m.role == "owner":
        if ctx.role != "owner":
            raise ForbiddenError("Only owners can remove owners")
        if identity.owner_count(db, ctx.org_id) <= 1:
            raise ConflictError("An organization must keep at least one owner")
    db.delete(m)
    db.commit()
    audit.record(db, "member.remove", org_id=ctx.org_id, user_id=ctx.user_id, target_type="user",
                 target_id=user_id, ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/current", status_code=status.HTTP_204_NO_CONTENT)
def delete_org(request: Request, response: Response, ctx: OwnerCtx, db: DB) -> Response:
    """Delete the organization and all its data (vectors are removed by the knowledge service)."""
    from app.services.knowledge import purge_org_vectors

    purge_org_vectors(ctx.org_id)
    org = db.get(Organization, ctx.org_id)
    db.delete(org)
    db.commit()
    audit.record(db, "organization.delete", org_id=None, user_id=ctx.user_id, target_type="organization",
                 target_id=ctx.org_id, ip=client_ip(request))
    next_org = identity.default_org_id(db, ctx.user_id)
    set_session_cookie(response, create_session_token(ctx.user_id, next_org))
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/current/audit-logs", response_model=Page[AuditLogOut])
def audit_logs(ctx: AdminCtx, db: DB, limit: int = Query(50, ge=1, le=200),
               offset: int = Query(0, ge=0)) -> Page[AuditLogOut]:
    base = select(AuditLog).where(AuditLog.organization_id == ctx.org_id)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.scalars(base.order_by(AuditLog.created_at.desc()).limit(limit).offset(offset)).all()
    return Page(items=[AuditLogOut.model_validate(r) for r in rows], total=total, limit=limit, offset=offset)
