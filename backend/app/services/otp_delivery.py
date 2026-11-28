"""Delivery of one-time codes by email (SMTP), SMS (Twilio or MSG91) and WhatsApp (Meta Cloud API).

Every provider reports its real outcome: a failure raises DeliveryError with the provider's message and
is never shown to the user as success. The development-only "console" email provider writes the code to
the server log (clearly labelled) so a local install works before SMTP is set up; it is refused in production.
"""
import asyncio
import logging
from dataclasses import dataclass

import httpx

from ..config import settings
from . import mailer

log = logging.getLogger("copilot.otp")
TIMEOUT = 15.0
HTTP_TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests inject httpx.MockTransport here
TWILIO_API = "https://api.twilio.com/2010-04-01"
MSG91_API = "https://control.msg91.com/api/v5/otp"
GRAPH_API = "https://graph.facebook.com"


class DeliveryError(Exception):
    pass


@dataclass
class Delivery:
    provider: str
    status: str  # sent | queued | accepted | console
    message_id: str = ""


# ---------------------------------------------------------------- channels
def email_provider() -> str | None:
    choice = settings.email_otp_provider
    dev = settings.environment != "production"
    if choice == "none":
        return None
    if choice == "smtp":
        return "smtp" if mailer.configured() else None
    if choice == "console":
        return "console" if dev else None
    return "smtp" if mailer.configured() else ("console" if dev else None)


def sms_provider() -> str | None:
    if settings.sms_provider == "twilio" and settings.twilio_account_sid and settings.twilio_auth_token and (
            settings.twilio_from_number or settings.twilio_messaging_service_sid):
        return "twilio"
    if settings.sms_provider == "msg91" and settings.msg91_auth_key and settings.msg91_otp_template_id:
        return "msg91"
    return None


def whatsapp_provider() -> str | None:
    if settings.whatsapp_token and settings.whatsapp_phone_number_id and settings.whatsapp_otp_template:
        return "whatsapp_cloud"
    return None


def channels() -> dict[str, str | None]:
    return {"email": email_provider(), "sms": sms_provider(), "whatsapp": whatsapp_provider()}


# ----------------------------------------------------------------- content
PURPOSE_TEXT = {
    "verify_email": "verify your email",
    "login": "sign in",
    "reset_password": "reset your password",
    "verify_phone": "verify your phone number",
}


def message_text(code: str, purpose: str) -> str:
    minutes = max(1, settings.otp_ttl_seconds // 60)
    return (f"{code} is your {settings.app_name} code to {PURPOSE_TEXT.get(purpose, 'continue')}. "
            f"It expires in {minutes} minutes. Never share it with anyone.")


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT, transport=HTTP_TRANSPORT)


def _status_callback(path: str) -> str:
    base = settings.public_api_url.rstrip("/")
    return f"{base}{path}" if base.startswith("https://") else ""


# --------------------------------------------------------------- providers
async def _email(destination: str, code: str, purpose: str) -> Delivery:
    provider = email_provider()
    if provider == "console":
        log.warning("DEV ONLY (no SMTP configured) - one-time code for %s [%s]: %s", destination, purpose, code)
        return Delivery("console", "console")
    if provider != "smtp":
        raise DeliveryError("Email delivery is not configured (set SMTP_HOST, SMTP_FROM, SMTP_USER, SMTP_PASSWORD).")
    subject = f"Your {settings.app_name} code: {code}"
    try:
        await asyncio.to_thread(mailer.send, [destination], subject, message_text(code, purpose))
    except mailer.MailError as exc:
        raise DeliveryError(str(exc)) from exc
    return Delivery("smtp", "sent")


async def _twilio(destination: str, code: str, purpose: str) -> Delivery:
    data = {"To": destination, "Body": message_text(code, purpose)}
    if settings.twilio_messaging_service_sid:
        data["MessagingServiceSid"] = settings.twilio_messaging_service_sid
    else:
        data["From"] = settings.twilio_from_number
    if callback := _status_callback("/api/webhooks/twilio/status"):
        data["StatusCallback"] = callback
    url = f"{TWILIO_API}/Accounts/{settings.twilio_account_sid}/Messages.json"
    try:
        async with _client() as client:
            res = await client.post(url, data=data, auth=(settings.twilio_account_sid, settings.twilio_auth_token))
    except httpx.HTTPError as exc:
        raise DeliveryError(f"Twilio unreachable: {type(exc).__name__}") from exc
    body = _json(res)
    if res.status_code >= 400:
        raise DeliveryError(f"Twilio error {body.get('code', res.status_code)}: {body.get('message', res.text[:200])}")
    return Delivery("twilio", body.get("status", "queued"), body.get("sid", ""))


async def _msg91(destination: str, code: str, purpose: str) -> Delivery:
    params = {"template_id": settings.msg91_otp_template_id, "mobile": destination.lstrip("+"), "otp": code,
              "otp_expiry": max(1, settings.otp_ttl_seconds // 60)}
    try:
        async with _client() as client:
            res = await client.post(MSG91_API, params=params, headers={"authkey": settings.msg91_auth_key})
    except httpx.HTTPError as exc:
        raise DeliveryError(f"MSG91 unreachable: {type(exc).__name__}") from exc
    body = _json(res)
    if res.status_code >= 400 or body.get("type") != "success":
        raise DeliveryError(f"MSG91 error: {body.get('message', res.text[:200])}")
    return Delivery("msg91", "sent", str(body.get("request_id", "")))


async def _whatsapp(destination: str, code: str, purpose: str) -> Delivery:
    components = [{"type": "body", "parameters": [{"type": "text", "text": code}]}]
    if settings.whatsapp_otp_copy_button:
        components.append({"type": "button", "sub_type": "url", "index": "0",
                           "parameters": [{"type": "text", "text": code}]})
    payload = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": destination.lstrip("+"),
               "type": "template",
               "template": {"name": settings.whatsapp_otp_template,
                            "language": {"code": settings.whatsapp_template_language}, "components": components}}
    url = f"{GRAPH_API}/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    try:
        async with _client() as client:
            res = await client.post(url, json=payload, headers={"Authorization": f"Bearer {settings.whatsapp_token}"})
    except httpx.HTTPError as exc:
        raise DeliveryError(f"WhatsApp API unreachable: {type(exc).__name__}") from exc
    body = _json(res)
    if res.status_code >= 400:
        err = body.get("error", {})
        raise DeliveryError(f"WhatsApp error {err.get('code', res.status_code)}: {err.get('message', res.text[:200])}")
    messages = body.get("messages") or [{}]
    return Delivery("whatsapp_cloud", messages[0].get("message_status", "accepted"), messages[0].get("id", ""))


def _json(res: httpx.Response) -> dict:
    try:
        data = res.json()
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}


async def send(channel: str, destination: str, code: str, purpose: str) -> Delivery:
    if channel == "email":
        return await _email(destination, code, purpose)
    if channel == "sms":
        provider = sms_provider()
        if provider == "twilio":
            return await _twilio(destination, code, purpose)
        if provider == "msg91":
            return await _msg91(destination, code, purpose)
        raise DeliveryError("SMS is not configured (set SMS_PROVIDER and its credentials).")
    if channel == "whatsapp":
        if whatsapp_provider():
            return await _whatsapp(destination, code, purpose)
        raise DeliveryError("WhatsApp is not configured (set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, "
                            "WHATSAPP_OTP_TEMPLATE).")
    raise DeliveryError(f"Unknown channel '{channel}'.")
