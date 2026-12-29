"""setup_otp.py: keys are saved to .env only after a real code arrives, and the rest of the file is kept."""
import pytest
from dotenv import dotenv_values

import setup_otp
from app.config import settings
from app.services import mailer


def test_save_env_keeps_other_lines_and_reads_back(tmp_path):
    env = tmp_path / ".env"
    env.write_bytes(b"# keep me\r\nJWT_SECRET=abc\r\nSMTP_HOST=\r\nSMTP_HOST=old\r\n")
    setup_otp.save_env({"SMTP_HOST": "smtp.gmail.com", "SMTP_PASSWORD": "a b#c'd\\e$f"}, env)
    assert env.read_bytes().startswith(b"# keep me\r\nJWT_SECRET=abc\r\nSMTP_HOST=smtp.gmail.com\r\n")
    assert dotenv_values(env) == {"JWT_SECRET": "abc", "SMTP_HOST": "smtp.gmail.com", "SMTP_PASSWORD": "a b#c'd\\e$f"}


@pytest.mark.parametrize(("works", "typed", "saved"), [(True, "right", True), (True, "", False), (False, "", False)])
def test_gmail_is_saved_only_when_the_code_arrives(monkeypatch, works, typed, saved):
    for key in ("smtp_host", "smtp_port", "smtp_use_tls", "smtp_user", "smtp_password", "smtp_from",
                "email_otp_provider"):
        monkeypatch.setattr(settings, key, getattr(settings, key))  # restored afterwards
    sent, stored = [], []

    def send(to, subject, body, cfg=None):
        if not works:
            raise mailer.MailError("bad login")
        sent.append((to, body.split()[0]))

    monkeypatch.setattr(mailer, "send", send)
    monkeypatch.setattr(setup_otp, "save_env", stored.append)
    monkeypatch.setattr(setup_otp.getpass, "getpass", lambda _p: "abcd efgh ijkl mnop")
    answers = iter(["me@gmail.com", ""])
    monkeypatch.setattr("builtins.input",
                        lambda p: (sent[0][1] if typed else "") if "you received" in p else next(answers))
    setup_otp.connect(setup_otp.gmail)
    assert bool(stored) is saved
    if saved:
        assert sent[0][0] == ["me@gmail.com"]
        assert stored[0]["SMTP_PASSWORD"] == "abcdefghijklmnop"
