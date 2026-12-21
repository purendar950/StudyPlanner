"""Unit tests for post-signup profile onboarding validation and fallback behavior."""
import asyncio
from fastapi import HTTPException
import pytest

from app.core.security import AuthUser
from app.routers import profile as profile_router


def test_clean_short_choice():
    assert profile_router._clean_short_choice("  SSC   CGL ", "Target exam") == "SSC CGL"
    with pytest.raises(HTTPException) as exc1:
        profile_router._clean_short_choice("   ", "State")
    assert exc1.value.status_code == 400

    with pytest.raises(HTTPException) as exc2:
        profile_router._clean_short_choice("x" * 65, "State", 64)
    assert exc2.value.status_code == 400


def test_onboarding_requires_all_four_fields(monkeypatch):
    user = AuthUser(
        id="u1",
        email="u1@example.com",
        username="u1",
        full_name="Rahul",
        role="user",
        is_paid=False,
        passes=[],
        active_pkgs=set(),
    )

    async def fake_select(*args, **kwargs):
        return ([{"id": "u1", "full_name": "Rahul", "mobile": "", "state": "", "target_exam": ""}], 1)

    monkeypatch.setattr(profile_router.db, "select", fake_select)

    with pytest.raises(HTTPException) as exc:
        asyncio.run(
            profile_router.update_my_profile(
                profile_router.UpdateProfileReq(full_name="Rahul", mobile="9876543210", onboarding_completed=True),
                user=user,
            )
        )
    assert exc.value.status_code == 400
    assert "required" in str(exc.value.detail).lower()


def test_onboarding_completes_when_all_fields_provided(monkeypatch):
    user = AuthUser(
        id="u2",
        email="u2@example.com",
        username="u2",
        full_name="",
        role="user",
        is_paid=False,
        passes=[],
        active_pkgs=set(),
    )
    recorded = {}

    async def fake_select(*args, **kwargs):
        return ([], 0)

    async def fake_auth_update(user_id, metadata=None):
        recorded["auth_meta"] = metadata

    async def fake_update(table, filters, updates):
        recorded["db_updates"] = updates
        return [{"id": "u2", **updates}]

    monkeypatch.setattr(profile_router.db, "select", fake_select)
    monkeypatch.setattr(profile_router, "_update_auth_user", fake_auth_update)
    monkeypatch.setattr(profile_router.db, "update", fake_update)

    res = asyncio.run(
        profile_router.update_my_profile(
            profile_router.UpdateProfileReq(
                full_name="Priya Verma",
                mobile="9876543210",
                state="Uttar Pradesh",
                target_exam="SSC CGL",
                onboarding_completed=True,
            ),
            user=user,
        )
    )
    assert res["ok"] is True
    assert recorded["db_updates"]["full_name"] == "Priya Verma"
    assert recorded["db_updates"]["mobile"] == "9876543210"
    assert recorded["db_updates"]["state"] == "Uttar Pradesh"
    assert recorded["db_updates"]["target_exam"] == "SSC CGL"
    assert recorded["db_updates"]["onboarding_completed"] is True
    assert recorded["auth_meta"]["onboarding_completed"] is True
