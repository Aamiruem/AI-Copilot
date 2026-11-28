"""Provider callbacks for OTP delivery status. Every request is signature-verified before it is trusted.

Twilio: X-Twilio-Signature = base64(HMAC-SHA1(auth token, full URL + sorted POST params)).
Meta (WhatsApp Cloud API): GET subscription handshake with WHATSAPP_VERIFY_TOKEN; POST bodies signed with
X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body).
"""
import base64
import hashlib
import hmac
import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import OtpChallenge

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])
log = logging.getLogger("copilot.webhooks")
STATUS_ORDER = ["queued", "accepted", "sending", "sent", "delivered", "read"]
FAILED = {"failed", "undelivered"}


def _apply_status(db: Session, message_id: str, status: str, error: str = "") -> bool:
    if not message_id:
        return False
    ch = db.query(OtpChallenge).filter(OtpChallenge.provider_message_id == message_id).first()
    if ch is None:
        return False
    status = "failed" if status in FAILED else status
    # statuses can arrive out of order: never move backwards (except to failed)
    if status != "failed" and ch.delivery_status in STATUS_ORDER and status in STATUS_ORDER \
            and STATUS_ORDER.index(status) < STATUS_ORDER.index(ch.delivery_status):
        return True
    ch.delivery_status = status
    if error:
        ch.provider_error = error[:1000]
    db.commit()
    return True


def twilio_signature(url: str, params: dict[str, str], token: str) -> str:
    payload = url + "".join(f"{k}{params[k]}" for k in sorted(params))
    return base64.b64encode(hmac.new(token.encode(), payload.encode(), hashlib.sha1).digest()).decode()


@router.post("/twilio/status")
async def twilio_status(request: Request, db: Session = Depends(get_db)):
    if not (settings.twilio_auth_token and settings.public_api_url):
        raise HTTPException(404, "Not configured")
    params = {k: str(v) for k, v in (await request.form()).items()}
    url = settings.public_api_url.rstrip("/") + "/api/webhooks/twilio/status"
    expected = twilio_signature(url, params, settings.twilio_auth_token)
    if not hmac.compare_digest(expected, request.headers.get("X-Twilio-Signature", "")):
        raise HTTPException(403, "Invalid signature")
    error = f"Twilio error {params['ErrorCode']}" if params.get("ErrorCode") else ""
    _apply_status(db, params.get("MessageSid", ""), params.get("MessageStatus", ""), error)
    return PlainTextResponse("", status_code=204)


@router.get("/whatsapp")
def whatsapp_verify(mode: str = Query(alias="hub.mode", default=""), token: str = Query(alias="hub.verify_token",
                    default=""), challenge: str = Query(alias="hub.challenge", default="")):
    if not settings.whatsapp_verify_token or mode != "subscribe" or not hmac.compare_digest(
            token, settings.whatsapp_verify_token):
        raise HTTPException(403, "Verification failed")
    return PlainTextResponse(challenge)


@router.post("/whatsapp")
async def whatsapp_events(request: Request, db: Session = Depends(get_db)):
    if not settings.whatsapp_app_secret:
        raise HTTPException(404, "Not configured")
    body = await request.body()
    expected = "sha256=" + hmac.new(settings.whatsapp_app_secret.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get("X-Hub-Signature-256", "")):
        raise HTTPException(403, "Invalid signature")
    try:
        data = json.loads(body)
    except ValueError as exc:
        raise HTTPException(400, "Invalid JSON") from exc
    updated = 0
    for entry in data.get("entry", []):
        for change in entry.get("changes", []):
            for st in change.get("value", {}).get("statuses", []):
                errors = st.get("errors") or []
                err = f"WhatsApp error {errors[0].get('code')}: {errors[0].get('title', '')}" if errors else ""
                updated += _apply_status(db, st.get("id", ""), st.get("status", ""), err)
    return {"updated": updated}
