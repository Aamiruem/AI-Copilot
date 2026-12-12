import pytest
from sqlalchemy import select

from app.core.security import new_opaque_token
from app.database.session import SessionLocal
from app.models import AuthToken
from tests.conftest import register



async def test_register_login_me(client):
    headers, _ = await register(client)
    me = (await client.get("/api/auth/me", headers=headers)).json()
    assert me["email"] == "a@example.com" and me["role"] == "admin"  # first user is admin
    r = await client.post("/api/auth/login", json={"email": "a@example.com", "password": "password123"})
    assert r.status_code == 200
    r = await client.post("/api/auth/login", json={"email": "a@example.com", "password": "wrong-pass"})
    assert r.status_code == 401


async def test_duplicate_and_validation(client):
    await register(client)
    assert (await client.post("/api/auth/register",
                              json={"email": "a@example.com", "password": "password123"})).status_code == 409
    assert (await client.post("/api/auth/register",
                              json={"email": "bad", "password": "short"})).status_code == 422


async def test_refresh_rotation(client):
    _, tokens = await register(client)
    r = await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert r.status_code == 200
    # the old refresh token is revoked after use
    r2 = await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert r2.status_code == 400


async def test_protected_requires_token(client):
    assert (await client.get("/api/conversations")).status_code == 401
    assert (await client.get("/api/conversations",
                             headers={"Authorization": "Bearer nope"})).status_code == 401


async def test_password_reset_flow(client):
    await register(client)
    await client.post("/api/auth/forgot-password", json={"email": "a@example.com"})
    # replace the stored reset token with one we know
    raw, hashed = new_opaque_token()
    async with SessionLocal() as db:
        tok = (await db.execute(select(AuthToken).where(AuthToken.kind == "reset"))).scalar_one()
        tok.token_hash = hashed
        await db.commit()
    r = await client.post("/api/auth/reset-password", json={"token": raw, "new_password": "newpassword1"})
    assert r.status_code == 204
    r = await client.post("/api/auth/login", json={"email": "a@example.com", "password": "newpassword1"})
    assert r.status_code == 200


async def test_admin_route_rbac(client):
    admin, _ = await register(client, "admin@example.com")
    user, _ = await register(client, "user@example.com")
    assert (await client.get("/api/admin/stats", headers=admin)).status_code == 200
    assert (await client.get("/api/admin/stats", headers=user)).status_code == 403
