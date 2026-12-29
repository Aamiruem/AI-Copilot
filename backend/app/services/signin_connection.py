"""Connect the sign-in options (email, SMS and WhatsApp codes, Google) from inside the app, without server files.

A Super Admin pastes a provider's keys on the Admin page. For codes, one real code is sent with those keys and typed
back; only then are the keys stored encrypted and used, at once and with no restart. Google's keys are checked with
Google. What is saved here wins over the server's environment; removing it returns to the environment's values. Keys
never go back to the browser, a log or the audit trail.
"""
from __future__ import annotations

import hmac
import logging
import re
import secrets
import time
from dataclasses import dataclass, field

import httpx
from sqlalchemy.orm import Session

from ..config import settings
from ..jarvis import pcinfo
from ..models import SystemState, User, dumps, iso, loads, now_utc
from ..security import oauth, otp
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from . import otp_delivery

log = logging.getLogger("copilot.signin")
STATE_KEY = "signin_connection"
PENDING_SECONDS = 600
MAX_TRIES = 5

# every setting a section owns: connecting one provider clears what belongs to the section's other providers
SECTIONS: dict[str, tuple[str, ...]] = {
    "email": ("email_otp_provider", "brevo_api_key", "smtp_host", "smtp_port", "smtp_use_tls", "smtp_user",
              "smtp_password", "smtp_from", "require_verification"),
    "sms": ("sms_provider", "twilio_account_sid", "twilio_auth_token", "twilio_from_number",
            "twilio_messaging_service_sid", "msg91_auth_key", "msg91_otp_template_id"),
    "whatsapp": ("whatsapp_token", "whatsapp_phone_number_id", "whatsapp_otp_template", "whatsapp_template_language"),
    "google": ("google_client_id", "google_client_secret"),
}


class SetupError(Exception):
    """Safe to show to the administrator."""


@dataclass(frozen=True)
class Provider:
    section: str
    name: str
    fields: dict[str, tuple[str, str]]  # setting -> (pattern the value must match, what to say when it does not)
    fixed: dict[str, object] = field(default_factory=dict)


ADDRESS = (r"[^@\s<>,;]+@[^@\s<>,;]+\.[A-Za-z]{2,}", "Enter the email address the codes are sent from.")
PROVIDERS = {
    "brevo": Provider("email", "Brevo", {
        "brevo_api_key": (r"xkeysib-[A-Za-z0-9\-]{20,200}", "That is not a Brevo API key. It starts with xkeysib-. (The "
                          "SMTP key starts with xsmtpsib- and does not work here.)"),
        "smtp_from": ADDRESS}, {"email_otp_provider": "auto"}),
    "gmail": Provider("email", "Gmail", {
        "smtp_from": ADDRESS,
        "smtp_password": (r"[A-Za-z]{16}", "That is not a Google app password. It has 16 letters. Your normal Google "
                          "password does not work here.")},
        {"email_otp_provider": "auto", "smtp_host": "smtp.gmail.com", "smtp_port": 587, "smtp_use_tls": True}),
    "twilio": Provider("sms", "Twilio", {
        "twilio_account_sid": (r"AC[0-9a-fA-F]{32}", "The Account SID starts with AC and has 34 characters."),
        "twilio_auth_token": (r"[A-Za-z0-9]{20,64}", "Copy the whole Auth Token from the Twilio console."),
        "twilio_from_number": (r"\+[1-9]\d{7,14}", "Enter your Twilio number with its country code, like +14155550100.")},
        {"sms_provider": "twilio"}),
    "msg91": Provider("sms", "MSG91", {
        "msg91_auth_key": (r"[A-Za-z0-9]{10,100}", "Copy the whole auth key from MSG91."),
        "msg91_otp_template_id": (r"[A-Za-z0-9]{6,60}", "Copy the ID of your approved OTP template from MSG91.")},
        {"sms_provider": "msg91"}),
    "whatsapp": Provider("whatsapp", "WhatsApp Business", {
        "whatsapp_token": (r"[A-Za-z0-9]{40,600}", "Copy the whole access token of your System User from Meta."),
        "whatsapp_phone_number_id": (r"\d{6,30}", "The phone number ID has only digits. It is not the phone number."),
        "whatsapp_otp_template": (r"[a-z0-9_]{1,512}", "Enter the template's name, like login_code."),
        "whatsapp_template_language": (r"[a-z]{2,3}(_[A-Z]{2})?", "Enter the template's language, like en_US.")}),
    "google": Provider("google", "Google", {
        "google_client_id": (r"[\w\-]+\.apps\.googleusercontent\.com",
                             "The client ID ends with .apps.googleusercontent.com."),
        "google_client_secret": (r"[\w\-]{16,100}", "Copy the whole client secret from Google.")}),
}


@dataclass
class Pending:
    provider: str
    values: dict[str, object]
    destination: str
    code: str
    expires: float
    tries: int = 0


_environment: dict[str, dict[str, object]] = {}  # section -> the server's own values while the app's are in use
_pending: dict[str, Pending] = {}  # user id -> keys waiting for their code; memory only, gone after ten minutes


# ----------------------------------------------------------------- applying
def _values(provider: Provider, given: dict[str, str]) -> dict[str, object]:
    """The complete settings of the provider's section, or SetupError for the first wrong field."""
    values: dict[str, object] = {}
    for name in SECTIONS[provider.section]:
        if name not in {"smtp_port", "smtp_use_tls", "require_verification"}:
            values[name] = ""
    for name, (pattern, problem) in provider.fields.items():
        value = given.get(name, "").strip()
        if name == "smtp_password":
            value = "".join(value.split())  # Google shows it in four groups
        if not re.fullmatch(pattern, value, re.ASCII):
            raise SetupError(problem)
        values[name] = value
    values |= provider.fixed
    if provider.fixed.get("smtp_host"):
        values["smtp_user"] = values["smtp_from"]
    return values


def _apply(section: str, values: dict[str, object]) -> None:
    current = _environment.setdefault(section, {f: getattr(settings, f) for f in SECTIONS[section]})
    for name, original in current.items():  # a setting the saved connection does not know keeps the server's value
        setattr(settings, name, values.get(name, original))


def _restore(section: str) -> None:
    for name, value in _environment.pop(section, {}).items():
        setattr(settings, name, value)


def _saved(db: Session) -> dict:
    row = db.get(SystemState, STATE_KEY)
    return loads(row.value, {}) if row else {}


def _store(db: Session, data: dict, actor: str) -> None:
    row = db.get(SystemState, STATE_KEY) or SystemState(key=STATE_KEY)
    row.value, row.updated_by, row.updated_at = dumps(data), actor, now_utc()
    db.add(row)
    db.commit()


def _save(db: Session, key: str, values: dict[str, object], actor: str) -> None:
    provider = PROVIDERS[key]
    secret = str(values[next(n for n in provider.fields if n not in {"smtp_from", "google_client_id"})])
    data = _saved(db)
    data[provider.section] = {"provider": key, "secret": encrypt_map(values), "hint": secret[-4:], "by": actor,
                              "sender": values.get("smtp_from") or values.get("twilio_from_number") or "",
                              "at": iso(now_utc())}
    _store(db, data, actor)
    _apply(provider.section, values)


def load(db: Session) -> None:
    """At startup: use what was connected in the app."""
    for section, saved in _saved(db).items():
        if section not in SECTIONS:
            continue
        try:
            _apply(section, decrypt_map(saved["secret"]))
        except (SecretsError, KeyError) as exc:
            log.warning("The %s sign-in keys saved in the app cannot be used (%s); connect them again.", section, exc)


# ------------------------------------------------------------------- status
def status(db: Session) -> dict:
    """What the Admin page shows: never a key, only its last four characters."""
    saved, live = _saved(db), otp_delivery.channels()
    live["google"] = "google" if oauth.google_enabled() else None
    out = {}
    for section in SECTIONS:
        mine = saved.get(section, {})
        in_use = section in _environment
        ready = bool(live[section]) and live[section] != "console"
        out[section] = {
            "ready": ready, "source": "app" if in_use else ("server" if ready else ""),
            "needs_reconnect": bool(mine) and not in_use,
            "provider": PROVIDERS[mine["provider"]].name if in_use else (live[section] if ready else ""),
            "key_hint": mine.get("hint", "") if in_use else "", "sender": mine.get("sender", "") if in_use else "",
            "updated_by": mine.get("by", "") if in_use else "", "updated_at": mine.get("at") if in_use else None}
    return {"sections": out, "verification_required": otp.verification_required(), "gmail_possible": not pcinfo.hosted(),
            "google_redirect_uri": oauth.redirect_uri(), "google_origins": settings.cors_origin_list}


# -------------------------------------------------------------- codes: try, then save
async def start(user: User, key: str, given: dict[str, str], destination: str) -> dict:
    """Send one real code with these keys. Nothing is saved yet."""
    provider = PROVIDERS.get(key)
    if provider is None or provider.section == "google":
        raise SetupError("Unknown code sender.")
    if key == "gmail" and pcinfo.hosted():
        raise SetupError("This online server cannot reach Gmail's mail port. Use Brevo here.")
    values = _values(provider, given)
    try:
        destination = otp.normalize(provider.section, destination)
    except otp.OtpError as exc:
        raise SetupError(str(exc)) from exc
    code = "".join(secrets.choice("0123456789") for _ in range(6))
    try:
        await otp_delivery.send(provider.section, destination, code, "login", settings.model_copy(update=values))
    except otp_delivery.DeliveryError as exc:
        raise SetupError(f"Nothing was saved. {exc}") from exc
    _pending[user.id] = Pending(key, values, destination, code, time.monotonic() + PENDING_SECONDS)
    return {"sent_to": destination, "expires_in": PENDING_SECONDS, "provider": provider.name}


def confirm(db: Session, user: User, code: str, require_verification: bool | None) -> str:
    """Save the waiting keys when the code that arrived is typed back. Returns the provider's name."""
    waiting = _pending.get(user.id)
    if waiting is None or waiting.expires < time.monotonic():
        _pending.pop(user.id, None)
        raise SetupError("This code is no longer valid. Send a new test code.")
    if not hmac.compare_digest(waiting.code, code.strip()):
        waiting.tries += 1
        if waiting.tries >= MAX_TRIES:
            _pending.pop(user.id, None)
            raise SetupError("Too many wrong codes. Send a new test code.")
        raise SetupError("That is not the code that was sent. Check the newest message.")
    provider, values = PROVIDERS[waiting.provider], dict(waiting.values)
    if provider.section == "email":
        own = waiting.destination == user.email
        required = otp.verification_required() if require_verification is None else require_verification
        if required and not (own or user.email_verified):
            # otherwise this administrator would be asked for a code at an address nobody has shown to work
            raise SetupError("To ask everyone for a confirmed email, first send the test code to your own sign-in "
                             f"address ({user.email}).")
        values["require_verification"] = "true" if required else "false"
        if own:
            user.email_verified = True  # the code arrived there
    _save(db, waiting.provider, values, user.email)
    _pending.pop(user.id, None)
    return provider.name


# ------------------------------------------------------------------- Google
async def connect_google(db: Session, user: User, given: dict[str, str]) -> None:
    """Ask Google whether this client exists and its secret is right, then save it."""
    values = _values(PROVIDERS["google"], given)
    try:
        async with httpx.AsyncClient(timeout=15, transport=oauth.TRANSPORT) as client:
            res = await client.post(oauth.TOKEN_URL, data={
                "client_id": values["google_client_id"], "client_secret": values["google_client_secret"],
                "code": "autopilot-setup-check", "grant_type": "authorization_code",
                "redirect_uri": oauth.redirect_uri()})
        answer = res.json()
        problem = answer.get("error", "") if isinstance(answer, dict) else ""
    except (httpx.HTTPError, ValueError) as exc:
        raise SetupError("Google did not answer just now. Nothing was saved; try again in a minute.") from exc
    if problem == "redirect_uri_mismatch":
        raise SetupError(f"Add this address to the client's Authorized redirect URIs in Google: {oauth.redirect_uri()}")
    if problem != "invalid_grant":  # the made-up code is refused only after the client itself was accepted
        raise SetupError("Google did not accept this client ID and secret. Copy both again from the same client.")
    _save(db, "google", values, user.email)


def disconnect(db: Session, section: str, actor: str) -> None:
    data = _saved(db)
    if data.pop(section, None) is not None:
        _store(db, data, actor)
    _restore(section)
