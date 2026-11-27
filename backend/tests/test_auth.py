"""Authentication, RBAC and tenant isolation."""
import uuid

from conftest import PASSWORD, make_user

from app.models import User
from app.security.auth import hash_password, verify_password


def test_password_hashing_is_argon2():
    h = hash_password("Some-pass-123")
    assert h.startswith("$argon2id$")
    assert verify_password("Some-pass-123", h) and not verify_password("wrong", h)


def test_register_login_me(client):
    email = f"a-{uuid.uuid4().hex[:8]}@example.com"
    make_user(client, email)
    assert client.post("/api/auth/register", json={"email": email, "password": PASSWORD}).status_code == 409
    bad = client.post("/api/auth/login", json={"email": email, "password": "Wrong-pass-999"})
    assert bad.status_code == 401
    ok = client.post("/api/auth/login", json={"email": email.upper(), "password": PASSWORD})
    assert ok.status_code == 200
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"}).json()
    assert me["email"] == email


def test_weak_passwords_rejected(client):
    r = client.post("/api/auth/register", json={"email": "weak@example.com", "password": "aaaaaaaaaaaa"})
    assert r.status_code == 422
    assert client.post("/api/auth/register", json={"email": "short@example.com", "password": "Ab1"}).status_code == 422


def test_refresh_rotation_and_reuse_detection(client, user):
    first = client.post("/api/auth/refresh", json={"refresh_token": user["refresh"]})
    assert first.status_code == 200
    new_refresh = first.json()["refresh_token"]
    assert new_refresh != user["refresh"]
    # replaying the rotated token is treated as theft: it fails AND revokes the newer token too
    assert client.post("/api/auth/refresh", json={"refresh_token": user["refresh"]}).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": new_refresh}).status_code == 401


def test_logout_revokes_refresh(client, user):
    client.post("/api/auth/logout", json={"refresh_token": user["refresh"]})
    assert client.post("/api/auth/refresh", json={"refresh_token": user["refresh"]}).status_code == 401


def test_password_change_revokes_other_sessions(client, user):
    r = client.post("/api/auth/password", headers=user["headers"],
                    json={"current_password": PASSWORD, "new_password": "Brand-new-pass-77"})
    assert r.status_code == 200
    assert client.post("/api/auth/refresh", json={"refresh_token": user["refresh"]}).status_code == 401
    assert client.post("/api/auth/login", json={"email": user["email"], "password": "Brand-new-pass-77"}).status_code == 200


def test_admin_endpoints_require_admin(client, user, db):
    assert client.get("/api/admin/users", headers=user["headers"]).status_code == 403
    db.get(User, user["user"]["id"]).role = "admin"
    db.commit()
    users = client.get("/api/admin/users", headers=user["headers"])
    assert users.status_code == 200 and any(u["id"] == user["user"]["id"] for u in users.json())
    system = client.get("/api/admin/system", headers=user["headers"]).json()
    assert system["database"]["ok"] is True and system["worker"]["concurrency"] == 2
    # an admin cannot lock themselves out
    me = user["user"]["id"]
    assert client.patch(f"/api/admin/users/{me}", headers=user["headers"], json={"is_active": False}).status_code == 400


def test_disabled_user_is_locked_out(client, user, db):
    db.get(User, user["user"]["id"]).is_active = False
    db.commit()
    assert client.get("/api/auth/me", headers=user["headers"]).status_code == 401
    assert client.post("/api/auth/login", json={"email": user["email"], "password": PASSWORD}).status_code == 403


def test_tenant_isolation(client, user):
    a = user["headers"]
    b = make_user(client)["headers"]
    conv = client.post("/api/chat", headers=a, json={"message": "secret plans"}).json()["conversation_id"]
    doc = client.post("/api/knowledge", headers=a, json={"title": "Private", "content": "alpha bravo charlie"}).json()
    task = client.post("/api/tasks", headers=a, json={"title": "Mine"}).json()

    assert client.get(f"/api/conversations/{conv}", headers=b).status_code == 404
    assert all(c["id"] != conv for c in client.get("/api/conversations", headers=b).json())
    assert client.get("/api/knowledge/search", headers=b, params={"q": "alpha bravo"}).json() == []
    assert client.delete(f"/api/knowledge/{doc['id']}", headers=b).status_code == 404
    assert client.patch(f"/api/tasks/{task['id']}", headers=b, json={"status": "done"}).status_code == 404
    assert client.get("/api/metrics", headers=b).json()["runs_total"] == 0


def test_delete_my_data(client, user):
    h = user["headers"]
    client.post("/api/chat", headers=h, json={"message": "remember this"})
    client.post("/api/knowledge", headers=h, json={"title": "Note", "content": "to be deleted"})
    r = client.delete("/api/auth/me/data", headers=h)
    assert r.status_code == 200 and r.json()["deleted"]["conversations"] == 1
    assert client.get("/api/conversations", headers=h).json() == []
    assert client.get("/api/knowledge", headers=h).json() == []
