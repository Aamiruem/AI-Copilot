"""AI call agent for every call type: playbooks, catalog answers, lead qualification, bookings, details, follow-ups,
reminders, surveys, CRM webhook and the shared safety rules. Runs WITHOUT a language model (rule-based engine)."""
import hashlib
import hmac
import io
import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.models import CallAppointment, CallLead, SupportCall, SupportCustomer
from app.support import leads, playbooks, sales

CONSENTED = {"name": "Rahul Mehta", "phone": "+919812345678", "email": "rahul@example.com", "language": "en",
             "channels": ["voice", "sms"], "consent_source": "Website enquiry form, 2026-12-01"}
NOW = datetime(2026, 12, 2, 6, 30, tzinfo=UTC)  # Wednesday 12:00 IST


@pytest.fixture()
def realty(client, user):
    """A real-estate workspace: whole-day calling window, two projects in the catalog, one consented customer."""
    h = user["headers"]
    s = client.get("/api/support/settings", headers=h).json()
    s.update(call_window_start="00:00", call_window_end="23:59", company_name="Skyline Homes", industry="real_estate",
             inbound_purpose="sales", follow_up_days=2)
    r = client.put("/api/support/settings", headers=h, json=s)
    assert r.status_code == 200, r.text
    for item in (
        {"name": "Skyline Heights", "category": "3BHK flat", "location": "Whitefield, Bengaluru", "price_min": 8.5e6,
         "price_max": 1.2e7, "price_note": "onwards", "availability": "limited", "units_left": 6},
        {"name": "Green Valley Villas", "category": "villa", "location": "Sarjapur, Bengaluru", "price_min": 2.4e7,
         "availability": "available"},
    ):
        assert client.post("/api/support/catalog", headers=h, json=item).status_code == 201
    c = client.post("/api/support/customers", headers=h, json=CONSENTED)
    assert c.status_code == 201, c.text
    return {"h": h, "customer": c.json()}


def say(client, h, call_id, text):
    r = client.post(f"/api/support/calls/{call_id}/turn", headers=h, json={"text": text})
    assert r.status_code == 200, r.text
    return r.json()


def start(client, h, customer_id, purpose="sales", **extra):
    r = client.post("/api/support/calls", headers=h,
                    json={"customer_id": customer_id, "mode": "browser", "purpose": purpose, **extra})
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------ understanding (pure functions)
@pytest.mark.parametrize("said,expected", [
    ("tomorrow at 11 am", datetime(2026, 12, 3, 11, 0)),
    ("saturday evening", datetime(2026, 12, 5, 17, 0)),
    ("15th dec 4:30 pm", datetime(2026, 12, 15, 16, 30)),
    ("kal shaam 5 baje", datetime(2026, 12, 3, 17, 0)),
    ("day after tomorrow morning", datetime(2026, 12, 4, 11, 0)),
])
def test_parse_when_in_business_time(said, expected):
    got = sales.parse_when(said, NOW, 330)
    assert got is not None and (got + timedelta(minutes=330)).replace(tzinfo=None) == expected


def test_parse_when_none_and_money_formatting():
    assert sales.parse_when("I just want the brochure", NOW, 330) is None
    item = {"name": "X", "price_min": 8.5e6, "price_max": 1.2e7, "currency": "INR", "price_note": "onwards"}
    assert sales.price_text(item) == "₹85 lakh to ₹1.2 crore onwards"
    assert sales.fmt_money(950000) == "₹9.5 lakh" and sales.fmt_money(12000, "USD") == "USD 12,000"


def test_extract_and_score_real_estate():
    pb = playbooks.get("real_estate")
    items = [{"name": "Skyline Heights", "location": "Whitefield, Bengaluru"}]
    got = sales.extract(pb, items, "My name is Anita. I need a 3 BHK in Whitefield, budget 1.2 crore, with a home "
                                   "loan, within 3 months, for my family")
    assert got["name"] == "Anita" and got["location"] == "Whitefield" and got["budget"] == "1.2 crore"
    assert got["type"].lower() == "3 bhk" and got["financing"] == "home loan" and got["timeline"] == "within 3 months"
    assert got["purpose"] == "for my family"
    s, temp = sales.score(pb, got, ["Skyline Heights"], booked=False)
    assert s >= 70 and temp == "hot"
    assert sales.score(pb, {}, [], booked=False) == (0, "cold")


def test_every_industry_has_a_playbook_and_languages_have_voices():
    for key in ("real_estate", "healthcare", "education", "automobile", "hospitality", "salon_spa",
                "insurance_finance", "retail", "general"):
        pb = playbooks.get(key)
        assert pb.fields and pb.booking and pb.items
    assert playbooks.get("unknown").id == "general"
    assert len(playbooks.LANGUAGES) >= 15 and playbooks.LANGUAGES["ta"][1] == "ta-IN"


# ------------------------------------------------------------------ the real-estate flow from the ad
def test_sales_call_answers_qualifies_books_and_offers_details(client, realty, db):
    h, cust = realty["h"], realty["customer"]
    call = start(client, h, cust["id"])
    opening = call["transcript"][0]["text"]
    assert "AI assistant" in opening and "Skyline Homes" in opening and "site visit" in opening

    r = say(client, h, call["id"], "Yes. What is the price of Skyline Heights?")
    reply = r["turn"]["say"] if "turn" in r else r["say"]
    assert "₹85 lakh to ₹1.2 crore" in reply and "only 6 left" in reply  # from the catalog, never invented

    say(client, h, call["id"], "I want a 3 BHK in Whitefield, budget around 1.2 crore, within 3 months")
    r = say(client, h, call["id"], "Can I visit on Saturday at 11 am?")
    reply = r["turn"]["say"] if "turn" in r else r["say"]
    assert "Saturday" in reply and "11:00 AM" in reply and "confirm" in reply.lower()
    r = say(client, h, call["id"], "Yes please")
    reply = r["turn"]["say"] if "turn" in r else r["say"]
    assert "is booked" in reply and "details" in reply
    r = say(client, h, call["id"], "Yes, send them")
    reply = r["turn"]["say"] if "turn" in r else r["say"]
    assert "team" in reply  # no SMS / email configured in tests: an honest promise, not "sent"

    db.expire_all()
    lead = db.query(CallLead).filter(CallLead.customer_id == cust["id"]).one()
    req = json.loads(lead.requirements)
    assert req["budget"] == "1.2 crore" and req["location"] == "Whitefield" and "Skyline Heights" in lead.interests
    assert lead.status == "visit_booked" and lead.temperature == "hot" and lead.score >= 70
    appt = db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id).one()
    assert appt.kind == "site visit" and appt.item == "Skyline Heights"
    assert "send them manually" in lead.notes
    ended = db.get(SupportCall, call["id"])
    assert ended.status == "completed" and ended.purpose == "sales" and ended.lead_id == lead.id
    # the day-before reminder call is queued for the booking, unless that moment has already passed
    # ("Saturday" asked on a Friday is tomorrow: no reminder call is placed in the past)
    starts = appt.starts_at if appt.starts_at.tzinfo else appt.starts_at.replace(tzinfo=UTC)
    expected = 1 if starts - timedelta(days=1) > datetime.now(UTC) + timedelta(hours=2) else 0
    reminders = db.query(SupportCall).filter(SupportCall.lead_id == lead.id, SupportCall.purpose == "reminder")
    assert reminders.count() == expected

    listed = client.get("/api/support/leads", headers=h).json()
    assert listed["funnel"]["leads"] == 1 and listed["funnel"]["booked"] == 1
    assert listed["leads"][0]["appointments"][0]["item"] == "Skyline Heights"


def test_warm_lead_gets_an_automatic_follow_up_and_not_interested_does_not(client, realty, db):
    h, cust = realty["h"], realty["customer"]
    call = start(client, h, cust["id"])
    say(client, h, call["id"], "Yes")
    say(client, h, call["id"], "Looking in Whitefield, budget 1 crore, within 3 months")
    say(client, h, call["id"], "Thanks, that's all for now, bye")
    db.expire_all()
    lead = db.query(CallLead).filter(CallLead.customer_id == cust["id"]).one()
    assert lead.status == "follow_up" and lead.next_follow_up_at is not None
    assert db.query(SupportCall).filter(SupportCall.lead_id == lead.id, SupportCall.purpose == "follow_up").count() == 1

    other = client.post("/api/support/customers", headers=h, json={**CONSENTED, "phone": "+919800000001"}).json()
    call2 = start(client, h, other["id"])
    r = say(client, h, call2["id"], "Not interested, thank you")
    assert "won't trouble you" in (r.get("turn") or r)["say"]
    db.expire_all()
    lead2 = db.query(CallLead).filter(CallLead.customer_id == other["id"]).one()
    assert lead2.status == "not_interested"
    assert db.query(SupportCall).filter(SupportCall.lead_id == lead2.id, SupportCall.purpose == "follow_up").count() == 0


def test_safety_rules_apply_to_sales_calls(client, realty, db):
    h, cust = realty["h"], realty["customer"]
    call = start(client, h, cust["id"])
    r = say(client, h, call["id"], "Please stop calling me")
    assert (r.get("turn") or r)["end"] is True
    db.expire_all()
    assert db.get(SupportCustomer, cust["id"]).opted_out_at is not None
    # an opted-out customer cannot be phoned, and no follow-up is scheduled
    assert client.post("/api/support/calls", headers=h, json={"customer_id": cust["id"], "mode": "phone",
                                                               "purpose": "follow_up"}).status_code in {409, 422}


def test_language_switch_to_hindi(client, realty):
    h, cust = realty["h"], realty["customer"]
    call = start(client, h, cust["id"])
    r = say(client, h, call["id"], "Please speak in Hindi")
    assert (r.get("turn") or r)["language"] == "hi"


def test_reminder_call_confirms_and_survey_records_rating(client, realty, db):
    h, cust = realty["h"], realty["customer"]
    lead = CallLead(user_id=db.query(SupportCustomer).get(cust["id"]).user_id, customer_id=cust["id"],
                    name="Rahul Mehta", industry="real_estate")
    db.add(lead)
    db.flush()
    db.add(CallAppointment(user_id=lead.user_id, lead_id=lead.id, customer_id=cust["id"], kind="site visit",
                           item="Skyline Heights", starts_at=datetime.now(UTC) + timedelta(days=1)))
    db.commit()
    call = start(client, h, cust["id"], purpose="reminder", lead_id=lead.id)
    assert "reminder" in call["transcript"][0]["text"] and "Skyline Heights" in call["transcript"][0]["text"]
    say(client, h, call["id"], "Yes, I will come")
    db.expire_all()
    assert db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id).one().status == "confirmed"

    call = start(client, h, cust["id"], purpose="survey", lead_id=lead.id)
    say(client, h, call["id"], "4")
    r = say(client, h, call["id"], "The site visit was well organised")
    assert (r.get("turn") or r)["end"] is True
    db.expire_all()
    assert "4/5" in db.get(CallLead, lead.id).notes


# ------------------------------------------------------------------ CRM, catalog import, settings
async def test_crm_webhook_is_signed(db, monkeypatch):
    seen = {}

    async def handler(request: httpx.Request):
        seen["body"], seen["sig"], seen["event"] = request.content, request.headers.get("X-Autopilot-Signature"), \
            request.headers.get("X-Autopilot-Event")
        return httpx.Response(200)

    monkeypatch.setattr(leads, "TRANSPORT", httpx.MockTransport(handler))
    from app.models import SupportSettings
    from app.security.secrets import encrypt_map

    s = SupportSettings(user_id="u1", company_name="Skyline Homes", crm_webhook_url="https://crm.example.com/hook",
                        crm_webhook_secret=encrypt_map({"secret": "s3cret"}))
    lead = CallLead(id="L1", user_id=None, name="Asha", requirements="{}", interests="[]", score=50,
                    temperature="warm", status="qualified", notes="", details_sent="", crm_error="")
    assert await leads.push_crm(db, s, "lead.updated", lead) is True
    expected = "sha256=" + hmac.new(b"s3cret", seen["body"], hashlib.sha256).hexdigest()
    assert seen["sig"] == expected and seen["event"] == "lead.updated"
    assert json.loads(seen["body"])["lead"]["name"] == "Asha" and lead.crm_synced_at is not None


def test_crm_url_must_be_public_https():
    assert leads._public_https("http://example.com/hook") is False
    assert leads._public_https("https://127.0.0.1/hook") is False
    assert leads._public_https("https://localhost/hook") is False


def test_catalog_csv_import_and_validation(client, realty):
    h = realty["h"]
    csv_text = ("name,category,location,price_min,price_max,availability,units_left\n"
                "Skyline Heights,3BHK flat,Whitefield,90 lakh,1.3 crore,limited,4\n"
                "Lake View,2BHK flat,Hebbal,65 lakh,,available,\n"
                ",bad row,,,,,\n")
    r = client.post("/api/support/catalog/import", headers=h,
                    files={"file": ("catalog.csv", io.BytesIO(csv_text.encode()), "text/csv")})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["added"] == 1 and out["updated"] == 1 and len(out["errors"]) == 1
    items = {i["name"]: i for i in client.get("/api/support/catalog", headers=h).json()}
    assert items["Skyline Heights"]["price_min"] == 9e6 and items["Skyline Heights"]["units_left"] == 4
    assert items["Lake View"]["price_text"] == "₹65 lakh"
    bad = client.post("/api/support/catalog", headers=h, json={"name": "X", "price_min": 10, "price_max": 5})
    assert bad.status_code == 422


def test_settings_validate_industry_languages_and_encrypt_crm_secret(client, realty, db):
    h = realty["h"]
    s = client.get("/api/support/settings", headers=h).json()
    assert s["industry"] == "real_estate" and any(p["id"] == "healthcare" for p in s["playbooks"])
    assert client.put("/api/support/settings", headers=h, json={**s, "industry": "spaceships"}).status_code == 422
    assert client.put("/api/support/settings", headers=h,
                      json={**s, "crm_webhook_url": "http://insecure.example.com"}).status_code == 422
    r = client.put("/api/support/settings", headers=h,
                   json={**s, "languages": ["en", "ta", "xx"], "crm_webhook_url": "https://crm.example.com/h",
                         "crm_webhook_secret": "top-secret"})
    assert r.status_code == 200 and r.json()["languages"] == ["en", "ta"] and r.json()["crm_secret_set"]
    from app.models import SupportSettings

    db.expire_all()
    stored = db.query(SupportSettings).filter(SupportSettings.crm_webhook_url == "https://crm.example.com/h").one()
    assert "top-secret" not in stored.crm_webhook_secret  # encrypted at rest
    assert "top-secret" not in json.dumps(r.json())  # never sent back


def test_no_repeated_price_and_no_needless_location_question(client, realty):
    h, cust = realty["h"], realty["customer"]
    call = start(client, h, cust["id"])
    a1 = say(client, h, call["id"], "Yes. What is the price of Skyline Heights?")["say"]
    assert "₹85 lakh" in a1 and "Which area" not in a1  # the project already says where
    a2 = say(client, h, call["id"], "I need a 3 BHK, budget around 1.2 crore, within 3 months")["say"]
    assert "₹85 lakh" not in a2  # stating a budget is not a price question: no repeat
