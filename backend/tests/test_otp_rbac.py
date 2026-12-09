"""One-time codes (email / SMS / WhatsApp), verification flows, provider contracts, webhooks and RBAC."""
import base64
import hashlib
import hmac
import json
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs

import httpx
import pytest
from conftest import PASSWORD, make_user

from app.api.webhooks import twilio_signature
from app.config import settings
from app.models import OtpChallenge, User
from app.security import otp
from app.services import otp_delivery


@pytest.fixture()
def sent(monkeypatch):
    """Turn verification on and record every code handed to a provider (the real provider still runs)."""
    monkeypatch.setattr(settings, "require_verification", "true")
    monkeypatch.setattr(settings, "email_otp_provider", "console")
    log: list[dict] = []
    original = otp_delivery.send

    async def capture(channel, destination, code, purpose):
        log.append({"channel": channel, "destination": destination, "code": code, "purpose": purpose})
        return await original(channel, destination, code, purpose)

    monkeypatch.setattr(otp_delivery, "send", capture)
    return log


def account(client, monkeypatch) -> dict:
    """A signed-in account created the pre-verification way (verification is then switched back on)."""
    monkeypatch.setattr(settings, "require_verification", "false")
    u = make_user(client)
    monkeypatch.setattr(settings, "require_verification", "true")
    return u


def email() -> str:
    return f"otp-{uuid.uuid4().hex[:10]}@example.com"


def register(client, address, password=PASSWORD):
    return client.post("/api/auth/register", json={"email": address, "password": password, "name": "O"})


def verify(client, challenge_id, code, **extra):
    return client.post("/api/auth/otp/verify", json={"challenge_id": challenge_id, "code": code, **extra})


def wrong(code: str) -> str:
    return str((int(code) + 1) % 10 ** len(code)).zfill(len(code))


# ------------------------------------------------------------------ email
def test_registration_requires_email_verification(client, db, sent):
    address = email()
    r = register(client, address)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["verification_required"] is True and "access_token" not in body
    ch = body["challenge"]
    assert ch["channel"] == "email" and ch["destination"].endswith("@example.com") and "otp-" not in ch["destination"]
    assert sent[-1]["destination"] == address and sent[-1]["purpose"] == "verify_email"
    code = sent[-1]["code"]
    assert len(code) == settings.otp_length and code.isdigit()

    # password login before verification re-uses the pending code (inside the cooldown) instead of re-sending
    again = client.post("/api/auth/login", json={"email": address, "password": PASSWORD}).json()
    assert again["verification_required"] and again["challenge"]["challenge_id"] == ch["challenge_id"]
    assert len(sent) == 1

    r = verify(client, ch["challenge_id"], wrong(code))
    assert r.status_code == 400 and "4 attempts left" in r.json()["detail"]
    r = verify(client, ch["challenge_id"], code)
    assert r.status_code == 200 and r.json()["user"]["email_verified"] is True and r.json()["access_token"]
    assert verify(client, ch["challenge_id"], code).status_code == 410  # single use

    row = db.get(OtpChallenge, ch["challenge_id"])
    assert len(row.code_hash) == 64 and code not in row.code_hash  # only an HMAC is stored
    assert client.post("/api/auth/login", json={"email": address, "password": PASSWORD}).json()["access_token"]


def test_attempt_limit_expiry_and_resend_cooldown(client, db, sent):
    ch = register(client, email()).json()["challenge"]
    cid, code = ch["challenge_id"], sent[-1]["code"]

    r = client.post("/api/auth/otp/resend", json={"challenge_id": cid})
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0  # cooldown

    row = db.get(OtpChallenge, cid)
    row.last_sent_at = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    r = client.post("/api/auth/otp/resend", json={"challenge_id": cid})
    assert r.status_code == 200 and r.json()["resend_in"] > 0
    new_code = sent[-1]["code"]
    if new_code != code:
        assert verify(client, cid, code).status_code == 400  # the replaced code no longer works

    for _ in range(settings.otp_max_attempts):
        verify(client, cid, wrong(new_code))
    r = verify(client, cid, new_code)
    assert r.status_code == 429  # locked even with the right code

    ch2 = client.post("/api/auth/login", json={"email": sent[-1]["destination"], "password": PASSWORD}).json()
    row2 = db.get(OtpChallenge, ch2["challenge"]["challenge_id"])
    row2.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    assert verify(client, row2.id, sent[-1]["code"]).status_code == 410


def test_hourly_send_limit_per_destination(client, db, sent, monkeypatch):
    monkeypatch.setattr(settings, "otp_max_sends_per_hour", 2)
    u = account(client, monkeypatch)
    db.get(User, u["user"]["id"]).email_verified = True
    db.commit()
    for _ in range(2):
        r = client.post("/api/auth/otp/send", json={"purpose": "login", "destination": u["email"]})
        assert r.status_code == 200
        db.query(OtpChallenge).update({"last_sent_at": datetime.now(UTC) - timedelta(minutes=2)})
        db.commit()
    r = client.post("/api/auth/otp/send", json={"purpose": "login", "destination": u["email"]})
    assert r.status_code == 429 and r.headers["Retry-After"] == "3600"


def test_login_with_code_does_not_reveal_accounts(client, db, sent, monkeypatch):
    u = account(client, monkeypatch)
    known = client.post("/api/auth/otp/send", json={"purpose": "login", "destination": u["email"]})
    unknown = client.post("/api/auth/otp/send", json={"purpose": "login", "destination": email()})
    assert known.status_code == unknown.status_code == 200
    k, n = known.json(), unknown.json()
    assert set(k) == set(n) and k["message"].split(",")[0][:20] == n["message"].split(",")[0][:20]
    assert len(sent) == 1  # nothing was sent to the unknown address
    for guess in ("000000", "123456", sent[0]["code"]):
        assert verify(client, n["challenge_id"], guess).status_code in (400, 429)
    r = verify(client, k["challenge_id"], sent[0]["code"])
    assert r.status_code == 200 and r.json()["user"]["id"] == u["user"]["id"]
    assert r.json()["user"]["email_verified"] is True  # receiving the email proves ownership


def test_password_reset_by_code(client, db, sent, monkeypatch):
    u = account(client, monkeypatch)
    ch = client.post("/api/auth/otp/send", json={"purpose": "reset_password", "destination": u["email"]}).json()
    code = sent[-1]["code"]
    r = verify(client, ch["challenge_id"], code, new_password="short")
    assert r.status_code == 422
    assert db.get(OtpChallenge, ch["challenge_id"]).attempts == 0  # weak password costs no attempt
    assert verify(client, ch["challenge_id"], code).status_code == 422  # new password is required
    r = verify(client, ch["challenge_id"], code, new_password="Reset-pass-2026")
    assert r.status_code == 200 and r.json()["access_token"]
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401  # old sessions
    assert client.post("/api/auth/login", json={"email": u["email"], "password": PASSWORD}).status_code == 401
    assert client.post("/api/auth/login", json={"email": u["email"], "password": "Reset-pass-2026"}).status_code == 200


def test_console_provider_is_refused_in_production(monkeypatch):
    monkeypatch.setattr(settings, "email_otp_provider", "console")
    monkeypatch.setattr(settings, "environment", "production")
    assert otp_delivery.email_provider() is None
    monkeypatch.setattr(settings, "email_otp_provider", "auto")
    assert otp_delivery.email_provider() is None  # no SMTP configured in tests


def test_phone_normalization(monkeypatch):
    monkeypatch.setattr(settings, "default_country_code", "+91")
    assert otp.normalize_phone("98765 43210") == "+919876543210"
    assert otp.normalize_phone("0091-98765-43210") == "+919876543210"
    assert otp.normalize_phone("+1 (415) 555-0100") == "+14155550100"
    with pytest.raises(otp.OtpError):
        otp.normalize_phone("12ab")
    assert otp.mask("+919876543210") == "+91•••••••210"


# -------------------------------------------------------- SMS (Twilio)
@pytest.fixture()
def twilio(monkeypatch):
    monkeypatch.setattr(settings, "sms_provider", "twilio")
    monkeypatch.setattr(settings, "twilio_account_sid", "AC" + "1" * 32)
    monkeypatch.setattr(settings, "twilio_auth_token", "tok_" + "x" * 28)
    monkeypatch.setattr(settings, "twilio_from_number", "+15005550006")
    monkeypatch.setattr(settings, "public_api_url", "https://api.example.com")
    state = {"requests": [], "fail": False}

    def handler(request: httpx.Request) -> httpx.Response:
        state["requests"].append(request)
        if state["fail"]:
            return httpx.Response(400, json={"code": 21211, "message": "The 'To' number is not a valid phone number."})
        return httpx.Response(201, json={"sid": f"SM{uuid.uuid4().hex}", "status": "queued"})

    monkeypatch.setattr(otp_delivery, "HTTP_TRANSPORT", httpx.MockTransport(handler))
    return state


def test_phone_verification_and_sms_login_via_twilio(client, db, sent, twilio, monkeypatch):
    u = account(client, monkeypatch)
    r = client.post("/api/auth/me/phone", json={"phone": "+14155550123", "channel": "sms"}, headers=u["headers"])
    assert r.status_code == 200, r.text
    req = twilio["requests"][-1]
    assert req.url.path == f"/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    expected_auth = base64.b64encode(f"{settings.twilio_account_sid}:{settings.twilio_auth_token}".encode()).decode()
    assert req.headers["Authorization"] == f"Basic {expected_auth}"
    form = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
    assert form["To"] == "+14155550123" and form["From"] == "+15005550006" and sent[-1]["code"] in form["Body"]
    assert form["StatusCallback"] == "https://api.example.com/api/webhooks/twilio/status"

    row = db.get(OtpChallenge, r.json()["challenge_id"])
    assert row.provider == "twilio" and row.provider_message_id.startswith("SM") and row.delivery_status == "queued"
    v = verify(client, row.id, sent[-1]["code"])
    assert v.status_code == 200 and v.json()["user"]["phone"] == "+14155550123" and v.json()["user"]["phone_verified"]

    # delivery-status webhook: signed request updates the status; a forged one is rejected
    params = {"MessageSid": row.provider_message_id, "MessageStatus": "delivered"}
    sig = twilio_signature("https://api.example.com/api/webhooks/twilio/status", params, settings.twilio_auth_token)
    assert client.post("/api/webhooks/twilio/status", data=params, headers={"X-Twilio-Signature": "forged"}
                       ).status_code == 403
    assert client.post("/api/webhooks/twilio/status", data=params, headers={"X-Twilio-Signature": sig}
                       ).status_code == 204
    db.refresh(row)
    assert row.delivery_status == "delivered"

    # the verified number can now be used to sign in by SMS
    ch = client.post("/api/auth/otp/send", json={"purpose": "login", "channel": "sms",
                                                 "destination": "+1 415 555 0123"}).json()
    assert verify(client, ch["challenge_id"], sent[-1]["code"]).json()["user"]["id"] == u["user"]["id"]


def test_provider_failure_is_reported_not_faked(client, db, sent, twilio, monkeypatch):
    u = account(client, monkeypatch)
    twilio["fail"] = True
    r = client.post("/api/auth/me/phone", json={"phone": "+14155550999"}, headers=u["headers"])
    assert r.status_code == 502 and "21211" in r.json()["detail"] and "not a valid phone" in r.json()["detail"]
    row = db.query(OtpChallenge).filter(OtpChallenge.destination == "+14155550999").one()
    assert row.delivery_status == "failed" and "21211" in row.provider_error


def test_channel_not_configured(client, sent):
    r = client.post("/api/auth/otp/send", json={"purpose": "login", "channel": "whatsapp",
                                                "destination": "+14155550100"})
    assert r.status_code == 400 and "not available" in r.json()["detail"]
    cfg = client.get("/api/auth/config").json()
    assert cfg["otp_channels"] == {"email": True, "sms": False, "whatsapp": False}
    assert cfg["verification_required"] is True and cfg["email_dev_console"] is True


# --------------------------------------------------- MSG91 and WhatsApp
def test_msg91_request_contract(client, sent, monkeypatch):
    monkeypatch.setattr(settings, "sms_provider", "msg91")
    monkeypatch.setattr(settings, "msg91_auth_key", "key-123")
    monkeypatch.setattr(settings, "msg91_otp_template_id", "tmpl-9")
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"type": "success", "request_id": "req-42"})

    monkeypatch.setattr(otp_delivery, "HTTP_TRANSPORT", httpx.MockTransport(handler))
    u = account(client, monkeypatch)
    assert client.post("/api/auth/me/phone", json={"phone": "+919876500001"}, headers=u["headers"]).status_code == 200
    q = {k: v[0] for k, v in parse_qs(seen[0].url.query.decode()).items()}
    assert seen[0].headers["authkey"] == "key-123" and q["template_id"] == "tmpl-9"
    assert q["mobile"] == "919876500001" and q["otp"] == sent[-1]["code"]


@pytest.fixture()
def whatsapp(monkeypatch):
    for key, value in {"whatsapp_token": "EAAG-test", "whatsapp_phone_number_id": "1098765",
                       "whatsapp_otp_template": "login_code", "whatsapp_app_secret": "app-secret",
                       "whatsapp_verify_token": "verify-me"}.items():
        monkeypatch.setattr(settings, key, value)
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"messaging_product": "whatsapp", "messages": [{"id": "wamid.ABC123"}]})

    monkeypatch.setattr(otp_delivery, "HTTP_TRANSPORT", httpx.MockTransport(handler))
    return seen


def test_whatsapp_cloud_api_contract_and_webhooks(client, db, sent, whatsapp, monkeypatch):
    u = account(client, monkeypatch)
    r = client.post("/api/auth/me/phone", json={"phone": "+447700900123", "channel": "whatsapp"}, headers=u["headers"])
    assert r.status_code == 200, r.text
    req = whatsapp[-1]
    assert req.url.path == "/v21.0/1098765/messages" and req.headers["Authorization"] == "Bearer EAAG-test"
    body = json.loads(req.content)
    assert body["to"] == "447700900123" and body["type"] == "template"
    assert body["template"]["name"] == "login_code" and body["template"]["language"]["code"] == "en_US"
    assert body["template"]["components"][0]["parameters"][0]["text"] == sent[-1]["code"]
    assert body["template"]["components"][1]["sub_type"] == "url"  # copy-code button

    # subscription handshake
    ok = client.get("/api/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "verify-me",
                                                      "hub.challenge": "12345"})
    assert ok.status_code == 200 and ok.text == "12345"
    assert client.get("/api/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "nope",
                                                        "hub.challenge": "1"}).status_code == 403
    # signed status update
    event = json.dumps({"entry": [{"changes": [{"value": {"statuses": [{"id": "wamid.ABC123", "status": "read"}]}}]}]})
    sig = "sha256=" + hmac.new(b"app-secret", event.encode(), hashlib.sha256).hexdigest()
    assert client.post("/api/webhooks/whatsapp", content=event, headers={"X-Hub-Signature-256": "sha256=bad"}
                       ).status_code == 403
    r = client.post("/api/webhooks/whatsapp", content=event, headers={"X-Hub-Signature-256": sig,
                                                                      "Content-Type": "application/json"})
    assert r.status_code == 200 and r.json() == {"updated": 1, "received": 0}
    row = db.query(OtpChallenge).filter(OtpChallenge.provider_message_id == "wamid.ABC123").one()
    db.refresh(row)
    assert row.delivery_status == "read"


# --------------------------------------------------------------------- RBAC
def with_role(client, db, role):
    u = make_user(client)
    db.get(User, u["user"]["id"]).role = role
    db.commit()
    return u


def test_roles_and_permissions(client, db):
    superadmin = with_role(client, db, "super_admin")
    admin = with_role(client, db, "admin")
    developer = with_role(client, db, "developer")
    operator = with_role(client, db, "operator")
    plain = make_user(client)

    me = client.get("/api/auth/me", headers=developer["headers"]).json()
    assert me["role_label"] == "Developer" and "mcp.manage" in me["permissions"] and "users.view" not in me["permissions"]

    roles = client.get("/api/admin/roles", headers=admin["headers"]).json()
    assert [r["id"] for r in roles["roles"]] == ["super_admin", "admin", "developer", "operator", "user"]
    assert roles["assignable"] == ["developer", "operator", "user"]
    assert client.get("/api/admin/roles", headers=superadmin["headers"]).json()["assignable"][0] == "super_admin"

    # Admin manages ordinary roles but cannot grant or change administrator roles
    pid = plain["user"]["id"]
    assert client.patch(f"/api/admin/users/{pid}", json={"role": "operator"}, headers=admin["headers"]).status_code == 200
    assert client.patch(f"/api/admin/users/{pid}", json={"role": "admin"}, headers=admin["headers"]).status_code == 403
    assert client.patch(f"/api/admin/users/{superadmin['user']['id']}", json={"is_active": False},
                        headers=admin["headers"]).status_code == 403
    assert client.patch(f"/api/admin/users/{pid}", json={"role": "admin"}, headers=superadmin["headers"]
                        ).status_code == 200

    # Developers manage MCP but not users; operators toggle agents but cannot change models
    assert client.get("/api/admin/users", headers=developer["headers"]).status_code == 403
    r = client.post("/api/mcp/servers", json={"name": f"dev-{uuid.uuid4().hex[:6]}", "transport": "http",
                                              "url": "https://mcp.example.com/mcp"}, headers=developer["headers"])
    assert r.status_code == 201
    assert client.post("/api/mcp/servers", json={"name": "op-x", "transport": "http", "url": "https://x.io/mcp"},
                       headers=operator["headers"]).status_code == 403
    try:
        assert client.patch("/api/admin/agents/seo", json={"enabled": False}, headers=operator["headers"]
                            ).status_code == 200
        assert client.patch("/api/admin/agents/seo", json={"model": "m9"}, headers=operator["headers"]
                            ).status_code == 403
        assert client.patch("/api/admin/agents/seo", json={"enabled": True},
                            headers=make_user(client)["headers"]).status_code == 403
    finally:
        client.patch("/api/admin/agents/seo", json={"enabled": True}, headers=superadmin["headers"])


def test_super_admin_changes(client, db):
    a = with_role(client, db, "super_admin")
    b = with_role(client, db, "super_admin")
    # one Super Admin may demote another...
    assert client.patch(f"/api/admin/users/{a['user']['id']}", json={"role": "admin"},
                        headers=b["headers"]).status_code == 200
    # ...but nobody can change their own role or disable themselves
    assert client.patch(f"/api/admin/users/{b['user']['id']}", json={"role": "user"},
                        headers=b["headers"]).status_code == 400
    assert client.patch(f"/api/admin/users/{b['user']['id']}", json={"is_active": False},
                        headers=b["headers"]).status_code == 400
    # and an Admin cannot touch a Super Admin
    assert client.patch(f"/api/admin/users/{b['user']['id']}", json={"is_active": False},
                        headers=a["headers"]).status_code == 403


def test_super_admin_permissions():
    from app.api.auth import user_dict

    u = User(email=email(), password_hash="x", role="super_admin")
    assert set(user_dict(u)["permissions"]) >= {"roles.assign_privileged", "users.manage", "mcp.manage"}
