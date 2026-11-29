"""Customer support: detection, consent gates, conversation engine, Twilio voice webhooks, escalation, ingestion."""
import json
from urllib.parse import urlencode

import httpx
import pytest
from conftest import ScriptedProvider, make_user, text, wait_for

from app.config import settings
from app.db import SessionLocal
from app.llm import LLMResult
from app.models import SupportCall, SupportCustomer, SupportIssue
from app.support import detection, service, telephony

CONSENTED = {"name": "Priya Sharma", "phone": "+919876543210", "email": "priya@example.com", "language": "en",
             "channels": ["voice", "sms"], "consent_source": "Checkout form, 2026-11-01"}


@pytest.fixture()
def open_window(client, user):
    """Calling window = whole day, so tests don't depend on the clock."""
    s = client.get("/api/support/settings", headers=user["headers"]).json()
    s.update(call_window_start="00:00", call_window_end="23:59", company_name="Acme Store")
    assert client.put("/api/support/settings", headers=user["headers"], json=s).status_code == 200
    return user


def customer(client, user, **over):
    r = client.post("/api/support/customers", headers=user["headers"], json={**CONSENTED, **over})
    assert r.status_code == 201, r.text
    return r.json()


def case(client, user, text_="My payment failed but the money was deducted!", customer_id=None):
    r = client.post("/api/support/messages", headers=user["headers"],
                    json={"text": text_, "customer_id": customer_id, "source": "whatsapp"})
    assert r.status_code == 201, r.text
    return r.json()


# --------------------------------------------------------------------------- detection
@pytest.mark.parametrize("message,event,problem,category,priority", [
    ("My payment failed but money was deducted!!", "", True, "payment_failed", "high"),
    ("", "delivery.delayed", True, "delivery_delay", "medium"),
    ("Mera order nahi mila", "", True, "missing_order", "high"),
    ("Someone hacked my account and made an unauthorized transaction", "", True, "security", "critical"),
    ("OTP nahi aa raha", "", True, "otp_failure", "high"),
    ("Thanks, the team was great!", "", False, "general", "low"),
    ("What are your store timings?", "", False, "general", "low"),
])
def test_detection_rules(message, event, problem, category, priority):
    d = detection.detect(message, event)
    assert (d.is_problem, d.category, d.priority) == (problem, category, priority)


async def test_llm_cannot_dismiss_system_events_but_can_dismiss_tone_only():
    provider = ScriptedProvider([text('{"is_problem": false, "category": "general"}')] * 2)
    hard = await detection.refine_with_llm(provider, "payment.failed", detection.detect("", "payment.failed"))
    assert hard.is_problem and hard.category == "payment_failed"
    soft = await detection.refine_with_llm(provider, "worst app ever", detection.detect("worst app ever, I hate it"))
    assert not soft.is_problem


# ------------------------------------------------------------------- cases and lifecycle
def test_message_creates_traceable_case_and_repeat_updates_it(client, user):
    c = customer(client, user)
    body = case(client, user, customer_id=c["id"])
    assert body["created"] and body["issue"]["category"] == "payment_failed"
    detail = client.get(f"/api/support/issues/{body['issue']['id']}", headers=user["headers"]).json()
    kinds = [e["kind"] for e in detail["timeline"]]
    assert kinds[:6] == ["detected", "sentiment", "customer_context", "root_cause", "research", "prioritized"]
    assert {e["actor"] for e in detail["timeline"]} >= {"Problem Detection Agent", "Sentiment Analysis Agent",
                                                        "Root Cause Analysis Agent", "Research Agent"}
    again = case(client, user, "Payment failed again, still no confirmation", customer_id=c["id"])
    assert again["created"] is False and again["updated"] and again["issue"]["id"] == body["issue"]["id"]
    nothing = client.post("/api/support/messages", headers=user["headers"], json={"text": "Thank you so much!"}).json()
    assert nothing["created"] is False and nothing["issue"] is None
    other = make_user(client)
    assert client.get(f"/api/support/issues/{body['issue']['id']}", headers=other["headers"]).status_code == 404


def test_resolve_needs_evidence_and_close_needs_resolved(client, user):
    issue = case(client, user)["issue"]
    act = lambda **kw: client.post(f"/api/support/issues/{issue['id']}/action", headers=user["headers"], json=kw)  # noqa: E731
    assert act(action="close").status_code == 422
    assert act(action="resolve").status_code == 422
    resolved = act(action="resolve", note="Gateway confirmed refund ref RF123 on 2026-11-29").json()
    assert resolved["status"] == "resolved" and resolved["follow_up_at"]
    assert act(action="close").json()["status"] == "closed"


def test_priority_rules_from_settings(client, user):
    s = client.get("/api/support/settings", headers=user["headers"]).json()
    s["priority_rules"] = [{"keyword": "chargeback", "priority": "critical"}]
    assert client.put("/api/support/settings", headers=user["headers"], json=s).status_code == 200
    issue = case(client, user, "My refund is pending and I will file a chargeback")["issue"]
    assert issue["priority"] == "critical"
    s["priority_rules"] = [{"priority": "urgent"}]
    assert client.put("/api/support/settings", headers=user["headers"], json=s).status_code == 422


# ----------------------------------------------------------------------------- consent
def test_consent_is_required_and_recorded(client, user):
    r = client.post("/api/support/customers", headers=user["headers"], json={**CONSENTED, "consent_source": ""})
    assert r.status_code == 422 and "consent" in r.json()["detail"]
    no_consent = customer(client, user, channels=[], consent_source="")
    issue = case(client, user, customer_id=no_consent["id"])["issue"]
    r = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "phone"})
    assert r.status_code == 422 and "consent" in r.json()["detail"]
    full = client.get(f"/api/support/customers/{no_consent['id']}", headers=user["headers"]).json()
    assert full["phone"] == "+919876543210" and not full["call_eligibility"]["eligible"]
    listed = client.get("/api/support/customers", headers=user["headers"]).json()
    assert all("•" in c["phone"] for c in listed if c["phone"])  # masked in lists


def test_eligibility_reasons(client, user, db):
    c = customer(client, user, dnd=True)
    row = db.get(SupportCustomer, c["id"])
    s = service.get_settings(db, user["user"]["id"])
    s.call_window_start, s.call_window_end = "00:00", "00:01"
    ok, reasons = service.call_eligibility(db, row, s)
    text_ = " ".join(reasons)
    assert not ok and "DND" in text_ and "calling window" in text_ and "not configured" in text_


# ------------------------------------------------------------------ browser test calls
def turn(client, user, call_id, said):
    r = client.post(f"/api/support/calls/{call_id}/turn", headers=user["headers"], json={"text": said})
    assert r.status_code == 200, r.text
    return r.json()


def test_browser_call_without_model_is_honest_and_escalates(client, open_window):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "browser"}).json()
    opening = call["transcript"][0]["text"]
    assert call["status"] == "in_conversation" and "AI assistant, not a person" in opening and "Acme Store" in opening
    assert "Is this a convenient time" in opening
    first = turn(client, user, call["id"], "yes")
    assert "human representative" in first["say"] and not first["end"]
    second = turn(client, user, call["id"], "I want to talk to a human")
    assert second["end"]
    detail = client.get(f"/api/support/issues/{issue['id']}", headers=user["headers"]).json()
    assert detail["status"] == "escalated" and detail["handover"]["reason"] == "Customer asked for a human."
    assert detail["handover"]["transcript"] and detail["calls"][0]["status"] == "completed"


def test_browser_call_resolution_csat_and_follow_up(client, open_window, monkeypatch):
    user = open_window
    provider = ScriptedProvider([
        text('{"is_problem": true, "category": "payment_failed", "title": "Payment debited, order unconfirmed"}'),
        text('{"root_cause": "Gateway timeout", "solution": "Auto-reversal within 5 days [1]"}'),
        text(json.dumps({"reply": "I understand. The amount is reversed automatically within five working days.",
                         "status": "solution_given"})),
        text("- Payment reversal explained\n- Customer confirmed"),
    ])
    monkeypatch.setattr(service, "get_provider", lambda *a, **k: provider)
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "browser"}).json()
    assert turn(client, user, call["id"], "Yes, go ahead")["say"].endswith("Has that resolved your issue?")
    assert "one to five" in turn(client, user, call["id"], "yes thanks")["say"]
    last = turn(client, user, call["id"], "5")
    assert last["end"] and last["call"]["outcome"] == "resolved" and "Customer confirmed" in last["call"]["summary"]
    detail = client.get(f"/api/support/issues/{issue['id']}", headers=user["headers"]).json()
    assert detail["status"] == "resolved" and detail["csat"] == 5 and detail["follow_up_at"]
    assert "qa_verified" in [e["kind"] for e in detail["timeline"]]


def test_stop_calling_and_call_later_are_honoured(client, open_window):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "browser"}).json()
    assert turn(client, user, call["id"], "Not now, call me later")["end"]
    calls = client.get(f"/api/support/issues/{issue['id']}", headers=user["headers"]).json()["calls"]
    assert any(x["status"] in {"waiting", "scheduled"} for x in calls)  # callback arranged

    call2 = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "browser"})
    reply = turn(client, user, call2.json()["id"], "Please stop calling me")
    assert reply["end"] and "won't" in reply["say"]
    profile = client.get(f"/api/support/customers/{c['id']}", headers=user["headers"]).json()
    assert profile["opted_out_at"] and "Customer opted out of calls." in profile["call_eligibility"]["reasons"]
    r = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "phone"})
    assert r.status_code == 422 and "opted out" in r.json()["detail"]
    pending = [x for x in client.get("/api/support/calls", headers=user["headers"]).json()
               if x["customer_id"] == c["id"] and x["status"] in {"waiting", "scheduled"}]
    assert pending == [], "an opt-out cancels calls that were already scheduled"


def test_hindi_switch(client, open_window):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "browser"}).json()
    reply = turn(client, user, call["id"], "Hindi mein baat karo please")
    assert reply["language"] == "hi" and "हिंदी" in reply["say"]


# --------------------------------------------------------------------------- Twilio voice
@pytest.fixture()
def twilio(monkeypatch):
    monkeypatch.setattr(settings, "twilio_account_sid", "AC123")
    monkeypatch.setattr(settings, "twilio_auth_token", "tok")
    monkeypatch.setattr(settings, "twilio_voice_number", "+14155550100")
    monkeypatch.setattr(settings, "public_api_url", "https://api.example.com")
    sent = []

    async def handler(request: httpx.Request):
        sent.append((request.url.path, dict(httpx.QueryParams((await request.aread()).decode()))))
        return httpx.Response(201, json={"sid": "CA999"})

    monkeypatch.setattr(telephony, "TRANSPORT", httpx.MockTransport(handler))
    return sent


def hook(client, path, call_id, params, good=True):
    full = f"{path}?call_id={call_id}"
    sig = telephony.signature(f"https://api.example.com{full}", params) if good else "bad"
    return client.post(full, content=urlencode(params), headers={"X-Twilio-Signature": sig,
                                                                 "Content-Type": "application/x-www-form-urlencoded"})


def test_phone_call_full_twilio_flow(client, open_window, twilio):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "phone"}).json()
    assert call["status"] == "initiating", call
    path, data = twilio[-1]
    assert path.endswith("/Calls.json") and data["To"] == "+919876543210" and "call_id=" in data["Url"]

    assert hook(client, "/api/voice/twilio/answer", call["id"], {"CallSid": "CA999"}, good=False).status_code == 403
    answered = hook(client, "/api/voice/twilio/answer", call["id"], {"CallSid": "CA999", "CallStatus": "in-progress"})
    assert answered.status_code == 200 and "<Gather" in answered.text and "not a person" in answered.text
    assert 'language="en-IN"' in answered.text
    hook(client, "/api/voice/twilio/status", call["id"], {"CallSid": "CA999", "CallStatus": "in-progress"})
    assert client.get(f"/api/support/calls/{call['id']}", headers=user["headers"]).json()["answered_at"]

    bye = hook(client, "/api/voice/twilio/gather", call["id"], {"CallSid": "CA999", "SpeechResult": "stop calling me"})
    assert "<Hangup/>" in bye.text
    hook(client, "/api/voice/twilio/status", call["id"], {"CallSid": "CA999", "CallStatus": "completed",
                                                          "CallDuration": "42"})
    final = client.get(f"/api/support/calls/{call['id']}", headers=user["headers"]).json()
    assert final["status"] == "completed" and final["outcome"] == "opted_out"


def test_no_answer_is_retried_within_limits(client, open_window, twilio, db):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "phone"}).json()
    hook(client, "/api/voice/twilio/status", call["id"], {"CallSid": "CA999", "CallStatus": "no-answer"})
    assert client.get(f"/api/support/calls/{call['id']}", headers=user["headers"]).json()["outcome"] == "no_answer"
    retry = db.query(SupportCall).filter(SupportCall.issue_id == issue["id"], SupportCall.attempt == 2).one()
    assert retry.status == "scheduled"


def test_connected_only_from_provider(client, open_window, twilio):
    user = open_window
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    call = client.post("/api/support/calls", headers=user["headers"], json={"issue_id": issue["id"], "mode": "phone"}).json()
    hook(client, "/api/voice/twilio/status", call["id"], {"CallSid": "CA999", "CallStatus": "ringing"})
    assert client.get(f"/api/support/calls/{call['id']}", headers=user["headers"]).json()["status"] == "ringing"
    r = client.post(f"/api/support/calls/{call['id']}/turn", headers=user["headers"], json={"text": "hi"})
    assert r.status_code == 409  # phone calls can't be driven from the UI


# ------------------------------------------------------------------- ingestion + investigation
def test_signed_ingestion_endpoint(client, user):
    key = client.post("/api/support/settings/ingest-key", headers=user["headers"]).json()["key"]
    event = {"event_type": "payment.failed", "customer": {"external_id": "C-77", "name": "Ravi", "phone": "9876500000"},
             "data": {"order_id": "A-1", "amount": 1499}}
    assert client.post("/api/support/ingest", json=event, headers={"X-Support-Key": "sk_support_wrong"}).status_code == 401
    r = client.post("/api/support/ingest", json=event, headers={"X-Support-Key": key})
    assert r.status_code == 202 and r.json()["created"] and r.json()["category"] == "payment_failed"
    with SessionLocal() as s:
        cust = s.query(SupportCustomer).filter(SupportCustomer.external_id == "C-77").one()
        assert cust.phone == "+919876500000" and not cust.consent_at  # ingestion never grants consent
        issue = s.get(SupportIssue, r.json()["issue_id"])
        assert json.loads(issue.evidence)[0]["data"]["order_id"] == "A-1"


def test_investigation_records_evidence_from_connected_systems(client, user):
    issue = case(client, user)["issue"]
    detail = client.post(f"/api/support/issues/{issue['id']}/action", headers=user["headers"],
                         json={"action": "investigate"}).json()
    assert detail["status"] == "investigating" and detail["investigation_job_id"]
    done = wait_for(lambda: (d := client.get(f"/api/support/issues/{issue['id']}", headers=user["headers"]).json())
                    and any(e["kind"] == "evidence" for e in d["timeline"]) and d, timeout=60)
    assert done["status"] == "new"  # nothing confirmed (no connected system in tests): not claimed resolved


def test_customer_deletion_anonymises_cases(client, user):
    c = customer(client, user)
    issue = case(client, user, customer_id=c["id"])["issue"]
    assert client.delete(f"/api/support/customers/{c['id']}", headers=user["headers"]).status_code == 200
    detail = client.get(f"/api/support/issues/{issue['id']}", headers=user["headers"]).json()
    assert detail["customer"] is None and "deleted" in detail["description"]


def test_overview(client, user):
    case(client, user)
    o = client.get("/api/support/overview", headers=user["headers"]).json()
    assert o["detected"] >= 1 and o["active"] >= 1 and o["telephony"]["configured"] is False
    assert "TWILIO_ACCOUNT_SID" in o["telephony"]["missing"]


_ = LLMResult  # re-exported for readability of scripted replies
