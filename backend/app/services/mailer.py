"""Outgoing email (sign-in codes, the send_email tool and email alerts): Brevo over HTTPS, or any SMTP server.

Brevo is used when it has a key: hosts such as Render's free plan block the SMTP ports, HTTPS always works.
"""
import smtplib
from email.message import EmailMessage
from email.utils import parseaddr

import httpx

from ..config import Settings, settings

BREVO_API = "https://api.brevo.com/v3/smtp/email"
HTTP_TRANSPORT: httpx.BaseTransport | None = None  # tests inject httpx.MockTransport here


class MailError(Exception):
    pass


def provider(cfg: Settings | None = None) -> str:
    """brevo | smtp | "" (email is not set up)."""
    cfg = cfg or settings
    if not cfg.smtp_from:
        return ""
    if cfg.smtp_host and (cfg.email_otp_provider == "smtp" or not cfg.brevo_api_key):
        return "smtp"
    return "brevo" if cfg.brevo_api_key else ""


def configured() -> bool:
    return bool(provider())


def _brevo(cfg: Settings, recipients: list[str], subject: str, body: str) -> None:
    name, address = parseaddr(cfg.smtp_from)
    payload = {"sender": {"email": address, "name": name or cfg.app_name}, "to": [{"email": r} for r in recipients],
               "subject": subject, "textContent": body}
    try:
        with httpx.Client(timeout=20, transport=HTTP_TRANSPORT) as client:
            res = client.post(BREVO_API, json=payload, headers={"api-key": cfg.brevo_api_key})
    except httpx.HTTPError as exc:
        raise MailError(f"Brevo could not be reached ({type(exc).__name__}). Try again in a minute.") from exc
    if res.is_success:
        return
    try:
        data = res.json()
        reason = str(data.get("message", "")) if isinstance(data, dict) else ""
    except ValueError:
        reason = ""
    raise MailError(f"Brevo refused the email (HTTP {res.status_code}): {reason[:300] or 'no reason given'}")


def send(recipients: list[str], subject: str, body: str, cfg: Settings | None = None) -> None:
    """Send now. `cfg` tries settings that are not in use yet (setup)."""
    cfg = cfg or settings
    kind = provider(cfg)
    if not kind:
        raise MailError("Email is not set up. An administrator can connect it on the Admin page, under Sign-in options.")
    if kind == "brevo":
        return _brevo(cfg, recipients, subject, body)
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = cfg.smtp_from, ", ".join(recipients), subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=30) as smtp:
            if cfg.smtp_use_tls:
                smtp.starttls()
            if cfg.smtp_user:
                smtp.login(cfg.smtp_user, cfg.smtp_password)
            smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(f"SMTP error: {type(exc).__name__}: {exc}") from exc
