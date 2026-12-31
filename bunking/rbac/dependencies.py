"""FastAPI dependencies for RBAC permission checks."""

from collections.abc import Callable

from fastapi import Depends, HTTPException

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission


def require_permission(permission: str) -> Callable[..., AuthUser]:
    """Require a specific permission. Admin always passes."""

    def checker(user: AuthUser = Depends(get_current_user)) -> AuthUser:
        if user.is_admin:
            return user
        if permission not in user.permissions:
            raise HTTPException(status_code=403, detail=f"Permission required: {permission}")
        return user

    return checker


def require_admin(user: AuthUser = Depends(get_current_user)) -> AuthUser:
    """Require admin access."""
    if not user.is_admin:
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


def require_manage_for_scenario(user: AuthUser, scenario_id: str | None) -> None:
    """Refuse a scenario read unless the caller holds bunking.manage.

    A scenario's placements come from bunk_assignments_draft or
    lodging_assignments_draft, whose PocketBase list rules require
    bunking.manage. The routers read PocketBase as the service account, so
    those rules never see the caller: each route that takes an optional
    scenario checks here. Without one it serves the real placements, which are
    open to any signed-in user. Admins pass, as with require_permission.
    """
    if scenario_id and not user.is_admin and Permission.BUNKING_MANAGE not in user.permissions:
        raise HTTPException(status_code=403, detail=f"Permission required: {Permission.BUNKING_MANAGE}")


def require_any_permission(*permissions: str) -> Callable[..., AuthUser]:
    """Require at least one of the listed permissions. Admin always passes."""

    def checker(user: AuthUser = Depends(get_current_user)) -> AuthUser:
        if user.is_admin:
            return user
        if not user.permissions.intersection(permissions):
            raise HTTPException(status_code=403, detail=f"One of these permissions required: {', '.join(permissions)}")
        return user

    return checker
