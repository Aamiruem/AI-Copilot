"""Connect Gmail, SMS and WhatsApp so sign-in codes reach a real inbox or phone:  python setup_otp.py

Asks for each account's keys here in the terminal (secrets are not shown while you type), sends one real test code,
and only when the provider accepts it saves the keys to backend/.env. Nothing is sent anywhere else.
The always-on service picks the new settings up within about a minute; otherwise restart the backend.
"""
import asyncio
import getpass
import os
import re
import secrets
import sys
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent / ".env"
APP_PASSWORD = re.compile(r"[A-Za-z]{16}")


def env_value(value: str) -> str:
    """A value python-dotenv reads back unchanged."""
    if "\n" in value or "\r" in value:
        raise ValueError("A setting cannot contain a line break.")
    if re.fullmatch(r"[\w.@+:/-]*", value):
        return value
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def save_env(values: dict[str, str], path: Path = ENV_FILE) -> None:
    """Set these keys in .env, keeping every other line (and comment) as it is."""
    raw = path.read_bytes().decode("utf-8") if path.exists() else ""
    newline = "\r\n" if "\r\n" in raw else "\n"
    left, out = dict(values), []
    for line in raw.splitlines():
        key = line.split("=", 1)[0].strip()
        if "=" in line and key in values:
            if key in left:
                out.append(f"{key}={env_value(left.pop(key))}")
            continue  # a second line for the same key would win over the new value
        out.append(line)
    out += [f"{key}={env_value(value)}" for key, value in left.items()]
    temp = path.with_name(".env.tmp")
    temp.write_bytes((newline.join(out) + newline).encode("utf-8"))
    os.replace(temp, path)


def ask(label: str, default: str = "", secret: bool = False) -> str:
    while True:
        prompt = f"  {label}{f' [{default}]' if default else ''}: "
        value = (getpass.getpass(prompt) if secret else input(prompt)).strip() or default
        if value:
            return value
        print("  This one is needed (Ctrl+C to cancel).")


def gmail() -> tuple[str, dict[str, str], str]:
    print("\nGmail needs an app password, not your normal password:")
    print("  1. Turn on 2-Step Verification:  https://myaccount.google.com/security")
    print("  2. Create an app password:       https://myaccount.google.com/apppasswords\n")
    address = ask("Gmail address that sends the codes")
    while not APP_PASSWORD.fullmatch(password := "".join(ask("App password (hidden)", secret=True).split())):
        print("  An app password has 16 letters. Your normal Google password does not work here.")
    return "email", {"SMTP_HOST": "smtp.gmail.com", "SMTP_PORT": "587", "SMTP_USE_TLS": "true", "SMTP_USER": address,
                     "SMTP_PASSWORD": password, "SMTP_FROM": address, "EMAIL_OTP_PROVIDER": "auto"}, address


def sms() -> tuple[str, dict[str, str], str]:
    print("\nSMS is a paid service. Pick one:")
    print("  1. Twilio (https://console.twilio.com): trial accounts only text numbers you verified there")
    print("  2. MSG91  (https://control.msg91.com): best for India; needs an approved DLT OTP template\n")
    if ask("1 or 2", "1") == "2":
        values = {"SMS_PROVIDER": "msg91", "MSG91_AUTH_KEY": ask("Auth key (hidden)", secret=True),
                  "MSG91_OTP_TEMPLATE_ID": ask("OTP template ID")}
    else:
        values = {"SMS_PROVIDER": "twilio", "TWILIO_ACCOUNT_SID": ask("Account SID (AC...)"),
                  "TWILIO_AUTH_TOKEN": ask("Auth token (hidden)", secret=True),
                  "TWILIO_FROM_NUMBER": ask("Twilio phone number (+1...)")}
    return "sms", values, ""


def whatsapp() -> tuple[str, dict[str, str], str]:
    print("\nWhatsApp needs a Meta WhatsApp Business account (https://business.facebook.com > WhatsApp Manager):")
    print("  an approved AUTHENTICATION template with a copy-code button, and a permanent System User token.\n")
    return "whatsapp", {"WHATSAPP_TOKEN": ask("Access token (hidden)", secret=True),
                        "WHATSAPP_PHONE_NUMBER_ID": ask("Phone number ID"),
                        "WHATSAPP_OTP_TEMPLATE": ask("Template name", "login_code"),
                        "WHATSAPP_TEMPLATE_LANGUAGE": ask("Template language", "en_US")}, ""


def send_test(channel: str, values: dict[str, str], destination: str) -> str:
    """Send one real code with these settings; returns the code. Raises DeliveryError with the provider's reason."""
    from app.config import settings
    from app.services import otp_delivery

    for key, value in values.items():
        kind = type(getattr(settings, key.lower()))
        setattr(settings, key.lower(), value == "true" if kind is bool else kind(value))
    code = "".join(secrets.choice("0123456789") for _ in range(6))
    asyncio.run(otp_delivery.send(channel, destination, code, "login"))
    return code


def connect(choice) -> None:
    from app.security.otp import OtpError, normalize
    from app.services.otp_delivery import DeliveryError

    channel, values, default = choice()
    label = "Send a test code to (email)" if channel == "email" else "Send a test code to (mobile, e.g. +919876543210)"
    while True:
        try:
            destination = normalize(channel, ask(label, default))
            break
        except OtpError as exc:
            print(f"  {exc}")
    print("  Sending...")
    try:
        code = send_test(channel, values, destination)
    except DeliveryError as exc:
        print(f"\n  Not saved. The provider refused it: {exc}")
        return
    if input("  Accepted. Type the code you received (or press Enter if nothing came): ").strip() != code:
        print("  Not saved: the code did not match. Check the account (and the spam folder), then try again.")
        return
    if channel != "email":
        values["DEFAULT_COUNTRY_CODE"] = ask("Country code for numbers typed without one", "+91")
    save_env(values)
    print("  Saved to backend/.env. Codes now go out this way (restart the backend if it is not the always-on one).")


def main() -> None:
    from app.services import otp_delivery

    menu = {"1": ("Gmail", "email", gmail), "2": ("SMS", "sms", sms), "3": ("WhatsApp", "whatsapp", whatsapp)}
    while True:
        ready = otp_delivery.channels()
        print("\nWhere should sign-in codes be sent?")
        for key, (name, channel, _) in menu.items():
            state = "connected" if ready[channel] and ready[channel] != "console" else "not connected"
            print(f"  {key}. {name:<9} {state}")
        choice = input("Number to connect, or Enter to finish: ").strip()
        if not choice:
            return
        if choice in menu:
            connect(menu[choice][2])


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.")
        sys.exit(1)
