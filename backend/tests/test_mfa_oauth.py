"""Authenticator-app MFA (TOTP + recovery codes) and Sign in with Google (OIDC + PKCE)."""
import base64
import json
import time
import uuid
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from conftest import PASSWORD, make_user

from app.api import auth as auth_api
from app.config import settings
from app.models import LoginTicket, User
from app.security import mfa, oauth
from app.security.rate_limit import RateLimiter

WEB = "http://127.0.0.1:5173"


# ------------------------------------------------------------------------ TOTP core
def test_totp_matches_rfc6238_vectors():
    secret = base64.b32encode(b"12345678901234567890").decode()  # RFC 6238 Appendix B (SHA-1)
    assert mfa.code_for(secret, now=59) == "287082"
    assert mfa.code_for(secret, now=1111111109) == "081804"
    assert mfa.code_for(secret, now=2000000000) == "279037"


def test_totp_window_and_replay_guard():
    secret = mfa.new_secret()
    now = 1_700_000_000
    step = mfa.current_step(now)
    assert mfa.verify_totp(secret, mfa.code_for(secret, now), 0, now=now) == step
    assert mfa.verify_totp(secret, mfa.code_for(secret, now - 30), 0, now=now) == step - 1  # clock drift
    assert mfa.verify_totp(secret, mfa.code_for(secret, now - 90), 0, now=now) is None  # too old
    assert mfa.verify_totp(secret, mfa.code_for(secret, now), step, now=now) is None  # already used
    assert mfa.verify_totp(secret, "12345", 0, now=now) is None


def test_recovery_codes_are_hashed_and_single_use():
    codes, stored = mfa.new_recovery_codes()
    assert len(codes) == 10 and all(c not in stored for c in codes)
    left = mfa.use_recovery_code(stored, codes[3].upper().replace("-", " "))  # forgiving about case and spacing
    assert left is not None and mfa.recovery_left(left) == 9
    assert mfa.use_recovery_code(left, codes[3]) is None


# ------------------------------------------------------------------- MFA over the API
def _enrol(client, u):
    setup = client.post("/api/auth/mfa/setup", headers=u["headers"]).json()
    assert setup["otpauth_uri"].startswith("otpauth://totp/") and setup["qr_svg"].startswith("<svg")
    assert f"secret={setup['secret']}" in setup["otpauth_uri"]
    return setup["secret"]


def _future_code(secret, steps=1):
    return mfa.code_for(secret, now=time.time() + 30 * steps)


def test_mfa_enrol_login_replay_recovery_and_disable(client, db):
    u = make_user(client)
    secret = _enrol(client, u)
    stored = db.get(User, u["user"]["id"])
    db.refresh(stored)
    assert secret not in stored.mfa_secret, "the TOTP secret must be encrypted at rest"
    assert client.post("/api/auth/mfa/enable", headers=u["headers"], json={"code": "000000"}).status_code == 400

    enabled = client.post("/api/auth/mfa/enable", headers=u["headers"], json={"code": mfa.code_for(secret)}).json()
    codes = enabled["recovery_codes"]
    assert len(codes) == 10 and enabled["user"]["mfa_enabled"] and enabled["user"]["recovery_codes_left"] == 10
    # sessions created before MFA was on are signed out
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401

    first = client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()
    assert first["mfa_required"] and "access_token" not in first
    token = first["mfa_token"]
    # the MFA token is not an access token
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    # the code used to enable MFA cannot be replayed
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": token, "code": mfa.code_for(secret)}).status_code == 400
    ok = client.post("/api/auth/mfa/verify", json={"mfa_token": token, "code": _future_code(secret)})
    assert ok.status_code == 200 and ok.json()["access_token"]

    # a recovery code works exactly once
    token = client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()["mfa_token"]
    rec = client.post("/api/auth/mfa/verify", json={"mfa_token": token, "code": codes[0]})
    assert rec.status_code == 200 and rec.json()["user"]["recovery_codes_left"] == 9
    token = client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()["mfa_token"]
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": token, "code": codes[0]}).status_code == 400

    headers = {"Authorization": f"Bearer {rec.json()['access_token']}"}
    regen = client.post("/api/auth/mfa/recovery-codes", headers=headers, json={"code": codes[1]})
    assert regen.status_code == 400, "regenerating needs the authenticator app, not a recovery code"
    assert client.get("/api/auth/me", headers=headers).json()["recovery_codes_left"] == 9, "...and doesn't spend it"
    # every code of the +/-1 window was used above; let the clock "move on" instead of sleeping 60 s
    db.query(User).filter(User.id == u["user"]["id"]).update({"mfa_last_step": 0})
    db.commit()
    regen = client.post("/api/auth/mfa/recovery-codes", headers=headers, json={"code": mfa.code_for(secret)})
    assert regen.status_code == 200 and set(regen.json()["recovery_codes"]).isdisjoint(codes)

    bad = client.post("/api/auth/mfa/disable", headers=headers, json={"code": regen.json()["recovery_codes"][0],
                                                                       "password": "wrong-password-1"})
    assert bad.status_code == 400
    off = client.post("/api/auth/mfa/disable", headers=headers,
                      json={"code": regen.json()["recovery_codes"][0], "password": PASSWORD})
    assert off.status_code == 200 and off.json()["mfa_enabled"] is False
    assert client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()["access_token"]


def test_mfa_attempts_are_rate_limited_per_account(client, monkeypatch):
    u = make_user(client)
    secret = _enrol(client, u)
    client.post("/api/auth/mfa/enable", headers=u["headers"], json={"code": mfa.code_for(secret)})
    monkeypatch.setattr(auth_api, "mfa_limiter", RateLimiter(3))
    token = client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()["mfa_token"]
    codes = [client.post("/api/auth/mfa/verify", json={"mfa_token": token, "code": "111111"}).status_code
             for _ in range(4)]
    assert codes == [400, 400, 400, 429]


def test_admin_can_reset_a_users_mfa(client, db):
    admin = make_user(client)
    db.get(User, admin["user"]["id"]).role = "super_admin"
    db.commit()
    u = make_user(client)
    secret = _enrol(client, u)
    client.post("/api/auth/mfa/enable", headers=u["headers"], json={"code": mfa.code_for(secret)})
    r = client.patch(f"/api/admin/users/{u['user']['id']}", headers=admin["headers"], json={"reset_mfa": True})
    assert r.status_code == 200 and r.json()["mfa_enabled"] is False
    assert client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).json()["access_token"]
    plain = make_user(client)
    assert client.patch(f"/api/admin/users/{u['user']['id']}", headers=plain["headers"],
                        json={"reset_mfa": True}).status_code == 403


# ---------------------------------------------------------------------- Google sign-in
@pytest.fixture()
def google(monkeypatch):
    monkeypatch.setattr(settings, "google_client_id", "client-123.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "google_client_secret", "shh")
    monkeypatch.setattr(settings, "public_api_url", "http://testserver")
    state = {"claims": {}, "status": 200, "requests": []}

    def handler(request: httpx.Request):
        state["requests"].append(parse_qs(request.content.decode()))
        token = jwt.encode(state["claims"], "irrelevant", algorithm="HS256")
        return httpx.Response(state["status"], json={"id_token": token, "access_token": "at"})

    monkeypatch.setattr(oauth, "TRANSPORT", httpx.MockTransport(handler))
    return state


def _start(client, return_to=WEB + "/"):
    r = client.get("/api/auth/oauth/google/start", params={"return_to": return_to}, follow_redirects=False)
    return r


def _google_login(client, google, email=None, sub=None, **claim_overrides):
    r = _start(client)
    assert r.status_code == 302 and r.headers["location"].startswith(oauth.AUTHORIZE_URL)
    q = parse_qs(urlsplit(r.headers["location"]).query)
    assert q["code_challenge_method"] == ["S256"] and q["scope"] == ["openid email profile"]
    google["claims"] = {"iss": "https://accounts.google.com", "aud": settings.google_client_id,
                        "sub": sub or uuid.uuid4().hex, "email": email or f"g-{uuid.uuid4().hex[:8]}@gmail.com",
                        "email_verified": True, "name": "G User", "nonce": q["nonce"][0],
                        "exp": int(time.time()) + 300, **claim_overrides}
    cb = client.get("/api/auth/oauth/google/callback", params={"code": "auth-code", "state": q["state"][0]},
                    follow_redirects=False)
    assert cb.status_code == 302 and cb.headers["location"].startswith(WEB + "/#")
    fragment = parse_qs(urlsplit(cb.headers["location"]).fragment)
    return fragment, google["requests"][-1] if google["requests"] else None


def test_google_signin_creates_account_and_ticket_is_single_use(client, google):
    assert client.get("/api/auth/config").json()["google_enabled"] is True
    fragment, token_request = _google_login(client, google, email="New.Person@Gmail.com")
    assert token_request["code_verifier"] and token_request["client_secret"] == ["shh"]
    ticket = fragment["oauth_ticket"][0]
    session = client.post("/api/auth/oauth/exchange", json={"ticket": ticket})
    assert session.status_code == 200
    user = session.json()["user"]
    assert user["email"] == "new.person@gmail.com" and user["google_linked"] and not user["has_password"]
    assert user["email_verified"] is True
    assert client.post("/api/auth/oauth/exchange", json={"ticket": ticket}).status_code == 401  # single use
    # a Google-only account cannot be entered with a password
    assert client.post("/api/auth/login", json={"email": user["email"], "password": "!google"}).status_code == 401


def test_google_links_verified_account_but_not_unverified_one(client, google, db):
    u = make_user(client)
    db.get(User, u["user"]["id"]).email_verified = False
    db.commit()
    fragment, _ = _google_login(client, google, email=u["email"])
    assert "not verified" in fragment["oauth_error"][0]
    db.get(User, u["user"]["id"]).email_verified = True
    db.commit()
    fragment, _ = _google_login(client, google, email=u["email"], sub="google-sub-1")
    session = client.post("/api/auth/oauth/exchange", json={"ticket": fragment["oauth_ticket"][0]}).json()
    assert session["user"]["id"] == u["user"]["id"] and session["user"]["google_linked"]
    # another Google account with the same email cannot take it over
    fragment, _ = _google_login(client, google, email=u["email"], sub="google-sub-2")
    assert "different Google account" in fragment["oauth_error"][0]


def test_google_signin_still_requires_mfa(client, google):
    fragment, _ = _google_login(client, google, sub="mfa-sub")
    session = client.post("/api/auth/oauth/exchange", json={"ticket": fragment["oauth_ticket"][0]}).json()
    headers = {"Authorization": f"Bearer {session['access_token']}"}
    secret = client.post("/api/auth/mfa/setup", headers=headers).json()["secret"]
    client.post("/api/auth/mfa/enable", headers=headers, json={"code": mfa.code_for(secret)})
    fragment, _ = _google_login(client, google, email=session["user"]["email"], sub="mfa-sub")
    second = client.post("/api/auth/oauth/exchange", json={"ticket": fragment["oauth_ticket"][0]}).json()
    assert second["mfa_required"] and "access_token" not in second


@pytest.mark.parametrize("override,message", [
    ({"aud": "someone-else"}, "not issued for this application"),
    ({"aud": "xx-client-123.apps.googleusercontent.com-xx"}, "not issued for this application"),
    ({"iss": "https://evil.example"}, "not issued for this application"),
    ({"nonce": "replayed"}, "nonce mismatch"),
    ({"email_verified": False}, "no verified email"),
    ({"exp": 1}, "expired"),
])
def test_google_rejects_bad_id_tokens(client, google, override, message):
    fragment, _ = _google_login(client, google, **override)
    assert message in fragment["oauth_error"][0]


def test_google_state_and_return_url_are_enforced(client, google):
    assert _start(client, "https://evil.example/steal").status_code == 400  # not in CORS_ORIGINS: no open redirect
    r = _start(client)
    q = parse_qs(urlsplit(r.headers["location"]).query)
    bad = client.get("/api/auth/oauth/google/callback", params={"code": "c", "state": "forged"},
                     follow_redirects=False)
    assert "state mismatch" in parse_qs(urlsplit(bad.headers["location"]).fragment)["oauth_error"][0]
    client.cookies.clear()
    no_cookie = client.get("/api/auth/oauth/google/callback", params={"code": "c", "state": q["state"][0]},
                           follow_redirects=False)
    assert no_cookie.status_code == 400  # login-CSRF: a callback without this browser's cookie is refused


def test_google_disabled_without_credentials(client):
    assert client.get("/api/auth/config").json()["google_enabled"] is False
    assert _start(client).status_code == 404


def test_expired_ticket_is_rejected(client, google, db):
    fragment, _ = _google_login(client, google)
    ticket = fragment["oauth_ticket"][0]
    row = db.query(LoginTicket).filter(LoginTicket.ticket_hash == auth_api._hash_ticket(ticket)).one()
    row.expires_at = row.expires_at.replace(year=2000)
    db.commit()
    assert client.post("/api/auth/oauth/exchange", json={"ticket": ticket}).status_code == 401


def test_privacy_deletion_includes_feedback(client):
    u = make_user(client)
    body = client.post("/api/chat", headers=u["headers"], json={"message": "hi"}).json()
    client.put(f"/api/messages/{body['message_id']}/feedback", headers=u["headers"], json={"rating": 1})
    deleted = client.delete("/api/auth/me/data", headers=u["headers"]).json()["deleted"]
    assert deleted["message_feedback"] == 1 and json.dumps(deleted)
