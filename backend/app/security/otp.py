"""One-time codes: secure generation, HMAC storage, expiry, resend cooldown, attempt limits, rate limits.

Codes come from `secrets` (CSPRNG). Only HMAC-SHA256(server key, challenge id + code) is stored, compared
in constant time. A challenge allows OTP_MAX_ATTEMPTS wrong guesses in total (resending does not reset
the count), and each destination gets at most OTP_MAX_SENDS_PER_HOUR codes.

For sign-in and password reset the response never reveals whether an account exists: unknown
destinations get an identical-looking challenge that sends nothing and can never be verified.
"""
import hashlib
import hmac
import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import settings
from ..models import OtpChallenge, User, now_utc
from ..services import otp_delivery
from ..services.audit import record

E164 = re.compile(r"^\+[1-9]\d{7,14}$")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")
MAX_SENDS_PER_CHALLENGE = 5
ENUMERATION_SAFE = {"login", "reset_password"}
CHANNEL_WORDS = {"email": "by email", "sms": "by SMS", "whatsapp": "on WhatsApp"}


class OtpError(Exception):
    def __init__(self, message: str, http_status: int = 400, retry_after: int | None = None):
        super().__init__(message)
        self.http_status = http_status
        self.retry_after = retry_after


# ------------------------------------------------------------ destinations
def normalize_email(raw: str) -> str:
    email = raw.strip().lower()
    if not EMAIL.match(email) or len(email) > 320:
        raise OtpError("Enter a valid email address.", 422)
    return email


def normalize_phone(raw: str) -> str:
    phone = re.sub(r"[\s\-().]", "", raw.strip())
    if phone.startswith("00"):
        phone = "+" + phone[2:]
    if not phone.startswith("+") and settings.default_country_code and phone.isdigit():
        phone = settings.default_country_code + phone.lstrip("0")
    if not E164.match(phone):
        raise OtpError("Enter the mobile number in international format, e.g. +919876543210.", 422)
    return phone


def normalize(channel: str, raw: str) -> str:
    return normalize_email(raw) if channel == "email" else normalize_phone(raw)


def mask(destination: str) -> str:
    if "@" in destination:
        name, domain = destination.split("@", 1)
        return f"{name[:1]}{'•' * max(2, min(6, len(name) - 1))}@{domain}"
    return f"{destination[:3]}{'•' * max(3, len(destination) - 6)}{destination[-3:]}"


# ------------------------------------------------------------------ codes
def _key() -> bytes:
    material = settings.secrets_key or settings.jwt_secret
    # internal key-derivation constant (pre-rename); changing it would invalidate codes already sent
    return hashlib.sha256(b"aamir-ai/otp/v1:" + material.encode()).digest()


def _hash(challenge_id: str, code: str) -> str:
    return hmac.new(_key(), f"{challenge_id}:{code}".encode(), hashlib.sha256).hexdigest()


def _new_code() -> str:
    return "".join(secrets.choice("0123456789") for _ in range(max(4, min(10, settings.otp_length))))


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _expired(ch: OtpChallenge) -> bool:
    return _aware(ch.expires_at) <= datetime.now(UTC)


def _resend_in(ch: OtpChallenge) -> int:
    elapsed = (datetime.now(UTC) - _aware(ch.last_sent_at)).total_seconds()
    return max(0, int(settings.otp_resend_seconds - elapsed))


def _sends_last_hour(db: Session, destination: str) -> int:
    since = datetime.now(UTC) - timedelta(hours=1)
    rows = db.query(OtpChallenge.sends, OtpChallenge.last_sent_at).filter(
        OtpChallenge.destination == destination, OtpChallenge.created_at >= since - timedelta(hours=1)).all()
    return sum(sends for sends, last in rows if _aware(last) >= since)


def public(ch: OtpChallenge, *, note: str = "") -> dict:
    purpose_safe = ch.purpose in ENUMERATION_SAFE
    where = f"{mask(ch.destination)} {CHANNEL_WORDS[ch.channel]}"
    if purpose_safe:
        message = f"If an account exists for {mask(ch.destination)}, we sent a code {CHANNEL_WORDS[ch.channel]}."
    elif ch.delivery_status == "console":
        message = "Development mode: no email server is configured, so the code was written to the backend log."
    else:
        message = f"We sent a {settings.otp_length}-digit code to {where}."
    if purpose_safe and otp_delivery.email_provider() == "console" and ch.channel == "email":
        message += " (Development mode: codes are written to the backend log.)"
    return {"challenge_id": ch.id, "purpose": ch.purpose, "channel": ch.channel, "destination": mask(ch.destination),
            "expires_in": max(0, int((_aware(ch.expires_at) - datetime.now(UTC)).total_seconds())),
            "resend_in": _resend_in(ch), "attempts_left": max(0, settings.otp_max_attempts - ch.attempts),
            "code_length": settings.otp_length, "message": message + (f" {note}" if note else "")}


# -------------------------------------------------------------- lifecycle
async def _deliver(db: Session, ch: OtpChallenge, code: str) -> None:
    if ch.user_id is None:  # unknown account: send nothing, look identical
        ch.delivery_status, ch.provider = "suppressed", ""
        db.commit()
        return
    try:
        result = await otp_delivery.send(ch.channel, ch.destination, code, ch.purpose)
    except otp_delivery.DeliveryError as exc:
        ch.delivery_status, ch.provider_error = "failed", str(exc)[:1000]
        db.commit()
        record(db, "otp.delivery_failed", f"challenge={ch.id}; channel={ch.channel}; error={str(exc)[:200]}",
               actor="system", user_id=ch.user_id)
        raise OtpError(f"Could not send the code: {exc}", 502) from exc
    ch.delivery_status, ch.provider, ch.provider_message_id = result.status, result.provider, result.message_id
    ch.provider_error = ""
    db.commit()
    record(db, "otp.sent", f"challenge={ch.id}; purpose={ch.purpose}; channel={ch.channel}; provider={result.provider}",
           actor="system", user_id=ch.user_id)


def channel_available(channel: str) -> bool:
    return bool(otp_delivery.channels().get(channel))


async def issue(db: Session, *, purpose: str, channel: str, destination: str, user: User | None,
                ip: str = "") -> OtpChallenge:
    """Create (or reuse, inside the cooldown) a challenge and deliver a fresh code."""
    if not channel_available(channel):
        raise OtpError(f"{channel.upper() if channel != 'whatsapp' else 'WhatsApp'} codes are not available on this "
                       "server.", 400)
    user_id = user.id if user else None
    active = (db.query(OtpChallenge)
              .filter(OtpChallenge.purpose == purpose, OtpChallenge.channel == channel,
                      OtpChallenge.destination == destination, OtpChallenge.consumed_at.is_(None))
              .order_by(OtpChallenge.created_at.desc()).first())
    if active and active.user_id == user_id and not _expired(active) and _resend_in(active) > 0 \
            and active.delivery_status != "failed" and active.attempts < settings.otp_max_attempts:
        return active  # a code was just sent: don't send another, show the countdown
    if _sends_last_hour(db, destination) >= settings.otp_max_sends_per_hour:
        raise OtpError("Too many codes were requested for this address. Try again in an hour.", 429, 3600)
    # one valid code per destination and purpose: invalidate older ones
    db.query(OtpChallenge).filter(OtpChallenge.purpose == purpose, OtpChallenge.destination == destination,
                                  OtpChallenge.consumed_at.is_(None)).update({"consumed_at": now_utc()})
    code = _new_code()
    ch = OtpChallenge(user_id=user_id, purpose=purpose, channel=channel, destination=destination, code_hash="",
                      expires_at=datetime.now(UTC) + timedelta(seconds=settings.otp_ttl_seconds), ip=ip[:64])
    db.add(ch)
    db.flush()
    ch.code_hash = _hash(ch.id, code) if user_id else secrets.token_hex(32)  # unknown account: unverifiable
    db.commit()
    await _deliver(db, ch, code)
    return ch


async def resend(db: Session, challenge_id: str) -> OtpChallenge:
    ch = db.get(OtpChallenge, challenge_id)
    if ch is None or ch.consumed_at is not None:
        raise OtpError("This code request is no longer valid. Start again.", 410)
    if (wait := _resend_in(ch)) > 0:
        raise OtpError(f"Please wait {wait}s before requesting another code.", 429, wait)
    if ch.attempts >= settings.otp_max_attempts:
        raise OtpError("Too many incorrect attempts. Start again.", 429)
    if ch.sends >= MAX_SENDS_PER_CHALLENGE or _sends_last_hour(db, ch.destination) >= settings.otp_max_sends_per_hour:
        raise OtpError("Too many codes were requested for this address. Try again in an hour.", 429, 3600)
    code = _new_code()
    ch.code_hash = _hash(ch.id, code) if ch.user_id else secrets.token_hex(32)
    ch.expires_at = datetime.now(UTC) + timedelta(seconds=settings.otp_ttl_seconds)
    ch.sends += 1
    ch.last_sent_at = now_utc()
    db.commit()
    await _deliver(db, ch, code)
    return ch


def verify(db: Session, challenge_id: str, code: str) -> OtpChallenge:
    """Consume the challenge if the code is right; otherwise count the attempt. Raises OtpError."""
    ch = db.get(OtpChallenge, challenge_id)
    if ch is None:
        raise OtpError("This code request was not found. Start again.", 404)
    if ch.consumed_at is not None:
        raise OtpError("This code was already used or replaced by a newer one.", 410)
    if ch.attempts >= settings.otp_max_attempts:
        raise OtpError("Too many incorrect attempts. Request a new code.", 429)
    if _expired(ch):
        raise OtpError("This code has expired. Request a new one.", 410)
    if not hmac.compare_digest(ch.code_hash, _hash(ch.id, code.strip())):
        ch.attempts += 1
        db.commit()
        left = settings.otp_max_attempts - ch.attempts
        record(db, "otp.failed", f"challenge={ch.id}; attempts={ch.attempts}", actor="anonymous", user_id=ch.user_id)
        if left <= 0:
            raise OtpError("Too many incorrect attempts. Request a new code.", 429)
        raise OtpError(f"Incorrect code. {left} attempt{'s' if left != 1 else ''} left.", 400)
    ch.consumed_at = now_utc()
    db.commit()
    record(db, "otp.verified", f"challenge={ch.id}; purpose={ch.purpose}; channel={ch.channel}", actor="user",
           user_id=ch.user_id)
    return ch


def verification_required() -> bool:
    mode = settings.require_verification.lower()
    if mode == "true":
        return True
    if mode == "false":
        return False
    return otp_delivery.email_provider() is not None


def stats(db: Session, days: int = 7) -> dict:
    since = datetime.now(UTC) - timedelta(days=days)
    rows = (db.query(OtpChallenge.channel, OtpChallenge.delivery_status, func.count(OtpChallenge.id))
            .filter(OtpChallenge.created_at >= since).group_by(OtpChallenge.channel, OtpChallenge.delivery_status).all())
    out: dict[str, dict[str, int]] = {}
    for channel, status, n in rows:
        out.setdefault(channel, {})[status] = n
    return out
