"""CRM phase 2: requirement understanding + qualifying questions + explainable lead score, the 8-stage pipeline,
customer profile + chat side panel, consent-gated calls, appointments, the automation builder (versions, test runs,
idempotency, no loops, confirmation for customer messaging, pause), campaigns to opted-in customers only, voice notes
without / with speech-to-text, reports, CSV/Excel exports with injection protection, and command history + undo."""
import asyncio
import csv
import io
from datetime import UTC, datetime, timedelta

from conftest import make_user

from app.config import settings
from app.crm import automation, campaigns, commands, inbox, media, understanding, whatsapp
from app.db import SessionLocal
from app.models import (CallLead, CrmAutomationRun, CrmMessage, CrmTask, Notification, SupportCustomer, dumps,
                        loads)
from app.support import telephony


def _sim(client, h, msg, phone="+91 98765 43210", name="Priya Sharma"):
    r = client.post("/api/crm/sandbox/inbound", json={"phone": phone, "name": name, "text": msg}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _auto(client, h, **extra):
    r = client.put("/api/crm/settings", json={"auto_reply": "auto", **extra}, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _thread(client, h, cid):
    return client.get(f"/api/crm/conversations/{cid}", headers=h).json()


def _customer(client, h, name="Priya Sharma"):
    rows = client.get("/api/crm/customers", params={"q": name}, headers=h).json()
    assert rows, name
    return rows[0]


def _future(hours=26):
    return (datetime.now(UTC) + timedelta(hours=hours)).isoformat()


# ------------------------------------------------------------------ understanding
def test_extraction_reads_only_what_the_customer_said():
    found = understanding.extract("Hi, I run a bakery in Pune and need a website for my shop. Budget is around "
                                  "50k and I need it within 2 weeks, it's urgent.")
    assert found["service"] == "website" and found["business_type"] == "bakery"
    assert found["budget"]["amount"] == 50000 and found["timeline"] == "within 2 weeks"
    assert found["location"] == "Pune" and found["urgency"] == "high"
    assert understanding.extract("Our company is called Acme Tools.") == {"company": "Acme Tools"}
    assert "budget" not in understanding.extract("Can you deliver within 2 weeks?")  # a duration is not money
    assert understanding.extract("Hello") == {}
    assert understanding.answer_to_question("A bakery", "business_type") == {"business_type": "bakery"}
    assert understanding.answer_to_question("What do you mean by that?", "budget") == {}
    pts, temp, reasons = understanding.score({"service": "website"}, set(), "neutral")
    assert pts == 30 and temp == "cold" and reasons == ["+20 stated what they need"]
    pts, temp, _ = understanding.score({"service": "x", "budget": {"amount": 1}, "timeline": "asap"}, {"booking"},
                                       "positive")
    assert temp == "hot" and pts == 100


def test_website_enquiry_is_qualified_one_question_at_a_time(client):
    u = make_user(client)
    h = u["headers"]
    _auto(client, h)
    r = _sim(client, h, "Hello, I need a website for my business.")
    assert r["intent"] == "service_request" and r["action"] == "auto_sent", r
    t = _thread(client, h, r["conversation_id"])
    first = [m for m in t["messages"] if m["direction"] == "out"][-1]
    assert first["body"].startswith("(AI assistant)") and understanding.QUESTIONS["business_type"] in first["body"]
    assert first["ai"]["asked"] == "business_type"
    lead = t["profile"]["lead"]
    assert lead["requirements"][0] == {"field": "service", "label": "Service needed", "value": "website"}
    assert "+20 stated what they need" in lead["score_reasons"]

    r2 = _sim(client, h, "A bakery")
    assert r2["intent"] == "qualifying" and r2["lead_id"] == r["lead_id"]
    r3 = _sim(client, h, "around 50k")
    assert r3["intent"] == "qualifying"
    r4 = _sim(client, h, "within 2 weeks")
    t = _thread(client, h, r["conversation_id"])
    outs = [m["body"] for m in t["messages"] if m["direction"] == "out"]
    assert understanding.QUESTIONS["budget"] in outs[1] and understanding.QUESTIONS["timeline"] in outs[2]
    assert "noted your requirements" in outs[3] and "₹50,000" in outs[3]  # grounded: the customer said it
    assert r4["action"] == "auto_sent"
    assert sum("(AI assistant" in b for b in outs) == 1  # identifies itself once
    lead = t["profile"]["lead"]
    assert lead["status"] == "qualified" and lead["missing"] == [] and lead["next_question"] == ""
    assert {f["field"]: f["value"] for f in lead["requirements"]}["business_type"] == "bakery"
    assert lead["score"] == 70 and lead["temperature"] == "hot"
    with SessionLocal() as db:  # the team was told about the new lead
        assert db.query(Notification).filter(Notification.user_id == u["user"]["id"],
                                             Notification.kind == "crm.lead").count() == 1


# ------------------------------------------------------------------ pipeline + profile
def test_eight_stage_pipeline_and_won_deal_makes_a_customer(client):
    u = make_user(client)
    h = u["headers"]
    board = client.get("/api/crm/deals", headers=h).json()
    assert [s["label"] for s in board["stages"]] == ["New lead", "Contacted", "Qualified", "Requirement collected",
                                                      "Proposal sent", "Negotiation", "Won", "Lost"]
    lead = client.post("/api/crm/leads", json={"name": "Ravi", "phone": "+91 90000 11111"}, headers=h).json()
    deal = client.post("/api/crm/leads/" + lead["id"] + "/deal", json={"value": 120000}, headers=h).json()
    moved = client.post(f"/api/crm/deals/{deal['id']}/move", json={"stage": "requirements"}, headers=h).json()
    assert moved["probability"] == 40
    client.post(f"/api/crm/deals/{deal['id']}/move", json={"stage": "won"}, headers=h)
    assert client.get(f"/api/crm/customers/{lead['customer_id']}", headers=h).json()["customer"]["lifecycle"] == \
        "customer"


def test_customer_profile_edit_filters_and_panel(client):
    u = make_user(client)
    h = u["headers"]
    r = _sim(client, h, "Hi there")
    c = _customer(client, h)
    p = client.patch(f"/api/crm/customers/{c['id']}", json={"company": "Sharma Foods", "location": "Pune",
                                                            "tags": ["VIP", "vip", "bakery"], "lifecycle": "prospect",
                                                            "owner": "Asha"}, headers=h)
    assert p.status_code == 200 and p.json()["tags"] == ["VIP", "bakery"] and p.json()["lifecycle"] == "prospect"
    assert client.patch(f"/api/crm/customers/{c['id']}", json={"lifecycle": "royalty"}, headers=h).status_code == 422
    assert client.patch(f"/api/crm/customers/{c['id']}", json={"email": "nope"}, headers=h).status_code == 422
    assert [x["id"] for x in client.get("/api/crm/customers", params={"tag": "vip"}, headers=h).json()] == [c["id"]]
    assert client.get("/api/crm/customers", params={"lifecycle": "customer"}, headers=h).json() == []
    panel = _thread(client, h, r["conversation_id"])["profile"]
    assert panel["customer"]["company"] == "Sharma Foods" and panel["lead"] is None
    assert panel["call"]["allowed"] is False and "No recorded consent for voice calls." in panel["call"]["reasons"]
    other = make_user(client)
    assert client.patch(f"/api/crm/customers/{c['id']}", json={"company": "x"},
                        headers=other["headers"]).status_code == 404


def test_calls_need_consent_and_confirmation(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    _sim(client, h, "Hi")
    c = _customer(client, h)
    no = client.post(f"/api/crm/customers/{c['id']}/call", json={"purpose": "sales", "confirm": True}, headers=h)
    assert no.status_code == 409 and "No recorded consent" in no.json()["detail"]
    with SessionLocal() as db:
        row = db.get(SupportCustomer, c["id"])
        row.channels, row.consent_at = dumps(["voice"]), datetime.now(UTC)
        db.commit()
    monkeypatch.setattr(telephony, "configured", lambda: True)
    body = {"purpose": "sales", "when": _future(), "confirm": False}
    pre = client.post(f"/api/crm/customers/{c['id']}/call", json=body, headers=h).json()
    assert pre["confirm_required"] and "AI assistant" in pre["summary"]
    done = client.post(f"/api/crm/customers/{c['id']}/call", json={**body, "confirm": True}, headers=h).json()
    assert done["queued"] and done["call"]["status"] == "scheduled"  # queued, not "placed"
    past = client.post(f"/api/crm/customers/{c['id']}/call", json={**body, "when": _future(-2), "confirm": True},
                       headers=h)
    assert past.status_code == 422


def test_appointments_book_task_overlap_and_cancel(client):
    u = make_user(client)
    h = u["headers"]
    _sim(client, h, "I'd like a demo of your billing software")
    c = _customer(client, h)
    assert client.post("/api/crm/appointments", json={"customer_id": c["id"], "starts_at": _future(-3)},
                       headers=h).status_code == 422
    a = client.post("/api/crm/appointments", json={"customer_id": c["id"], "kind": "demo", "starts_at": _future()},
                    headers=h)
    assert a.status_code == 200, a.text
    appt = a.json()
    clash = client.post("/api/crm/appointments", json={"customer_id": c["id"], "starts_at": _future(26.2)},
                        headers=h)
    assert clash.status_code == 409
    assert [x["id"] for x in client.get("/api/crm/appointments", headers=h).json()] == [appt["id"]]
    leads = client.get("/api/crm/leads", headers=h).json()
    assert leads[0]["status"] == "visit_booked"
    with SessionLocal() as db:
        task = db.query(CrmTask).filter(CrmTask.dedupe_key == f"appt:{appt['id']}").one()
        assert task.kind == "meeting" and task.status == "open"
    client.patch(f"/api/crm/appointments/{appt['id']}", json={"status": "cancelled"}, headers=h)
    with SessionLocal() as db:
        assert db.query(CrmTask).filter(CrmTask.dedupe_key == f"appt:{appt['id']}").one().status == "cancelled"


# ------------------------------------------------------------------ automations
def test_automation_rules_run_once_log_steps_and_keep_versions(client):
    u = make_user(client)
    h = u["headers"]
    cat = client.get("/api/crm/automations/catalog", headers=h).json()
    assert {t["id"] for t in cat["triggers"]} >= {"message_received", "lead_created", "deal_won", "call_missed"}
    bad = client.post("/api/crm/automations", json={"name": "x", "trigger": "lead_created", "actions": [
        {"type": "add_tag", "tag": "a"}], "conditions": [{"field": "password", "op": "equals", "value": "1"}]},
        headers=h)
    assert bad.status_code == 422
    rule = client.post("/api/crm/automations", json={
        "name": "Web leads", "trigger": "lead_created",
        "conditions": [{"field": "service", "op": "contains", "value": "website"}],
        "actions": [{"type": "add_tag", "tag": "web-lead"},
                    {"type": "create_task", "title": "Call {customer_name} about {service}", "due_hours": 1},
                    {"type": "create_ticket", "title": "Scope {service}", "priority": "low"}]}, headers=h).json()
    assert rule["enabled"] is False and rule["version"] == 1
    loop_guard = client.post("/api/crm/automations", json={"name": "Ticket ping", "trigger": "ticket_created",
                                                           "actions": [{"type": "notify", "title": "Ticket!"}]},
                             headers=h).json()
    client.post(f"/api/crm/automations/{loop_guard['id']}/enable", json={"enabled": True}, headers=h)

    _sim(client, h, "I need a website for my shop", phone="+91 91111 22222", name="Anil Kumar")
    assert client.get("/api/crm/automations/runs", headers=h).json() == []  # disabled rules never run

    on = client.post(f"/api/crm/automations/{rule['id']}/enable", json={"enabled": True}, headers=h)
    assert on.status_code == 200  # no customer messaging: no confirmation needed
    _sim(client, h, "We want a website for our clinic", phone="+91 92222 33333", name="Meena Iyer")
    runs = client.get("/api/crm/automations/runs", params={"automation_id": rule["id"]}, headers=h).json()
    assert len(runs) == 1 and runs[0]["status"] == "ok", runs
    assert [s["status"] for s in runs[0]["detail"]] == ["ok", "ok", "ok"]
    meena = _customer(client, h, "Meena")
    assert meena["tags"] == ["web-lead"]
    with SessionLocal() as db:
        assert db.query(CrmTask).filter(CrmTask.title == "Call Meena Iyer about website").count() == 1
        # actions never fire further triggers: the ticket it created did not run "Ticket ping"
        assert db.query(CrmAutomationRun).filter(CrmAutomationRun.automation_id == loop_guard["id"]).count() == 0
        lead = db.query(CallLead).filter(CallLead.customer_id == meena["id"]).one()
        again = automation.fire(db, u["user"]["id"], "lead_created",
                                automation.lead_payload(lead, db.get(SupportCustomer, meena["id"])), f"lead:{lead.id}")
        assert again == []  # same event: not run twice

    test = client.post(f"/api/crm/automations/{rule['id']}/test", json={"customer_id": meena["id"]},
                       headers=h).json()
    assert test["matched"] and test["detail"][0]["status"] == "would_run"
    assert _customer(client, h, "Meena")["tags"] == ["web-lead"]  # a test changes nothing

    v2 = client.put(f"/api/crm/automations/{rule['id']}", json={"name": "Web + app leads"}, headers=h).json()
    assert v2["version"] == 2 and len(v2["versions"]) == 2
    v3 = client.post(f"/api/crm/automations/{rule['id']}/restore", json={"version": 1}, headers=h).json()
    assert v3["version"] == 3 and v3["name"] == "Web leads"
    other = make_user(client)
    assert client.put(f"/api/crm/automations/{rule['id']}", json={"name": "x"},
                      headers=other["headers"]).status_code == 404


def test_customer_messaging_rules_need_confirmation_respect_window_and_pause(client):
    u = make_user(client)
    h = u["headers"]
    rule = client.post("/api/crm/automations", json={
        "name": "Thanks", "trigger": "message_received",
        "conditions": [{"field": "text", "op": "contains", "value": "thank"}],
        "actions": [{"type": "send_reply", "text": "You're welcome, {customer_name}!"}]}, headers=h).json()
    assert rule["external"] is True
    assert client.post(f"/api/crm/automations/{rule['id']}/enable", json={"enabled": True},
                       headers=h).status_code == 428
    assert client.post(f"/api/crm/automations/{rule['id']}/enable", json={"enabled": True, "confirm": True},
                       headers=h).json()["enabled"] is True
    r = _sim(client, h, "Thank you so much")
    with SessionLocal() as db:
        queued = db.query(CrmMessage).filter(CrmMessage.conversation_id == r["conversation_id"],
                                             CrmMessage.status == "queued").one()
        assert queued.body == "You're welcome, Priya Sharma!" and queued.author == "automation: Thanks"
        assert asyncio.run(automation.deliver_queued(db)) == 1
        db.refresh(queued)
        assert queued.status == "sandbox"  # WhatsApp not connected: stored, never claimed as sent

    _auto(client, h, automation_paused=True)
    r = _sim(client, h, "thanks again")
    assert r["action"] == "none"
    with SessionLocal() as db:
        assert db.query(CrmMessage).filter(CrmMessage.conversation_id == r["conversation_id"],
                                           CrmMessage.status == "queued").count() == 0


# ------------------------------------------------------------------ campaigns
def test_campaigns_reach_only_opted_in_customers(client):
    u = make_user(client)
    h = u["headers"]
    for phone, name in (("+91 93333 00001", "Opted In"), ("+91 93333 00002", "No Consent"),
                        ("+91 93333 00003", "Opted Out")):
        _sim(client, h, "Hi", phone=phone, name=name)
    with SessionLocal() as db:
        for c in db.query(SupportCustomer).filter(SupportCustomer.user_id == u["user"]["id"]):
            if c.name in {"Opted In", "Opted Out"}:
                c.channels, c.consent_at = dumps(["whatsapp"]), datetime.now(UTC)
            if c.name == "Opted Out":
                c.opted_out_at = datetime.now(UTC)
        db.commit()
    camp = client.post("/api/crm/campaigns", json={"name": "Diwali", "template": "diwali_offer",
                                                   "params": ["{name}"]}, headers=h).json()
    assert camp["status"] == "draft" and camp["mode"] == "sandbox"
    pv = client.get(f"/api/crm/campaigns/{camp['id']}/preview", headers=h).json()
    assert pv["count"] == 1 and pv["excluded"] == {"no WhatsApp opt-in": 1, "opted out": 1}
    assert "NOT sent" in pv["note"]
    ask = client.post(f"/api/crm/campaigns/{camp['id']}/start", json={}, headers=h).json()
    assert ask["confirm_required"] is True
    started = client.post(f"/api/crm/campaigns/{camp['id']}/start", json={"confirm": True}, headers=h).json()
    assert started["status"] == "sending" and started["recipients"] == {"pending": 1}
    with SessionLocal() as db:
        assert asyncio.run(campaigns.process(db)) == 1
        msg = db.query(CrmMessage).filter(CrmMessage.kind == "template", CrmMessage.user_id == u["user"]["id"]).one()
        assert msg.status == "sandbox" and "Opted" in msg.body  # {name} filled with the first name
    done = client.get("/api/crm/campaigns", headers=h).json()[0]
    assert done["status"] == "done" and done["recipients"] == {"sandbox": 1}
    assert client.post(f"/api/crm/campaigns/{camp['id']}/stop", headers=h).status_code == 409


# ------------------------------------------------------------------ voice notes
def test_voice_notes_await_credentials_then_get_transcribed(client, monkeypatch):
    u = make_user(client)
    uid = u["user"]["id"]
    with SessionLocal() as db:
        out = asyncio.run(inbox.receive(db, uid, phone="+91 94444 55555", text="", kind="audio",
                                        media={"id": "media-1", "mime_type": "audio/ogg"}, provider_id="wamid.v1"))
        assert out["action"] == "none" and out["intent"] == "media"
        msg = db.get(CrmMessage, out["message_id"])
        assert msg.body == "" and loads(msg.media, {})["stt"].startswith("Awaiting credentials")
        assert db.query(CrmMessage).filter(CrmMessage.conversation_id == out["conversation_id"],
                                           CrmMessage.direction == "out").count() == 0  # AI never guessed
    assert media.stt_status()["configured"] is False

    monkeypatch.setattr(settings, "stt_api_url", "https://stt.example.com/v1")
    monkeypatch.setattr(settings, "stt_api_key", "test-key")
    monkeypatch.setattr(whatsapp, "configured", lambda: True)

    async def fake_download(media_id):
        return b"OggS...", "audio/ogg"

    async def fake_transcribe(audio, mime):
        return "I need a website for my restaurant"

    monkeypatch.setattr(media, "download", fake_download)
    monkeypatch.setattr(media, "transcribe", fake_transcribe)
    monkeypatch.setattr(whatsapp, "send_text", None)  # must not be reached in draft mode
    with SessionLocal() as db:
        out = asyncio.run(inbox.receive(db, uid, phone="+91 94444 55555", text="", kind="audio",
                                        media={"id": "media-2", "mime_type": "audio/ogg"}, provider_id="wamid.v2"))
        msg = db.get(CrmMessage, out["message_id"])
        assert msg.body == "I need a website for my restaurant" and loads(msg.media, {})["transcribed"] is True
        assert out["intent"] == "service_request" and out["action"] == "draft"


# ------------------------------------------------------------------ reports + exports
def test_reports_and_exports_are_safe(client):
    u = make_user(client)
    h = u["headers"]
    client.post("/api/crm/leads", json={"name": "=HYPERLINK(\"http://x\")", "phone": "+91 95555 66666"}, headers=h)
    deal = client.post("/api/crm/deals", json={"title": "Bakery site", "value": 50000}, headers=h).json()
    client.post(f"/api/crm/deals/{deal['id']}/move", json={"stage": "won"}, headers=h)
    rep = client.get("/api/crm/reports", headers=h).json()
    assert rep["deals"]["won"] == 1 and rep["deals"]["revenue"][0]["value"] == 50000
    assert rep["leads"]["created"] == 1 and rep["calls"]["answer_rate"] is None  # no data: null, not a guess
    assert "1 deal(s) won" in rep["summary"]
    r = client.get("/api/crm/export", params={"kind": "leads"}, headers=h)
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    assert rows[0][:3] == ["created_at", "name", "phone"]
    assert rows[1][1].startswith("'=")  # a spreadsheet will not run it as a formula
    assert "•" in rows[1][2]  # phones masked by default
    x = client.get("/api/crm/export", params={"kind": "deals", "format": "xlsx"}, headers=h)
    from openpyxl import load_workbook

    ws = load_workbook(io.BytesIO(x.content)).active
    assert ws["B2"].value == "Bakery site" and ws["D2"].value == "won"
    since = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    later = client.get("/api/crm/export", params={"kind": "leads", "since": since}, headers=h)
    assert len(list(csv.reader(io.StringIO(later.content.decode("utf-8-sig"))))) == 1  # header only


# ------------------------------------------------------------------ command center
def test_command_center_context_history_and_undo(client):
    u = make_user(client)
    h = u["headers"]
    _auto(client, h)
    r = _sim(client, h, "I need a website for my bakery")
    c = _customer(client, h)

    def cmd(text, **extra):
        res = client.post("/api/crm/command", json={"text": text, **extra}, headers=h)
        assert res.status_code == 200, res.text
        return res.json()

    paused = cmd("Stop automatic replies")
    assert paused["intent"] == "pause_automation" and paused["can_undo"]
    assert client.get("/api/crm/settings", headers=h).json()["automation_paused"] is True
    assert _sim(client, h, "hello?")["action"] == "none"
    undone = client.post(f"/api/crm/commands/{paused['log_id']}/undo", headers=h).json()
    assert undone["undone"] and client.get("/api/crm/settings", headers=h).json()["automation_paused"] is False
    assert client.post(f"/api/crm/commands/{paused['log_id']}/undo", headers=h).status_code == 409

    cmd("pause automation")
    ask = cmd("resume automatic replies")
    assert ask["confirm"] and client.get("/api/crm/settings", headers=h).json()["automation_paused"] is True
    cmd("", confirm=ask["confirm"]["token"])
    assert client.get("/api/crm/settings", headers=h).json()["automation_paused"] is False

    f = cmd("create a follow-up task for the customer tomorrow at 11 am", customer_id=c["id"])
    assert f["intent"] == "follow_up_task" and f["items"][0]["customer"]["id"] == c["id"]
    client.post(f"/api/crm/commands/{f['log_id']}/undo", headers=h)
    with SessionLocal() as db:
        assert db.get(CrmTask, f["items"][0]["id"]).status == "cancelled"

    t = cmd("transfer this customer to a human")  # context remembered from the last command
    assert t["intent"] == "transfer" and _thread(client, h, r["conversation_id"])["mode"] == "human"
    client.post(f"/api/crm/commands/{t['log_id']}/undo", headers=h)
    assert _thread(client, h, r["conversation_id"])["mode"] == "ai"

    m = cmd("schedule a meeting with Priya Sharma tomorrow at 4 pm")
    assert m["intent"] == "schedule_meeting" and m["items"][0]["kind"] == "meeting"
    why = cmd("why did the customer not convert")
    assert why["intent"] == "why_not_converted" and "not a certain cause" in why["reply"]
    assert any("budget" in x for x in why["data"]["reasons"])
    call = cmd("call the customer")
    assert call["intent"] == "call_customer" and "can't call" in call["reply"] and not call.get("confirm")
    exp = cmd("export leads to excel this month")
    assert exp["download"]["kind"] == "leads" and exp["download"]["format"] == "xlsx" and exp["download"]["since"]
    assert cmd("show failed messages")["intent"] == "failed_messages"
    assert cmd("show high-priority customers")["intent"] == "high_priority"
    rev = cmd("what is this month's revenue")
    assert rev["intent"] == "revenue" and "this month" in rev["reply"]
    assert cmd("generate weekly report")["intent"] == "weekly_report"
    hist = client.get("/api/crm/commands/history", headers=h).json()
    assert hist[0]["intent"] == "weekly_report" and any(x["status"] == "undone" for x in hist)
    other = make_user(client)
    assert client.post(f"/api/crm/commands/{m['log_id']}/undo", headers=other["headers"]).status_code == 404


def test_new_command_patterns():
    p = commands.parse
    assert p("stop automatic replies")[0] == "pause_automation"
    assert p("Resume automatic replies")[0] == "resume_automation"
    assert p("why hasn't Rahul converted")[1]["name"] == "Rahul"
    assert p("book a site visit with Anita Rao on friday at 11 am")[1]["kind"] == "site visit"
    assert p("call Priya")[0] == "call_customer"
    assert p("schedule a callback with Rahul tomorrow")[0] == "callback"  # phase 1 pattern still wins
    assert p("export customers")[1]["what"] == "customers"
    assert p("today's revenue")[0] == "revenue"
