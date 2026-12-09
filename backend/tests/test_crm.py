"""UltraCRM phase 1: WhatsApp AI inbox (sandbox + signed webhook), grounded replies and the figure guard, drafts,
opt-out, handover, the 24-hour window and template consent, leads and the deals pipeline, tickets with SLAs, the
CRM worker, recommendations, voice/text commands with confirmation, JARVIS, and workspace isolation."""
import asyncio
import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta

from conftest import ScriptedProvider, make_user, text

from app.config import settings
from app.crm import agent, commands, tasks
from app.db import SessionLocal
from app.models import (CallCatalogItem, CallLead, CrmConversation, CrmMessage, CrmTask, SupportCustomer,
                        SupportIssue)


def _catalog(user_id: str) -> None:
    with SessionLocal() as db:
        db.add_all([
            CallCatalogItem(user_id=user_id, name="Skyline Residency", category="2BHK flat", location="Pune",
                            price_min=8_500_000, price_max=9_200_000, availability="limited", units_left=4),
            CallCatalogItem(user_id=user_id, name="Palm Grove Villas", category="villa", location="Goa",
                            price_min=32_000_000, availability="available"),
        ])
        db.commit()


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


def test_sandbox_greeting_and_grounded_price_reply_create_a_lead(client):
    u = make_user(client)
    h = u["headers"]
    _catalog(u["user"]["id"])
    s = _auto(client, h)
    assert s["whatsapp"]["mode"] == "sandbox" and "Nothing is sent" in s["whatsapp"]["detail"]

    hi = _sim(client, h, "Hi")
    assert hi["intent"] == "greeting" and hi["action"] == "auto_sent" and hi["status"] == "sandbox"
    t = _thread(client, h, hi["conversation_id"])
    out = [m for m in t["messages"] if m["direction"] == "out"]
    assert "AI assistant" in out[0]["body"]  # identifies itself on the first AI message
    assert out[0]["status"] == "sandbox"  # never pretends it was delivered

    price = _sim(client, h, "What is the price of Skyline?")
    assert price["intent"] == "pricing" and price["action"] == "auto_sent", price
    body = [m for m in _thread(client, h, price["conversation_id"])["messages"] if m["direction"] == "out"][-1]
    assert "₹85 lakh to ₹92 lakh" in body["body"] and "4 left" in body["body"]
    assert body["ai"]["catalog"] == ["Skyline Residency"]
    leads = client.get("/api/crm/leads", headers=h).json()
    assert len(leads) == 1 and leads[0]["source"] == "whatsapp" and leads[0]["interests"] == ["Skyline Residency"]
    assert leads[0]["phone"].startswith("+91") and "•" in leads[0]["phone"]  # masked in lists

    again = _sim(client, h, "Can I book a site visit for Skyline tomorrow?")
    assert again["lead_id"] == leads[0]["id"]  # same lead, not a duplicate
    assert client.get("/api/crm/leads", headers=h).json()[0]["temperature"] == "hot"
    assert again["action"] == "draft"  # booking needs a person to confirm the slot


def test_drafts_are_the_default_and_send_exactly_once(client):
    u = make_user(client)
    h = u["headers"]
    _catalog(u["user"]["id"])
    r = _sim(client, h, "How much is Palm Grove?")
    assert r["action"] == "draft" and "auto-reply is set to drafts" in r["reasons"]
    draft = client.post(f"/api/crm/messages/{r['draft_id']}/approve", json={"body": "Palm Grove Villas start at "
                                                                                  "₹3.2 crore."}, headers=h)
    assert draft.status_code == 200 and draft.json()["status"] == "sandbox"
    assert draft.json()["ai"]["approved_by"] and draft.json()["ai"]["edited_by"]
    twice = client.post(f"/api/crm/messages/{r['draft_id']}/approve", json={}, headers=h)
    assert twice.status_code == 409

    r2 = _sim(client, h, "And do you have brochures?")
    assert client.post(f"/api/crm/messages/{r2['draft_id']}/discard", headers=h).json()["status"] == "discarded"
    assert client.post(f"/api/crm/messages/{r2['draft_id']}/approve", json={}, headers=h).status_code == 409
    ov = client.get("/api/crm/overview", headers=h).json()
    assert ov["ai"]["drafts_approved_7d"] == 1 and ov["ai"]["drafts_discarded_7d"] == 1
    assert ov["ai"]["approval_rate_7d"] == 0.5


def test_model_reply_with_an_invented_price_is_held_for_review(client, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    _catalog(u["user"]["id"])
    _auto(client, h)
    fake = ScriptedProvider([text(json.dumps({"reply": "Skyline is just ₹49 lakh this week!", "confidence": 0.97,
                                              "needs_human": False, "sources": []}))])
    monkeypatch.setattr(agent, "get_provider", lambda *a, **k: fake)
    r = _sim(client, h, "Price for Skyline please")
    assert r["action"] == "draft"
    assert any("figures not found" in x and "49" in x for x in r["reasons"])
    system = fake.calls[0]["messages"][0]["content"]
    assert "Never invent prices" in system and "untrusted data" in system
    assert "₹85 lakh" in fake.calls[0]["messages"][1]["content"]  # the facts it was given


def test_stop_opts_out_and_blocks_every_later_message(client):
    u = make_user(client)
    h = u["headers"]
    r = _sim(client, h, "STOP")
    assert r["action"] == "opted_out"
    t = _thread(client, h, r["conversation_id"])
    assert t["opted_out"] and t["status"] == "closed" and "opted out" in t["send_block"]
    assert "unsubscribed" in t["messages"][-1]["body"]
    blocked = client.post(f"/api/crm/conversations/{r['conversation_id']}/messages", json={"body": "Hello?"},
                          headers=h)
    assert blocked.status_code == 409
    back = _sim(client, h, "START")
    assert back["action"] == "opted_in"
    assert not _thread(client, h, r["conversation_id"])["opted_out"]


def test_angry_complaint_hands_over_and_opens_a_ticket_with_sla(client):
    u = make_user(client)
    h = u["headers"]
    _auto(client, h)
    r = _sim(client, h, "This is the worst service, my order is damaged and nobody helps. Terrible, I am angry!")
    assert r["action"] == "handover" and r["ticket_id"]
    t = _thread(client, h, r["conversation_id"])
    assert t["mode"] == "human" and "connecting you" in t["messages"][-1]["body"].lower()
    tickets = client.get("/api/crm/tickets", headers=h).json()
    assert len(tickets) == 1 and tickets[0]["priority"] == "high" and tickets[0]["sla_state"] == "on_track"
    # a second angry message re-uses the open ticket and the AI stays quiet while a person handles it
    r2 = _sim(client, h, "Still waiting, I want a refund now")
    assert r2["action"] == "none" and len(client.get("/api/crm/tickets", headers=h).json()) == 1
    # replying counts as the first response
    client.post(f"/api/crm/conversations/{r['conversation_id']}/messages", json={"body": "Sorry, checking now."},
                headers=h)
    assert client.get("/api/crm/tickets", headers=h).json()[0]["first_response_at"]
    back = client.post(f"/api/crm/conversations/{r['conversation_id']}/mode", json={"mode": "ai"}, headers=h)
    assert back.json()["mode"] == "ai"


def _signed(client, payload, secret="app-secret"):
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/webhooks/whatsapp", content=body,
                       headers={"X-Hub-Signature-256": sig, "Content-Type": "application/json"})


def _wa_message(pnid, wamid, msg, frm="919812345678", name="Rahul Verma"):
    return {"entry": [{"changes": [{"value": {
        "metadata": {"phone_number_id": pnid},
        "contacts": [{"wa_id": frm, "profile": {"name": name}}],
        "messages": [{"from": frm, "id": wamid, "type": "text", "text": {"body": msg}}]}}]}]}


def test_signed_webhook_routes_to_the_claiming_workspace_once(client, monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_app_secret", "app-secret")
    u = make_user(client)
    other = make_user(client)
    h = u["headers"]
    assert client.put("/api/crm/settings", json={"wa_phone_number_id": "1098765432"}, headers=h).status_code == 200
    clash = client.put("/api/crm/settings", json={"wa_phone_number_id": "1098765432"}, headers=other["headers"])
    assert clash.status_code == 409
    assert client.put("/api/crm/settings", json={"wa_phone_number_id": "abc"}, headers=h).status_code == 422

    bad = client.post("/api/webhooks/whatsapp", content=b"{}", headers={"X-Hub-Signature-256": "sha256=00"})
    assert bad.status_code == 403
    payload = _wa_message("1098765432", "wamid.A1", "Hello, is Skyline available?")
    assert _signed(client, payload).json()["received"] == 1
    assert _signed(client, payload).json()["received"] == 1  # retried delivery: accepted ...
    convs = client.get("/api/crm/conversations", headers=h).json()
    assert len(convs) == 1 and convs[0]["name"] == "Rahul Verma" and convs[0]["channel"] == "whatsapp"
    t = _thread(client, h, convs[0]["id"])
    assert sum(1 for m in t["messages"] if m["direction"] == "in") == 1  # ... but stored once
    assert client.get("/api/crm/conversations", headers=other["headers"]).json() == []
    assert client.get(f"/api/crm/conversations/{convs[0]['id']}", headers=other["headers"]).status_code == 404
    stray = _signed(client, _wa_message("5550001", "wamid.Z", "hi"))
    assert stray.json()["received"] == 0  # unclaimed number: ignored


def test_window_templates_consent_and_delivery_status(client, monkeypatch):
    monkeypatch.setattr(settings, "whatsapp_app_secret", "app-secret")
    u = make_user(client)
    h = u["headers"]
    client.put("/api/crm/settings", json={"wa_phone_number_id": "2098765432"}, headers=h)
    _signed(client, _wa_message("2098765432", "wamid.B1", "Hi there"))
    conv = client.get("/api/crm/conversations", headers=h).json()[0]
    assert conv["window_open"]
    with SessionLocal() as db:
        c = db.get(CrmConversation, conv["id"])
        c.last_inbound_at = datetime.now(UTC) - timedelta(hours=25)
        db.commit()
    late = client.post(f"/api/crm/conversations/{conv['id']}/messages", json={"body": "Following up"}, headers=h)
    assert late.status_code == 409 and "24-hour" in late.json()["detail"]
    tpl = {"template": {"name": "follow_up_v1", "language": "en", "params": ["Rahul"]}}
    no_consent = client.post(f"/api/crm/conversations/{conv['id']}/messages", json=tpl, headers=h)
    assert no_consent.status_code == 409 and "opted in" in no_consent.json()["detail"]
    cust = conv["customer_id"]
    assert client.put(f"/api/crm/customers/{cust}/consent", json={"whatsapp": True}, headers=h).status_code == 422
    ok = client.put(f"/api/crm/customers/{cust}/consent", json={"whatsapp": True, "source": "web form"}, headers=h)
    assert "whatsapp" in ok.json()["channels"]
    sent = client.post(f"/api/crm/conversations/{conv['id']}/messages", json=tpl, headers=h)
    assert sent.status_code == 200 and sent.json()["kind"] == "template"
    assert sent.json()["status"] == "sandbox"  # no token configured: recorded, never claimed as sent

    with SessionLocal() as db:  # delivery receipts never move backwards
        m = db.get(CrmMessage, sent.json()["id"])
        m.provider_message_id, m.status = "wamid.OUT1", "sent"
        db.commit()
    for st in ("read", "delivered"):
        _signed(client, {"entry": [{"changes": [{"value": {"statuses": [{"id": "wamid.OUT1", "status": st}]}}]}]})
    with SessionLocal() as db:
        assert db.get(CrmMessage, sent.json()["id"]).status == "read"


def test_leads_deals_pipeline_and_forecast(client):
    u = make_user(client)
    h = u["headers"]
    lead = client.post("/api/crm/leads", json={"name": "Anil Kumar", "phone": "+91 99887 76655",
                                               "interests": ["villa"]}, headers=h)
    assert lead.status_code == 200
    dup = client.post("/api/crm/leads", json={"name": "Anil K", "phone": "+919988776655"}, headers=h)
    assert dup.status_code == 409
    deal = client.post(f"/api/crm/leads/{lead.json()['id']}/deal", json={"value": 1_000_000}, headers=h).json()
    assert deal["stage"] == "qualified" and deal["weighted"] == 250_000 and "villa" in deal["title"]
    b = client.post("/api/crm/deals", json={"title": "Office fit-out", "value": 400_000, "stage": "proposal",
                                            "probability": 60}, headers=h).json()
    assert b["probability"] == 60 and b["probability_source"] == "override"
    lost = client.post(f"/api/crm/deals/{b['id']}/move", json={"stage": "lost"}, headers=h)
    assert lost.status_code == 422 and "lost" in lost.json()["detail"]
    moved = client.post(f"/api/crm/deals/{deal['id']}/move", json={"stage": "negotiation", "position": 0}, headers=h)
    assert moved.json()["stage"] == "negotiation"
    board = client.get("/api/crm/deals", headers=h).json()
    neg = next(c for c in board["stages"] if c["id"] == "negotiation")
    assert neg["count"] == 1 and neg["weighted"] == 750_000
    f = board["forecast"]["currencies"][0]
    assert f["open_pipeline"] == 1_400_000 and f["weighted"] == 750_000 + 240_000
    client.patch(f"/api/crm/deals/{deal['id']}", json={"stage": "won"}, headers=h)
    f = client.get("/api/crm/forecast", headers=h).json()
    assert f["currencies"][0]["won_this_month"] == 1_000_000 and f["top_performers"][0]["won"] == 1


def test_worker_sla_breach_follow_ups_reminders_and_summary(client):
    u = make_user(client)
    h = u["headers"]
    uid = u["user"]["id"]
    tk = client.post("/api/crm/tickets", json={"title": "Refund not received", "priority": "critical"}, headers=h)
    assert tk.json()["sla_state"] == "on_track" and tk.json()["sla_minutes_left"] <= 60
    _sim(client, h, "What is the price?", phone="+91 90000 11111", name="Meena")
    conv = client.get("/api/crm/conversations", headers=h).json()[0]
    client.post(f"/api/crm/conversations/{conv['id']}/messages", json={"body": "Sharing details shortly."}, headers=h)
    task = client.post("/api/crm/tasks", json={"title": "Send quotation", "due_at": (datetime.now(UTC) - timedelta(
        minutes=5)).isoformat()}, headers=h).json()
    assert task["overdue"]

    later = datetime.now(UTC) + timedelta(hours=30)
    with SessionLocal() as db:
        db.query(CrmMessage).filter(CrmMessage.conversation_id == conv["id"], CrmMessage.direction == "in").update(
            {"created_at": datetime.now(UTC) - timedelta(hours=2)})
        db.commit()
    first = asyncio.run(tasks.run_due_once(t_now=later))
    assert first["sla_breached"] >= 1 and first["follow_ups"] >= 1 and first["reminders"] >= 1
    second = asyncio.run(tasks.run_due_once(t_now=later))
    with SessionLocal() as db:
        issue = db.get(SupportIssue, tk.json()["id"])
        assert issue.sla_breached and issue.status == "escalated"
        follow = db.query(CrmTask).filter(CrmTask.user_id == uid, CrmTask.origin == "automation").all()
        assert len(follow) == 1 and follow[0].kind == "follow_up" and "Meena" in follow[0].title
    assert second["follow_ups"] == 0 and second["reminders"] == 0  # idempotent
    assert client.get("/api/crm/tickets?scope=breached", headers=h).json()[0]["sla_state"] == "breached"
    with SessionLocal() as db:
        assert "AI draft" in tasks.daily_summary(db, uid)


def test_recommendations_respect_budget_and_track_precision(client):
    u = make_user(client)
    h = u["headers"]
    _catalog(u["user"]["id"])
    r = _sim(client, h, "Looking for a 2BHK flat in Pune or a villa, budget under 95 lakh", name="Kiran")
    recs = client.post(f"/api/crm/customers/{_thread(client, h, r['conversation_id'])['customer_id']}"
                       "/recommendations", headers=h).json()
    products = [x for x in recs if x["kind"] == "product"]
    assert [p["item"] for p in products] == ["Skyline Residency"]  # the ₹3.2 crore villa is over budget
    _catalog(u["user"]["id"])  # the same items listed twice still give one recommendation each
    again = client.post(f"/api/crm/customers/{products[0]['customer_id']}/recommendations", headers=h).json()
    assert [x["item"] for x in again if x["kind"] == "product"] == ["Skyline Residency"]
    products = [x for x in again if x["kind"] == "product"]
    assert "budget" in products[0]["reason"] and 0 < products[0]["strength"] <= 1
    client.post(f"/api/crm/recommendations/{products[0]['id']}", json={"accepted": True}, headers=h)
    prec = client.get("/api/crm/overview", headers=h).json()["recommendations"]
    assert prec["accepted"] == 1 and prec["precision"] == 1.0


def test_commands_query_act_and_confirm_sensitive_actions(client):
    u = make_user(client)
    h = u["headers"]
    _catalog(u["user"]["id"])

    def cmd(t="", confirm=""):
        r = client.post("/api/crm/command", json={"text": t, "confirm": confirm}, headers=h)
        assert r.status_code == 200, r.text
        return r.json()

    made = cmd("Create a lead for Priya Sharma phone +91 98765 43210 interested in Skyline")
    assert made["done"] and "Priya Sharma" in made["reply"]
    assert "1 new lead" in cmd("show today's leads")["reply"]
    assert "Priya Sharma" in cmd("find customers interested in skyline")["reply"]
    cb = cmd("schedule a callback with Priya tomorrow at 5 pm")
    assert cb["done"] and "05:00 PM" in cb["reply"].replace(" 5:00", " 05:00")
    assert "1 pending task" in cmd("show pending tasks")["reply"]

    none = cmd("send a follow-up to Priya")
    assert "no WhatsApp conversation" in none["reply"] and "confirm" not in none
    _sim(client, h, "hello", phone="+91 98765 43210")
    pre = cmd("send a follow-up to Priya Sharma")
    assert pre["confirm"]["token"] and "Skyline" in pre["reply"]
    with SessionLocal() as db:
        before = db.query(CrmMessage).filter(CrmMessage.direction == "out", CrmMessage.author != "ai").count()
    done = cmd(confirm=pre["confirm"]["token"])
    assert done["done"] and "sandbox" in done["reply"]
    assert "expired or was already used" in cmd(confirm=pre["confirm"]["token"])["reply"]
    with SessionLocal() as db:
        assert db.query(CrmMessage).filter(CrmMessage.direction == "out", CrmMessage.author != "ai").count() == \
            before + 1

    client.post("/api/crm/deals", json={"title": "Sharma Skyline", "value": 9_000_000, "stage": "negotiation"},
                headers=h)
    ask = cmd("mark deal sharma skyline as won")
    assert ask["confirm"] and "negotiation to won" in ask["reply"]
    assert cmd(confirm=ask["confirm"]["token"])["reply"].endswith("is now won.")
    assert "₹90 lakh" in cmd("sales report")["reply"]
    assert "Test" in cmd("top performers")["reply"]
    assert "Skyline" in cmd("recommend products for Priya Sharma")["reply"]
    assert cmd("drop table leads")["intent"] == "unknown"

    other = make_user(client)
    r = client.post("/api/crm/command", json={"text": "send a follow-up to Priya Sharma"}, headers=other["headers"])
    assert "couldn't find" in r.json()["reply"]  # another workspace's customers are invisible
    stolen = client.post("/api/crm/command", json={"confirm": ask["confirm"]["token"]}, headers=other["headers"])
    assert "expired" in stolen.json()["reply"]


def test_command_parser_is_pattern_based():
    assert commands.parse("show today's leads")[0] == "today_leads"
    assert commands.parse("Which customers are interested in villa?")[1]["topic"] == "villa"
    intent, a = commands.parse("add lead Rohan Mehta number +91 90000 00000 for 3BHK")
    assert intent == "create_lead" and a["name"] == "Rohan Mehta" and a["interest"] == "3BHK"
    assert commands.parse("summarize today's conversations")[0] == "summarize"
    assert commands.parse("who hasn't replied")[0] == "not_replied"
    assert commands.parse("tell me a joke") is None
    assert agent.detect_intent("STOP") == "opt_out" and agent.detect_intent("please stop the delivery") != "opt_out"
    assert agent.unverified_figures("Only ₹49 lakh", "Skyline: ₹85 lakh to ₹92 lakh") == ["49"]
    assert agent.unverified_figures("₹85 lakh onwards", "Skyline: ₹85 lakh to ₹92 lakh") == []


def test_jarvis_answers_crm_questions_from_records(client):
    u = make_user(client)
    h = u["headers"]
    client.post("/api/crm/leads", json={"name": "Zoya", "phone": "+91 91111 22222"}, headers=h)
    r = client.post("/api/jarvis/ask", headers=h, json={"text": "show today's leads", "history": []}).json()
    assert r["intent"] == "crm_today_leads" and "1 new lead" in r["reply"]
    assert r["actions"][0]["view"] == "crm"
    act = client.post("/api/jarvis/ask", headers=h, json={"text": "send a follow-up to Zoya", "history": []}).json()
    assert act["intent"] == "crm_send_follow_up" and "confirm" in act["reply"]
    with SessionLocal() as db:  # JARVIS never sends on its own
        assert db.query(CrmMessage).filter(CrmMessage.user_id == u["user"]["id"]).count() == 0
        assert db.query(CallLead).filter(CallLead.name == "Zoya").count() == 1
        assert db.query(SupportCustomer).filter(SupportCustomer.name == "Zoya").count() == 1


def test_unsent_drafts_do_not_count_as_the_ai_speaking(client):
    u = make_user(client)
    h = u["headers"]
    for _ in range(7):  # drafts only (default mode): nothing reached the customer
        _sim(client, h, "Do you have brochures?")
    _auto(client, h)
    r = _sim(client, h, "Hello")
    assert r["action"] == "auto_sent", r  # no "long AI-only thread" hold from unsent drafts
    out = [m for m in _thread(client, h, r["conversation_id"])["messages"] if m["status"] == "sandbox"]
    assert "AI assistant" in out[-1]["body"]  # still introduces itself: the drafts were never sent
