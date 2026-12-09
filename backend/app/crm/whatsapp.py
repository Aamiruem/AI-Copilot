"""WhatsApp Business Platform (Meta Cloud API): send text inside the 24-hour customer-service window, send approved
templates outside it, and parse webhook payloads. Without WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID the inbox runs
in a clearly labelled sandbox: nothing is sent, and every such message is stored with status "sandbox"."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx

from ..config import settings

GRAPH_API = "https://graph.facebook.com"
WINDOW = timedelta(hours=24)


class WhatsAppError(Exception):
    pass


def configured() -> bool:
    return bool(settings.whatsapp_token and settings.whatsapp_phone_number_id)


def status() -> dict:
    live = configured()
    return {"mode": "live" if live else "sandbox", "configured": live,
            "phone_number_id": settings.whatsapp_phone_number_id if live else "",
            "webhook_verified": bool(settings.whatsapp_verify_token and settings.whatsapp_app_secret),
            "webhook_url": (settings.public_api_url.rstrip("/") + "/api/webhooks/whatsapp")
            if settings.public_api_url else "",
            "detail": ("Connected to the WhatsApp Cloud API." if live else
                       "Sandbox: set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID (and WHATSAPP_APP_SECRET + "
                       "WHATSAPP_VERIFY_TOKEN for incoming messages). Nothing is sent until then.")}


def window_open(last_inbound_at: datetime | None, now: datetime | None = None) -> bool:
    """Free-form replies are allowed only within 24 hours of the customer's last message (Meta policy)."""
    if last_inbound_at is None:
        return False
    last = last_inbound_at if last_inbound_at.tzinfo else last_inbound_at.replace(tzinfo=UTC)
    return (now or datetime.now(UTC)) - last < WINDOW


async def _post(payload: dict) -> str:
    url = f"{GRAPH_API}/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            res = await client.post(url, json=payload, headers={"Authorization": f"Bearer {settings.whatsapp_token}"})
    except httpx.HTTPError as exc:
        raise WhatsAppError(f"WhatsApp API unreachable: {type(exc).__name__}") from exc
    data = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
    if res.status_code >= 400:
        err = data.get("error", {}) if isinstance(data, dict) else {}
        raise WhatsAppError(f"WhatsApp error {err.get('code', res.status_code)}: {err.get('message', res.text[:200])}")
    messages = data.get("messages") or [{}]
    return messages[0].get("id", "")


async def send_text(to: str, body: str) -> str:
    return await _post({"messaging_product": "whatsapp", "recipient_type": "individual", "to": to.lstrip("+"),
                        "type": "text", "text": {"preview_url": False, "body": body[:4096]}})


async def send_template(to: str, name: str, language: str = "en", params: list[str] | None = None) -> str:
    components = [{"type": "body", "parameters": [{"type": "text", "text": p[:1000]} for p in params]}] if params \
        else []
    return await _post({"messaging_product": "whatsapp", "to": to.lstrip("+"), "type": "template",
                        "template": {"name": name, "language": {"code": language}, "components": components}})


def parse(data: dict) -> tuple[list[dict], list[dict]]:
    """(incoming messages, delivery statuses) from one webhook payload."""
    incoming, statuses = [], []
    for entry in data.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {}) or {}
            pnid = (value.get("metadata") or {}).get("phone_number_id", "")
            names = {c.get("wa_id"): (c.get("profile") or {}).get("name", "") for c in value.get("contacts", [])}
            for m in value.get("messages", []) or []:
                kind = m.get("type", "text")
                text = ""
                media: dict = {}
                if kind == "text":
                    text = (m.get("text") or {}).get("body", "")
                elif kind in {"image", "document", "audio", "video", "sticker"}:
                    part = m.get(kind) or {}
                    text = part.get("caption", "") or ""
                    media = {"id": part.get("id", ""), "mime_type": part.get("mime_type", ""),
                             "filename": part.get("filename", "")}
                elif kind == "button":
                    text = (m.get("button") or {}).get("text", "")
                elif kind == "interactive":
                    it = m.get("interactive") or {}
                    text = ((it.get("button_reply") or it.get("list_reply") or {}).get("title", ""))
                incoming.append({"phone_number_id": pnid, "from": "+" + str(m.get("from", "")).lstrip("+"),
                                 "name": names.get(m.get("from"), ""), "id": m.get("id", ""), "kind": kind,
                                 "text": text, "media": media})
            for st in value.get("statuses", []) or []:
                errors = st.get("errors") or []
                statuses.append({"id": st.get("id", ""), "status": st.get("status", ""),
                                 "error": f"WhatsApp error {errors[0].get('code')}: {errors[0].get('title', '')}"
                                 if errors else ""})
    return incoming, statuses
