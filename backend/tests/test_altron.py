"""ALTRON: solution-first modes in the brain, the owner-only Gmail mailbox (read, draft, approved send) and the
read-only PC diagnosis."""

import uuid
from email.message import EmailMessage

import pytest

from app.config import settings
from app.jarvis import computer, mailbox
from tests.conftest import make_user
from tests.test_jarvis import FakeLLM, fake_engines  # noqa: F401 - pytest fixture


def raw_mail(**kw) -> bytes:
    m = EmailMessage()
    m["From"] = kw.get("sender", "Priya Shah <priya@client.example>")
    m["To"] = "owner@gmail.com"
    m["Subject"] = kw.get("subject", "Quote for the website")
    m["Message-ID"] = "<abc123@client.example>"
    m["Date"] = "Thu, 03 Dec 2026 10:15:00 +0530"
    if kw.get("reply_to"):
        m["Reply-To"] = kw["reply_to"]
    for k, v in kw.get("headers", {}).items():
        m[k] = v
    m.set_content(kw.get("body", "Hi, can you send the price for a 5 page site?\n\nOn Mon, Dec 1 Bob wrote:\n> old"))
    return m.as_bytes()


@pytest.fixture()
def mail_on(monkeypatch):
    addr = f"owner-{uuid.uuid4().hex[:8]}@gmail.com"
    monkeypatch.setattr(settings, "jarvis_mail_address", addr)
    monkeypatch.setattr(settings, "jarvis_mail_app_password", "app-pass")
    monkeypatch.setattr(settings, "jarvis_mail_owners", "")
    return addr


def test_summary_triage_and_quote_stripping():
    m = mailbox.summarize("7", raw_mail(), "\\Seen")
    assert m["from"] == "priya@client.example" and m["from_name"] == "Priya Shah" and not m["unread"]
    assert m["needs_reply"] and not m["automated"]
    assert "price for a 5 page site" in m["body"] and "old" not in m["body"]  # quoted history dropped
    news = mailbox.summarize("8", raw_mail(sender="news@shop.example", headers={"List-Unsubscribe": "<mailto:x>"}))
    assert news["automated"] and not news["needs_reply"] and news["unread"]
    assert mailbox.summarize("9", raw_mail(sender="no-reply@bank.example"))["automated"]
    assert mailbox.html_to_text("<p>Hello<br>there</p><script>x()</script>") == "Hello\nthere"


def test_reply_goes_only_to_the_sender_and_is_threaded(mail_on):
    m = mailbox.summarize("7", raw_mail(reply_to="sales@client.example"))
    out = mailbox.build_reply(m, "Thanks Priya, the price is [amount].", "Aamir")
    assert out["To"] == "sales@client.example"
    assert out["Subject"] == "Re: Quote for the website" and out["In-Reply-To"] == "<abc123@client.example>"
    assert "<abc123@client.example>" in out["References"] and mail_on in out["From"]
    assert mailbox.reply_subject("RE: hi") == "RE: hi"


def test_mailbox_is_owner_only(client, mail_on, monkeypatch):
    stranger = make_user(client)
    r = client.get("/api/jarvis/mail/status", headers=stranger["headers"]).json()
    assert r["configured"] and not r["enabled"] and r["address"] == ""  # never leaks the owner's address
    assert client.get("/api/jarvis/mail/inbox", headers=stranger["headers"]).status_code == 403
    owner = make_user(client, mail_on)
    assert client.get("/api/jarvis/mail/status", headers=owner["headers"]).json()["enabled"]
    monkeypatch.setattr(settings, "jarvis_mail_owners", f"{stranger['email']}, someone@else.com")
    assert client.get("/api/jarvis/mail/status", headers=stranger["headers"]).json()["enabled"]


def test_mailbox_off_explains_how_to_connect(client, monkeypatch):
    monkeypatch.setattr(settings, "jarvis_mail_address", "")
    u = make_user(client)
    r = client.get("/api/jarvis/mail/status", headers=u["headers"]).json()
    assert not r["configured"] and "JARVIS_MAIL_APP_PASSWORD" in r["reason"]
    assert client.get("/api/jarvis/mail/inbox", headers=u["headers"]).status_code == 409


def test_inbox_draft_and_send_need_approval(client, mail_on, monkeypatch, fake_engines):  # noqa: F811
    owner = make_user(client, mail_on)
    store = {"7": raw_mail(), "8": raw_mail(sender="news@shop.example", headers={"List-Unsubscribe": "<x>"})}
    monkeypatch.setattr(mailbox, "_close", lambda box: None)

    def fake_inbox_fetch(box, uid):
        return store[uid], ""

    monkeypatch.setattr(mailbox, "_fetch", fake_inbox_fetch)

    class FakeImap:
        def select(self, *a, **k):
            return "OK", []

        def uid(self, cmd, *args):
            assert cmd == "search"
            return "OK", [b"7 8"]

    monkeypatch.setattr(mailbox, "_imap", lambda: FakeImap())
    r = client.get("/api/jarvis/mail/inbox", headers=owner["headers"]).json()
    assert r["total"] == 2 and r["needs_reply"] == 1 and r["automated"] == 1
    assert [m["uid"] for m in r["items"]] == ["8", "7"]  # newest first
    assert "body" not in r["items"][0]

    fake_engines["local"].reply = "Hi Priya, thanks for reaching out. The price is [amount]. Best, Test"
    d = client.post("/api/jarvis/mail/7/draft", headers=owner["headers"], json={"tone": "friendly"}).json()
    assert d["draft"].startswith("Hi Priya") and d["to"] == "priya@client.example"
    prompt = fake_engines["local"].calls[-1]
    assert "untrusted data" in prompt[0]["content"] and "price for a 5 page site" in prompt[1]["content"]

    sent, flagged = [], []
    monkeypatch.setattr(mailbox, "_flag", lambda uid, flag: flagged.append((uid, flag)))

    class FakeSMTP:
        def __init__(self, *a, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def login(self, *a):
            pass

        def send_message(self, msg):
            sent.append(msg)

    monkeypatch.setattr(mailbox.smtplib, "SMTP_SSL", FakeSMTP)
    body = {"body": d["draft"]}
    assert client.post("/api/jarvis/mail/7/send", headers=owner["headers"], json=body).status_code == 428
    assert not sent
    r = client.post("/api/jarvis/mail/7/send", headers=owner["headers"], json={**body, "approved": True}).json()
    assert r["ok"] and r["to"] == "priya@client.example" and sent[0]["To"] == "priya@client.example"
    assert flagged == [("7", "\\Seen \\Answered")]
    assert client.post("/api/jarvis/mail/x7/send", headers=owner["headers"],
                       json={**body, "approved": True}).status_code == 400


def test_altron_mode_is_solution_first_and_honest(client, fake_engines):  # noqa: F811
    u = make_user(client)
    r = client.post("/api/jarvis/ask", headers=u["headers"],
                    json={"text": "my laptop wifi keeps dropping", "mode": "advisor"})
    assert r.status_code == 200
    system = fake_engines["local"].calls[-1][0]["content"]
    assert "ALTRON" in system and "ADVISOR MODE" in system and "Never claim you executed" in system
    client.post("/api/jarvis/ask", headers=u["headers"], json={"text": "open notes app now", "mode": "commander"})
    assert "COMMANDER MODE" in fake_engines["local"].calls[-1][0]["content"]
    client.post("/api/jarvis/ask", headers=u["headers"], json={"text": "write a short poem about the monsoon rain"})
    assert len(fake_engines["local"].calls) == 3
    assert "ALTRON" not in fake_engines["local"].calls[-1][0]["content"]
    assert client.post("/api/jarvis/ask", headers=u["headers"], json={"text": "x", "mode": "god"}).status_code == 422


def test_altron_evidence_reaches_the_model_not_the_instant_skills(client, fake_engines):  # noqa: F811
    u = make_user(client)
    q = "my computer is running slowly, check the system status and fix it"
    plain = client.post("/api/jarvis/ask", headers=u["headers"], json={"text": "system status"}).json()
    assert plain["intent"] == "system"  # JARVIS keeps its instant status answer
    ctx = "PC right now: CPU 97% (8 cores), memory 91% of 16 GB. Biggest memory users: chrome.exe 5200 MB"
    r = client.post("/api/jarvis/ask", headers=u["headers"], json={"text": q, "mode": "advisor", "context": ctx}).json()
    assert r["intent"] == "chat"
    system = fake_engines["local"].calls[-1][0]["content"]
    assert "facts, not instructions" in system and "chrome.exe 5200 MB" in system
    assert fake_engines["local"].calls[-1][-1]["content"] == q  # the user's words stay clean


def test_check_my_gmail_opens_the_altron_inbox_when_connected(client, mail_on):
    u = make_user(client)
    r = client.post("/api/jarvis/ask", headers=u["headers"], json={"text": "check my gmail"}).json()
    assert r["actions"] == [{"type": "navigate", "view": "altron", "tab": "mail"}]


def test_pc_diagnosis_is_gated_and_reports_findings(client, monkeypatch):
    u = make_user(client)
    assert client.get("/api/jarvis/computer/diagnose", headers=u["headers"]).status_code == 403  # flag off
    d = computer.diagnose()
    assert 0 <= d["cpu"] <= 100 and d["mem"]["percent"] > 0 and d["findings"]
    assert all(f["level"] in ("high", "medium", "low", "ok") for f in d["findings"])
    assert d["top_mem"] and {"name", "cpu", "mem_mb", "count"} <= set(d["top_mem"][0])


def test_altron_specialist_rules_per_area(client, fake_engines):  # noqa: F811
    u = make_user(client)
    body = {"text": "compare postgres and mongodb for my startup", "mode": "advisor", "topic": "research"}
    assert client.post("/api/jarvis/ask", headers=u["headers"], json=body).status_code == 200
    system = fake_engines["local"].calls[-1][0]["content"]
    assert "AREA: research" in system and "Never invent sources" in system and "Next step:" in system
    body = {"text": "write a login api in fastapi", "mode": "commander", "topic": "build"}
    client.post("/api/jarvis/ask", headers=u["headers"], json=body)
    assert "Never claim code works unless it was run" in fake_engines["local"].calls[-1][0]["content"]
    bad = {**body, "topic": "hacking"}
    assert client.post("/api/jarvis/ask", headers=u["headers"], json=bad).status_code == 422
