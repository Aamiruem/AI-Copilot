"""Outgoing email over the configured SMTP server (used by the send_email tool and email alerts)."""
import smtplib
from email.message import EmailMessage

from ..config import settings


class MailError(Exception):
    pass


def configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def send(recipients: list[str], subject: str, body: str) -> None:
    if not configured():
        raise MailError("SMTP is not configured (set SMTP_HOST, SMTP_FROM, SMTP_USER, SMTP_PASSWORD).")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, ", ".join(recipients), subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as smtp:
            if settings.smtp_use_tls:
                smtp.starttls()
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(f"SMTP error: {type(exc).__name__}: {exc}") from exc
