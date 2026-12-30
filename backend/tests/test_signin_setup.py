"""Sign-in limits, the visitor's real address, and connecting code senders and Google on the Admin page."""
import asyncio
import json
import time

import httpx
import pytest

from app.api import auth, signin_setup
from app.config import settings
from app.db import SessionLocal
from app.jarvis import pcinfo
from app.models import SystemState, User
from app.security import oauth
from app.security.client_address import RealClientAddress
from app.security.rate_limit import RateLimiter
from app.services import mailer, otp_delivery, signin_connection
from tests.conftest import PASSWORD, make_user

URL = "/api/admin/sign-in"
BREVO = {"brevo_api_key": "xkeysib-" + "a1" * 32, "smtp_from": "codes@example.com"}
GOOGLE = {"google_client_id": "123-abc.apps.googleusercontent.com", "google_client_secret": "GOCSPX-" + "s" * 28}


# ------------------------------------------------------------------ limits
@pytest.fixture()
def limits(monkeypatch):
    monkeypatch.setattr(auth, "login_limiter", RateLimiter(3))
    monkeypatch.setattr(auth, "login_address_limiter", RateLimiter(5))
    monkeypatch.setattr(auth, "login_account_limiter", RateLimiter(50))
    monkeypatch.setattr(auth, "limiters", {k: RateLimiter(3) for k in auth.limiters})


def sign_in(client, email, password=PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def test_only_wrong_passwords_count_and_the_answer_says_how_long(client, limits):
    u = make_user(client)
    for _ in range(8):
        assert sign_in(client, u["email"]).status_code == 200
    for _ in range(3):
        assert sign_in(client, u["email"], "wrong-password-1").status_code == 401
    blocked = sign_in(client, u["email"])  # even the right one now: a guess must not be confirmed
    assert blocked.status_code == 429
    wait = int(blocked.headers["Retry-After"])
    assert 1 <= wait <= 60 and f"in {wait} seconds" in blocked.json()["detail"]
    # somebody else on the same network can still sign in, until the address itself has had too many wrong ones
    other = make_user(client)
    assert sign_in(client, other["email"]).status_code == 200
    for _ in range(2):
        assert sign_in(client, "nobody@example.com", "wrong-password-1").status_code == 401
    assert sign_in(client, other["email"]).status_code == 429


def test_one_account_is_protected_from_many_addresses(client, limits, monkeypatch):
    monkeypatch.setattr(auth, "login_account_limiter", RateLimiter(4))
    addresses = iter(f"203.0.113.{i}" for i in range(9))
    monkeypatch.setattr(auth, "_client_ip", lambda _r: next(addresses))
    u = make_user(client)
    assert [sign_in(client, u["email"], "wrong-password-1").status_code for _ in range(5)] == [401] * 4 + [429]


def test_session_renewals_do_not_use_up_sign_ins(client, limits):
    u = make_user(client)
    codes = [client.post("/api/auth/refresh", json={"refresh_token": "x" * 40}).status_code for _ in range(4)]
    assert codes == [401, 401, 401, 429]
    assert sign_in(client, u["email"]).status_code == 200


def test_limiter_gives_back_and_forgets_old_keys(monkeypatch):
    limiter = RateLimiter(1, window_seconds=0.01)
    assert limiter.take("a") == 0 and limiter.take("a") >= 1
    limiter.give_back("a")
    limiter.give_back("never seen")
    assert limiter.take("a") == 0
    for i in range(4):
        limiter.take(f"k{i}")
    time.sleep(0.05)
    monkeypatch.setattr("app.security.rate_limit.MAX_KEYS", 3)
    limiter.take("new")
    assert set(limiter._hits) == {"new"}
    flood = RateLimiter(1)
    for i in range(50):
        flood.take(f"k{i}")
    assert len(flood._hits) <= 4


def test_explicit_smtp_is_kept_when_brevo_also_has_a_key(monkeypatch):
    for name, value in {"smtp_host": "smtp.example.com", "smtp_from": "a@example.com", "brevo_api_key": "k"}.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(settings, "email_otp_provider", "auto")
    assert otp_delivery.email_provider() == "brevo"
    monkeypatch.setattr(settings, "email_otp_provider", "smtp")
    assert otp_delivery.email_provider() == "smtp"


@pytest.mark.parametrize(("render", "header", "expected"), [
    ("true", b"203.0.113.9", "203.0.113.9"), ("true", b"not an address", "10.0.0.1"), ("", b"203.0.113.9", "10.0.0.1")])
def test_real_address_is_taken_from_cloudflare_only_on_render(monkeypatch, render, header, expected):
    monkeypatch.setenv("RENDER", render)
    seen = {}

    async def app(scope, receive, send):
        seen.update(scope)

    scope = {"type": "http", "client": ("10.0.0.1", 5), "headers": [(b"cf-connecting-ip", header)]}
    asyncio.run(RealClientAddress(app)(scope, None, None))
    assert seen["client"][0] == expected


# ------------------------------------------------------------------- setup
@pytest.fixture()
def boss(client, monkeypatch):
    """A Super Admin, clean settings, and everything put back afterwards."""
    for names in signin_connection.SECTIONS.values():
        for name in names:
            monkeypatch.setattr(settings, name, getattr(settings, name))
    monkeypatch.setattr(settings, "email_otp_provider", "auto")
    monkeypatch.setattr(signin_setup, "test_limiter", RateLimiter(100))
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "super_admin"
        db.commit()
    yield u
    for section in list(signin_connection._environment):
        signin_connection._restore(section)
    signin_connection._pending.clear()
    with SessionLocal() as db:
        if row := db.get(SystemState, signin_connection.STATE_KEY):
            db.delete(row)
            db.commit()


@pytest.fixture()
def brevo(monkeypatch):
    state = {"sent": [], "status": 201, "body": {"messageId": "<1@x>"}}

    def handler(request):
        state["sent"].append(request)
        return httpx.Response(state["status"], json=state["body"])

    monkeypatch.setattr(mailer, "HTTP_TRANSPORT", httpx.MockTransport(handler))
    return state


def last_code(brevo) -> str:
    return json.loads(brevo["sent"][-1].content)["textContent"].split()[0]


def try_brevo(client, boss, destination=None, **values):
    return client.post(f"{URL}/test", headers=boss["headers"], json={
        "provider": "brevo", "values": BREVO | values, "destination": destination or boss["email"]})


def test_brevo_is_used_only_after_the_code_arrives_and_then_sends_sign_in_codes(client, boss, brevo):
    assert try_brevo(client, boss).status_code == 200
    request = brevo["sent"][-1]
    body = json.loads(request.content)
    assert str(request.url) == "https://api.brevo.com/v3/smtp/email"
    assert request.headers["api-key"] == BREVO["brevo_api_key"]
    assert body["sender"]["email"] == "codes@example.com" and body["to"] == [{"email": boss["email"]}]
    assert not settings.brevo_api_key and mailer.provider() == ""  # nothing is in use yet
    code = last_code(brevo)
    wrong = str((int(code) + 1) % 10**6).zfill(6)
    assert client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": wrong}).status_code == 400
    assert not settings.brevo_api_key

    done = client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": code, "require_verification": False})
    assert done.status_code == 200, done.text
    email = done.json()["sections"]["email"]
    assert email["ready"] and email["source"] == "app" and email["provider"] == "Brevo" and email["key_hint"] == "a1a1"
    assert BREVO["brevo_api_key"] not in done.text
    with SessionLocal() as db:
        assert BREVO["brevo_api_key"] not in db.get(SystemState, signin_connection.STATE_KEY).value
        assert db.get(User, boss["user"]["id"]).email_verified  # the code arrived at this address

    # the public sign-in page now offers email codes, and one signs a person in
    cfg = client.get("/api/auth/config").json()
    assert cfg["otp_channels"]["email"] and not cfg["email_dev_console"] and not cfg["verification_required"]
    ch = client.post("/api/auth/otp/send", json={"purpose": "login", "channel": "email", "destination": boss["email"]})
    signed_in = client.post("/api/auth/otp/verify",
                            json={"challenge_id": ch.json()["challenge_id"], "code": last_code(brevo)})
    assert signed_in.status_code == 200 and signed_in.json()["user"]["id"] == boss["user"]["id"]

    # it is still there after a restart, and removing it goes back to the server's own settings
    signin_connection._restore("email")
    assert mailer.provider() == ""
    with SessionLocal() as db:
        signin_connection.load(db)
    assert mailer.provider() == "brevo"
    off = client.delete(f"{URL}/email", headers=boss["headers"]).json()["sections"]["email"]
    assert not off["ready"] and mailer.provider() == ""


def test_refused_or_wrong_keys_are_explained_and_not_saved(client, boss, brevo):
    r = try_brevo(client, boss, brevo_api_key="xsmtpsib-" + "a1" * 32)
    assert r.status_code == 400 and "xkeysib-" in r.json()["detail"] and not brevo["sent"]
    brevo.update(status=401, body={"code": "unauthorized", "message": "Key not found"})
    r = try_brevo(client, boss)
    assert r.status_code == 400 and "Key not found" in r.json()["detail"]
    r = client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": "000000"})
    assert r.status_code == 400 and "Send a new test code" in r.json()["detail"]
    assert not settings.brevo_api_key


def test_five_wrong_codes_end_the_try(client, boss, brevo):
    try_brevo(client, boss)
    code = last_code(brevo)
    wrong = str((int(code) + 1) % 10**6).zfill(6)
    for _ in range(5):
        assert client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": wrong}).status_code == 400
    assert client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": code}).status_code == 400
    assert not settings.brevo_api_key


def test_requiring_confirmed_email_cannot_lock_the_administrator_out(client, boss, brevo):
    try_brevo(client, boss, destination="other@example.com")
    body = {"code": last_code(brevo), "require_verification": True}
    r = client.post(f"{URL}/confirm", headers=boss["headers"], json=body)
    assert r.status_code == 400 and boss["email"] in r.json()["detail"] and not settings.brevo_api_key
    try_brevo(client, boss)
    body["code"] = last_code(brevo)
    assert client.post(f"{URL}/confirm", headers=boss["headers"], json=body).json()["verification_required"] is True
    assert sign_in(client, boss["email"]).json()["access_token"]


def test_twilio_replaces_the_other_sms_sender(client, boss, monkeypatch):
    monkeypatch.setattr(settings, "msg91_auth_key", "old")
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(201, json={"sid": "SM1", "status": "queued"})

    monkeypatch.setattr(otp_delivery, "HTTP_TRANSPORT", httpx.MockTransport(handler))
    keys = {"twilio_account_sid": "AC" + "1" * 32, "twilio_auth_token": "t" * 32, "twilio_from_number": "+14155550100"}
    r = client.post(f"{URL}/test", headers=boss["headers"],
                    json={"provider": "twilio", "values": keys, "destination": "+919876543210"})
    assert r.status_code == 200 and f"/Accounts/{keys['twilio_account_sid']}/" in str(seen[0].url)
    code = dict(httpx.QueryParams(seen[0].content.decode()))["Body"].split()[0]
    r = client.post(f"{URL}/confirm", headers=boss["headers"], json={"code": code})
    assert r.json()["sections"]["sms"]["ready"] and otp_delivery.sms_provider() == "twilio"
    assert settings.msg91_auth_key == ""
    client.delete(f"{URL}/sms", headers=boss["headers"])
    assert settings.msg91_auth_key == "old" and otp_delivery.sms_provider() is None


@pytest.mark.parametrize(("answer", "saved", "says"), [
    ({"error": "invalid_grant"}, True, ""), ({"error": "invalid_client"}, False, "did not accept"),
    ({"error": "redirect_uri_mismatch"}, False, "/api/auth/oauth/google/callback")])
def test_google_keys_are_checked_with_google(client, boss, monkeypatch, answer, saved, says):
    def handler(request):
        form = dict(httpx.QueryParams(request.content.decode()))
        assert str(request.url) == oauth.TOKEN_URL and form["client_id"] == GOOGLE["google_client_id"]
        assert form["client_secret"] == GOOGLE["google_client_secret"]
        return httpx.Response(400, json=answer)

    monkeypatch.setattr(oauth, "TRANSPORT", httpx.MockTransport(handler))
    r = client.put(f"{URL}/google", headers=boss["headers"], json={"values": GOOGLE})
    assert (r.status_code == 200) is saved and says in r.text
    assert client.get("/api/auth/config").json()["google_enabled"] is saved


def test_gmail_is_not_offered_on_an_online_server(client, boss, monkeypatch):
    monkeypatch.setattr(pcinfo, "hosted", lambda: True)
    assert client.get(URL, headers=boss["headers"]).json()["gmail_possible"] is False
    r = client.post(f"{URL}/test", headers=boss["headers"], json={
        "provider": "gmail", "values": {"smtp_from": "me@gmail.com", "smtp_password": "abcd efgh ijkl mnop"},
        "destination": boss["email"]})
    assert r.status_code == 400 and "Brevo" in r.json()["detail"]


def test_only_the_super_admin_may_change_sign_in(client, boss):
    u = make_user(client)
    with SessionLocal() as db:
        db.get(User, u["user"]["id"]).role = "admin"
        db.commit()
    assert client.get(URL, headers=u["headers"]).status_code == 403
    assert client.delete(f"{URL}/google", headers=u["headers"]).status_code == 403
