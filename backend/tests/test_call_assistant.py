"""AI call assistant: screening, routing, recording consent, live controls, history, follow-ups, analytics."""
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

import pytest
from conftest import make_user
from test_support import CONSENTED, hook, twilio  # noqa: F401 - twilio is a fixture

from app.models import CallFollowUp, SupportCall
from app.support import assistant, telephony

_lines = iter(range(100, 10000))


def configure(client, user, **over):
    cfg = client.get("/api/call-assistant/config", headers=user["headers"]).json()
    body = {k: cfg[k] for k in (
        "enabled", "assistant_name", "greeting", "personality", "speaking_style", "voice_gender", "speaking_rate",
        "business_info", "faqs", "instructions", "restricted_topics", "working_days", "hours_start", "hours_end",
        "after_hours", "forward_number", "screening_rules", "blocked_numbers", "vip_numbers", "recording_enabled",
        "recording_retention_days", "transcript_retention_days", "auto_ticket", "approve_external", "closing_line")}
    body.update(working_days=[0, 1, 2, 3, 4, 5, 6], **over)
    r = client.put("/api/call-assistant/config", headers=user["headers"], json=body)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture()
def line(client):
    """A workspace with its own inbound number (numbers are unique per workspace)."""
    user = make_user(client)
    s = client.get("/api/support/settings", headers=user["headers"]).json()
    number = f"+1415555{next(_lines):04d}"
    s.update(call_window_start="00:00", call_window_end="23:59", company_name="Acme Store", inbound_number=number)
    assert client.put("/api/support/settings", headers=user["headers"], json=s).status_code == 200
    other = make_user(client)
    taken = client.get("/api/support/settings", headers=other["headers"]).json()
    taken["inbound_number"] = number
    assert client.put("/api/support/settings", headers=other["headers"], json=taken).status_code == 409
    user["line"] = number
    return user


def ring(client, user, caller, sid="CAin1"):
    params = {"CallSid": sid, "From": caller, "To": user["line"]}
    sig = telephony.signature("https://api.example.com/api/voice/twilio/inbound", params)
    r = client.post("/api/voice/twilio/inbound", content=urlencode(params),
                    headers={"X-Twilio-Signature": sig, "Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 200, r.text
    return r.text


def last_call(db, user) -> SupportCall:
    db.expire_all()
    return (db.query(SupportCall).filter(SupportCall.user_id == user["user"]["id"])
            .order_by(SupportCall.created_at.desc()).first())


# ------------------------------------------------------------------ pure rules
def test_language_detection_and_hinglish():
    assert assistant.detect_language("எனக்கு உதவி வேண்டும்") == ("ta", False)
    assert assistant.detect_language("মোৰ অৰ্ডাৰ") == ("bn", False)  # Bengali script (Bengali / Assamese)
    assert assistant.detect_language("mera order abhi tak nahi aaya hai") == ("hi", True)
    assert assistant.detect_language("my order has not arrived") == (None, False)


def test_spam_needs_evidence_and_disclosure_is_enforced():
    cfg = assistant.CallAssistantConfig(blocked_numbers='["+919000000001"]', vip_numbers='["+919000000002"]')
    assert assistant.classify(cfg, "+919811111111", None, False)["category"] == "unknown"  # never spam by guess
    assert assistant.classify(cfg, "+919000000001", None, False)["category"] == "potential_spam"
    assert assistant.classify(cfg, "+919000000002", None, False)["category"] == "important"
    assert assistant.classify(cfg, "", None, False, "where is my parcel, tracking says delayed")["category"] == "delivery"
    out = assistant.ensure_disclosure("Welcome to Acme!", "Maya", recording=True)
    assert "AI assistant" in out and "recorded" in out
    ents = assistant.extract([{"role": "customer", "text": "Order ID AB12345, I paid Rs 1,499 on 12/11, mail me at "
                                                            "a@b.co, it's the worst"}])
    assert ents["order_ids"] == ["AB12345"] and ents["amounts"] == ["1,499"] and ents["emails"] == ["a@b.co"]
    assert ents["complaints"]


def test_config_validation_and_switch(client, line):
    h = line["headers"]
    cfg = client.get("/api/call-assistant/config", headers=h).json()
    assert cfg["enabled"] and cfg["screening_rules"]["unknown"] == "ai"
    assert any(lang["code"] == "as" for lang in cfg["languages"])  # Assamese offered
    body = {**{k: cfg[k] for k in ("assistant_name", "hours_start", "hours_end")},
            "screening_rules": {"unknown": "reject"}}
    assert client.put("/api/call-assistant/config", headers=h, json=body).status_code == 422
    st = client.post("/api/call-assistant/toggle", headers=h, json={"enabled": False}).json()
    assert st["enabled"] is False and st["missing"]  # Twilio is not configured in tests: said plainly


# ------------------------------------------------------------------ inbound screening + recording
def test_blocked_number_rejected_only_by_rule(client, line, twilio, db):  # noqa: F811
    configure(client, line, blocked_numbers=["+919000000001"], screening_rules={"potential_spam": "reject"})
    assert "<Reject" in ring(client, line, "+919000000001")
    call = last_call(db, line)
    assert call.outcome == "rejected" and call.category == "potential_spam"
    greeting = ring(client, line, "+919811111111", sid="CAin2")  # an unknown number is answered, not rejected
    assert "<Gather" in greeting and "not a person" in greeting


def test_recording_starts_after_notice_and_stops_on_request(client, line, twilio, db):  # noqa: F811
    configure(client, line, recording_enabled=True, assistant_name="Maya", voice_gender="male", speaking_rate=90)
    xml = ring(client, line, "+919811111111")
    assert "Maya" in xml and "recorded" in xml and 'rate="90%"' in xml and "-B" in xml
    call = last_call(db, line)
    assert not any(p.endswith("/Recordings.json") for p, _ in twilio)  # nothing recorded before the notice
    hook(client, "/api/voice/twilio/gather", call.id, {"CallSid": "CAin1", "SpeechResult": "hello, my parcel"})
    assert any(p.endswith("/Calls/CAin1/Recordings.json") for p, _ in twilio)
    reply = hook(client, "/api/voice/twilio/gather", call.id, {"CallSid": "CAin1", "SpeechResult": "please don't record"})
    assert "stopped the recording" in reply.text
    assert any(p.endswith("/Recordings/Twilio.CURRENT.json") and d.get("Status") == "stopped" for p, d in twilio)
    call = last_call(db, line)
    assert call.recording_status == "stopped" and call.category == "delivery"


def test_ai_off_goes_to_voicemail_then_human_rule_rings_agents(client, line, twilio, db):  # noqa: F811
    h = line["headers"]
    client.post("/api/call-assistant/toggle", headers=h, json={"enabled": False})
    xml = ring(client, line, "+919811111111")
    assert "<Record" in xml and "voicemail-done" in xml
    vm = last_call(db, line)
    hook(client, "/api/voice/twilio/voicemail-done", vm.id,
         {"CallSid": "CAin1", "RecordingSid": "RE1", "RecordingDuration": "14"})
    vm = last_call(db, line)
    assert vm.voicemail and vm.recording_sid == "RE1" and vm.recording_seconds == 14

    client.post("/api/call-assistant/toggle", headers=h, json={"enabled": True})
    configure(client, line, screening_rules={"unknown": "human"})
    agent = client.post("/api/call-assistant/agents", headers=h, json={
        "name": "Ravi", "phone": "+919822222222", "department": "support", "languages": ["en", "hi"]})
    assert agent.status_code == 201, agent.text
    xml = ring(client, line, "+919833333333", sid="CAin3")
    assert "<Dial" in xml and "+919822222222" in xml and "/whisper" in xml and "/dial-done" in xml
    call = last_call(db, line)
    whisper = hook(client, "/api/voice/twilio/whisper", call.id, {"CallSid": "CAleg", "ParentCallSid": "CAin3"})
    assert whisper.status_code == 200 and "Transferred call" in whisper.text
    nobody = hook(client, "/api/voice/twilio/dial-done", call.id, {"CallSid": "CAin3", "DialCallStatus": "no-answer"})
    assert "<Record" in nobody.text  # nobody answered: the caller is not dropped


# ------------------------------------------------------------------ live controls
def test_live_pause_instruct_transfer(client, line, twilio, db):  # noqa: F811
    h = line["headers"]
    ring(client, line, "+919811111111")
    call = last_call(db, line)
    paused = client.post(f"/api/call-assistant/calls/{call.id}/pause", headers=h)
    assert paused.status_code == 200 and paused.json()["paused"]
    path, data = twilio[-1]
    assert path.endswith("/Calls/CAin1.json") and "<Pause" in data["Twiml"]
    held = hook(client, "/api/voice/twilio/gather", call.id, {"CallSid": "CAin1", "SpeechResult": "hello?"})
    assert "<Pause" in held.text  # the AI stays quiet while paused
    note = client.post(f"/api/call-assistant/calls/{call.id}/instruct", headers=h, json={"text": "Offer a callback"})
    assert note.json()["operator_notes"] == ["Offer a callback"]
    assert client.post(f"/api/call-assistant/calls/{call.id}/resume", headers=h).json()["paused"] is False
    back = hook(client, "/api/voice/twilio/hold", call.id, {"CallSid": "CAin1"})
    assert "<Gather" in back.text
    moved = client.post(f"/api/call-assistant/calls/{call.id}/transfer", headers=h, json={"number": "+919844444444"})
    assert moved.status_code == 200 and moved.json()["status"] == "transferred"
    assert "+919844444444" in twilio[-1][1]["Twiml"]


def test_live_controls_need_a_live_call(client, line, db):
    other = make_user(client)
    assert client.post("/api/call-assistant/calls/nope/pause", headers=other["headers"]).status_code == 404


# ------------------------------------------------------------------ after the call: summary, ticket, history
def test_finished_inbound_call_has_summary_ticket_and_history(client, line, twilio, db):  # noqa: F811
    h = line["headers"]
    ring(client, line, "+919811111111")
    call = last_call(db, line)
    hook(client, "/api/voice/twilio/gather", call.id,
         {"CallSid": "CAin1", "SpeechResult": "My refund for order ID AB12345 of Rs 1,499 has not come"})
    hook(client, "/api/voice/twilio/status", call.id, {"CallSid": "CAin1", "CallStatus": "completed"})
    detail = client.get(f"/api/call-assistant/calls/{call.id}", headers=h).json()
    s = detail["summary_data"]
    assert s and s["entities"]["order_ids"] == ["AB12345"] and s["category"] == "support"
    assert any(f["kind"] == "ticket" and f["status"] == "done" for f in detail["followups"])
    assert detail["issue_id"] and detail["read"]

    hist = client.get("/api/call-assistant/calls?q=AB12345", headers=h).json()
    assert hist["total"] == 1 and hist["items"][0]["transcript"] == []
    assert client.get("/api/call-assistant/calls?category=sales", headers=h).json()["total"] == 0
    csv_ = client.get("/api/call-assistant/calls/export.csv", headers=h)
    assert csv_.status_code == 200 and "date,direction,caller" in csv_.text
    txt = client.get(f"/api/call-assistant/calls/{call.id}/transcript.txt", headers=h)
    assert "Caller: My refund" in txt.text
    bulk = client.post("/api/call-assistant/calls/bulk", headers=h, json={"ids": [call.id], "action": "archive"})
    assert bulk.json()["done"] == 1
    assert client.get("/api/call-assistant/calls?box=archived", headers=h).json()["total"] == 1
    kpis = client.get("/api/call-assistant/analytics?days=7", headers=h).json()["kpis"]
    assert kpis["total_calls"] >= 1 and kpis["inbound"] >= 1
    assert client.delete(f"/api/call-assistant/calls/{call.id}", headers=h).status_code == 200


def test_followup_approval_and_analytics_start_empty(client, line, db):
    h = line["headers"]
    assert client.get("/api/call-assistant/analytics", headers=h).json()["kpis"]["total_calls"] == 0
    call = SupportCall(user_id=line["user"]["id"], direction="inbound", mode="phone", status="completed")
    db.add(call)
    db.commit()
    f = CallFollowUp(user_id=line["user"]["id"], call_id=call.id, kind="notify", title="Tell the team",
                     payload='{"text": "x"}', needs_approval=True)
    db.add(f)
    db.commit()
    assert client.get("/api/call-assistant/followups?status=proposed", headers=h).json()[0]["id"] == f.id
    done = client.post(f"/api/call-assistant/followups/{f.id}/approve", headers=h).json()
    assert done["status"] == "done" and done["decided_by"]
    assert client.post(f"/api/call-assistant/followups/{f.id}/approve", headers=h).status_code == 409


async def test_retention_purges_old_transcripts(client, line, db):
    configure(client, line, transcript_retention_days=7)
    old = SupportCall(user_id=line["user"]["id"], direction="inbound", mode="phone", status="completed",
                      transcript='[{"role": "customer", "text": "hi"}]',
                      created_at=datetime.now(UTC) - timedelta(days=10))
    db.add(old)
    db.commit()
    out = await assistant.purge_expired(db)
    db.refresh(old)
    assert out["transcripts"] >= 1 and old.transcript == "[]"
