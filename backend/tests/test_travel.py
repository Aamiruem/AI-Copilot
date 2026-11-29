"""Travel & bookings: ranking, authorisation, Duffel flight lifecycle (mocked), manual bookings, refunds,
comparisons, destinations and isolation."""
import json

import httpx
import pytest

from app.config import settings
from app.models import TravelBooking
from app.travel import connectors, rules, service
from conftest import ScriptedProvider, make_user, text

ADA = {"label": "Me", "title": "ms", "given_name": "Ada", "family_name": "Lovelace", "born_on": "1990-12-10",
       "gender": "f", "email": "ada@example.com", "phone_number": "+919876543210"}


def offer(oid="off_1", total="5120.00", owner="Duffel Airways", duration="PT2H10M", stops=0, refundable=True):
    segs = [{"marketing_carrier": {"iata_code": "ZZ", "name": owner}, "marketing_carrier_flight_number": "101",
             "origin": {"iata_code": "DEL"}, "destination": {"iata_code": "BOM"},
             "departing_at": "2026-12-20T08:00:00", "arriving_at": "2026-12-20T10:10:00",
             "passengers": [{"cabin_class_marketing_name": "Economy"}]}] * (stops + 1)
    return {"id": oid, "total_amount": total, "total_currency": "INR", "base_amount": "4300.00", "tax_amount": "820.00",
            "owner": {"name": owner}, "expires_at": "2026-12-19T00:00:00Z",
            "slices": [{"origin": {"iata_code": "DEL"}, "destination": {"iata_code": "BOM"}, "duration": duration,
                        "segments": segs}],
            "passengers": [{"id": "pas_1", "baggages": [{"type": "checked", "quantity": 1}]}],
            "conditions": {"refund_before_departure": {"allowed": refundable, "penalty_amount": "500.00"}}}


@pytest.fixture()
def duffel(monkeypatch):
    """A fake Duffel with state: offers, orders, cancellations. Also fakes OSM/OSRM and destination sources."""
    monkeypatch.setattr(settings, "duffel_access_token", "duffel_test_abc")
    state = {"price": "5120.00", "orders": {}, "create_calls": 0, "fail_create": None}

    def handle(req: httpx.Request):
        path, host = req.url.path, req.url.host
        if host == "api.duffel.com":
            assert req.headers["duffel-version"] == "v2"
            if path == "/air/offer_requests":
                return httpx.Response(201, json={"data": {"id": "orq_1", "passengers": [{"id": "pas_1"}], "offers": [
                    offer("off_1", "5120.00", duration="PT2H10M"),
                    offer("off_2", "4890.00", owner="Budget Air", duration="PT5H40M", stops=1),
                    offer("off_3", "7900.00", owner="Comfort Air", duration="PT2H05M")]}})
            if path.startswith("/air/offers/"):
                return httpx.Response(200, json={"data": offer(path.rsplit("/", 1)[1], state["price"])})
            if path == "/air/orders" and req.method == "POST":
                state["create_calls"] += 1
                if state["fail_create"]:
                    raise state["fail_create"](req)
                body = json.loads(req.content)["data"]
                state["last_order_body"] = body
                p = body["passengers"][0]
                order = {"id": "ord_1", "booking_reference": "ABC123", "total_amount": body["payments"][0]["amount"],
                         "total_currency": "INR", "owner": {"name": "Duffel Airways"}, "cancelled_at": None,
                         "documents": [{"type": "electronic_ticket", "unique_identifier": "1234567890123"}],
                         "payment_status": {"awaiting_payment": False, "paid_at": "2026-11-29T10:00:00Z"},
                         "passengers": [{"given_name": p["given_name"], "family_name": p["family_name"]}]}
                state["orders"]["ord_1"] = order
                return httpx.Response(201, json={"data": order})
            if path.startswith("/air/orders/"):
                return httpx.Response(200, json={"data": state["orders"][path.rsplit("/", 1)[1]]})
            if path == "/air/order_cancellations":
                return httpx.Response(201, json={"data": {"id": "ore_1", "refund_amount": "4620.00",
                                                          "refund_currency": "INR", "refund_to": "balance"}})
            if path == "/air/order_cancellations/ore_1/actions/confirm":
                state["orders"]["ord_1"]["cancelled_at"] = "2026-11-30T00:00:00Z"
                return httpx.Response(200, json={"data": {"id": "ore_1", "confirmed_at": "2026-11-30T00:00:00Z",
                                                          "refund_amount": "4620.00", "refund_currency": "INR",
                                                          "refund_to": "balance"}})
        if host == "nominatim.openstreetmap.org":
            assert "AAMIR-AI" in req.headers["user-agent"]
            q = req.url.params["q"].lower()
            coords = {"connaught place, delhi": ("28.63", "77.21"), "india gate, delhi": ("28.61", "77.22"),
                      "goa": ("15.49", "73.82")}.get(q)
            if not coords:
                return httpx.Response(200, json=[])
            return httpx.Response(200, json=[{"display_name": q.title(), "lat": coords[0], "lon": coords[1],
                                              "address": {"country": "India", "country_code": "in"}}])
        if host == "router.project-osrm.org":
            return httpx.Response(200, json={"code": "Ok", "routes": [{"distance": 3400, "duration": 720}]})
        if host == "restcountries.com":
            return httpx.Response(200, json=[{"name": {"common": "India", "official": "Republic of India"},
                                              "cca2": "IN", "capital": ["New Delhi"], "region": "Asia",
                                              "currencies": {"INR": {"name": "Indian rupee"}},
                                              "languages": {"hin": "Hindi", "eng": "English"}}])
        if host == "www.gov.uk":
            return httpx.Response(200, json={"title": "India travel advice", "description": "FCDO advice",
                                             "public_updated_at": "2026-11-01T00:00:00Z",
                                             "details": {"parts": [{"title": "Safety and security", "slug": "safety"}]}})
        if host == "en.wikivoyage.org":
            return httpx.Response(200, json={"title": "Goa", "extract": "Goa is India's smallest state.",
                                             "content_urls": {"desktop": {"page": "https://en.wikivoyage.org/wiki/Goa"}}})
        return httpx.Response(404, json={"errors": [{"message": "not mocked"}]})

    monkeypatch.setattr(connectors, "transport", httpx.MockTransport(handle))
    connectors._CACHE.clear()
    return state


def add_traveler(client, user, **over):
    r = client.post("/api/travel/travelers", headers=user["headers"], json={**ADA, **over})
    assert r.status_code == 201, r.text
    return r.json()


def flight_search(client, user):
    r = client.post("/api/travel/search", headers=user["headers"], json={
        "category": "flight", "query": {"origin": "del", "destination": "BOM", "date": "2026-12-20", "adults": 1}})
    assert r.status_code == 200, r.text
    return r.json()


# ------------------------------------------------------------------ pure rules
def test_final_cost_and_ranking():
    opts = [{"id": "a", "base": 300, "taxes": 30, "delivery": 40, "service_fee": 10, "discount": 50, "quality": 3.6,
             "currency": "INR"},
            {"id": "b", "base": 250, "taxes": 25, "delivery": 60, "booking_fee": 20, "quality": 4.6, "currency": "INR"},
            {"id": "c", "base": 600, "taxes": 60, "quality": 4.9, "currency": "INR"}]
    assert rules.final_cost(opts[0]) == 330.0
    r = rules.rank(opts)
    assert r["cheapest"]["id"] == "a" and r["premium"]["id"] == "c" and r["best_value"]["id"] == "b"
    mixed = rules.rank([{"id": "x", "base": 1, "currency": "INR"}, {"id": "y", "base": 1, "currency": "USD"}])
    assert "different currencies" in mixed["notes"][0]


def test_authorization_levels():
    base = {"permission": "confirm", "currency": "INR", "per_booking_limit": 10000, "monthly_limit": 20000,
            "preauthorized_providers": ["duffel"], "preauthorized_categories": ["flight"]}
    common = {"category": "flight", "provider_id": "duffel", "amount": 5000, "currency": "INR", "spent_this_month": 0,
              "refundable": True}
    assert not rules.authorize({**base, "permission": "search_only"}, confirmed=True, expected_total=5000, **common)["ok"]
    assert rules.authorize(base, confirmed=False, expected_total=None, **common)["needs_confirmation"]
    assert rules.authorize(base, confirmed=True, expected_total=5000, **common)["ok"]
    changed = rules.authorize(base, confirmed=True, expected_total=4800, **common)
    assert not changed["ok"] and "price changed" in changed["reason"]
    pre = {**base, "permission": "preauthorized"}
    assert rules.authorize(pre, confirmed=False, expected_total=None, **common)["ok"]
    assert not rules.authorize(pre, confirmed=False, expected_total=None, **{**common, "spent_this_month": 18000})["ok"]
    assert not rules.authorize(pre, confirmed=False, expected_total=None, **{**common, "refundable": False})["ok"]


def test_deep_links_are_official_and_prefilled():
    cab = rules.deep_links("cab", {"pickup": {"lat": 28.6, "lon": 77.2, "name": "A"}, "drop": {"lat": 28.5, "lon": 77.1}})
    assert cab[0]["url"].startswith("https://m.uber.com/ul/?action=setPickup") and "dropoff%5Blatitude%5D=28.5" in cab[0]["url"]
    shop = rules.deep_links("shopping", {"query": "usb c cable"})
    assert shop[0]["url"] == "https://www.amazon.in/s?k=usb+c+cable"
    transit = rules.deep_links("transit", {"from": "Rajiv Chowk, Delhi", "to": "Noida"})
    assert {link["provider"] for link in transit} == {"google_maps_transit", "dmrc"}


# ------------------------------------------------------------------ flights end to end
def test_flight_search_book_verify_cancel_refund(client, user, duffel):
    h = user["headers"]
    me = add_traveler(client, user)
    found = flight_search(client, user)
    assert len(found["results"]) == 3 and "TEST mode" in " ".join(found["notes"])
    rk = found["ranking"]
    assert rk["cheapest"]["id"] == "off_2" and rk["fastest"]["id"] == "off_3"
    assert found["links"][0]["provider"] == "google_flights"
    prep = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [me["id"]]})
    assert prep.status_code == 201, prep.text
    b = prep.json()
    assert b["status"] == "awaiting_approval" and b["amount"] == 5120.0
    # confirm mode: booking needs the exact amount
    r = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={})
    assert r.status_code == 422 and "Confirm the final amount" in r.json()["detail"]
    assert duffel["create_calls"] == 0
    done = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h,
                       json={"confirmed": True, "expected_total": 5120.0}).json()
    assert done["status"] == "confirmed" and done["status_label"] == "CONFIRMED" and done["reference"] == "ABC123"
    assert "1234567890123" in done["verification"]["detail"] and done["payment_status"] == "paid"
    assert duffel["last_order_body"]["passengers"][0]["given_name"] == "Ada"
    assert duffel["last_order_body"]["payments"][0] == {"type": "balance", "currency": "INR", "amount": "5120.00"}
    again = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={"confirmed": True, "expected_total": 5120})
    assert again.status_code == 422 and duffel["create_calls"] == 1  # never booked twice
    dup = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [me["id"]]})
    assert dup.status_code == 422 and "duplicate" in dup.json()["detail"]
    exp = client.get("/api/travel/expenses", headers=h).json()
    assert exp["totals"]["INR"]["total"] == 5120.0
    # cancellation: quote first, then confirm the exact refund
    q = client.post(f"/api/travel/bookings/{b['id']}/cancel-quote", headers=h).json()
    assert q["refund_amount"] == "4620.00"
    bad = client.post(f"/api/travel/bookings/{b['id']}/cancel", headers=h, json={"confirm_refund": "1"})
    assert bad.status_code == 422
    c = client.post(f"/api/travel/bookings/{b['id']}/cancel", headers=h, json={"confirm_refund": "4620.00"}).json()
    assert c["status"] == "refunded" and c["refund_amount"] == 4620.0
    assert client.get("/api/travel/expenses", headers=h).json()["totals"]["INR"]["total"] == 500.0


def test_price_change_requires_new_confirmation(client, user, duffel):
    h = user["headers"]
    me = add_traveler(client, user)
    found = flight_search(client, user)
    b = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [me["id"]]}).json()
    duffel["price"] = "5400.00"
    r = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={"confirmed": True, "expected_total": 5120})
    assert r.status_code == 422 and "5,400.00" in r.json()["detail"] and duffel["create_calls"] == 0
    ok = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={"confirmed": True, "expected_total": 5400})
    assert ok.json()["status"] == "confirmed"


def test_timeout_on_booking_needs_verification_and_is_not_retried(client, user, duffel):
    h = user["headers"]
    me = add_traveler(client, user)
    found = flight_search(client, user)
    b = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [me["id"]]}).json()
    duffel["fail_create"] = lambda req: httpx.ReadTimeout("slow", request=req)
    out = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h,
                      json={"confirmed": True, "expected_total": 5120}).json()
    assert out["status"] == "verification_required" and out["payment_status"] == "unknown"
    retry = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={"confirmed": True, "expected_total": 5120})
    assert retry.status_code == 422 and duffel["create_calls"] == 1


def test_search_only_and_incomplete_travellers_block_booking(client, user, duffel):
    h = user["headers"]
    partial = add_traveler(client, user, born_on="", gender="")
    found = flight_search(client, user)
    r = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [partial["id"]]})
    assert r.status_code == 422 and "Complete these travellers" in r.json()["detail"]
    full = add_traveler(client, user)
    b = client.post("/api/travel/bookings/prepare", headers=h, json={
        "search_id": found["id"], "offer_id": "off_1", "traveler_ids": [full["id"]]}).json()
    client.put("/api/travel/settings", headers=h, json={"permission": "search_only"})
    r = client.post(f"/api/travel/bookings/{b['id']}/book", headers=h, json={"confirmed": True, "expected_total": 5120})
    assert r.status_code == 422 and "search only" in r.json()["detail"] and duffel["create_calls"] == 0
    listing = client.get("/api/travel/travelers", headers=h).text
    assert "1990-12-10" not in listing and "+919876543210" not in listing  # identity details not in lists


def test_flight_search_without_token_still_gives_official_links(client, user, monkeypatch):
    monkeypatch.setattr(settings, "duffel_access_token", "")
    out = flight_search(client, user)
    assert out["results"] == [] and out["links"] and "DUFFEL_ACCESS_TOKEN" in out["notes"][0]


# ------------------------------------------------------------------ manual bookings (IRCTC, Swiggy, Amazon…)
def test_rail_waiting_list_is_never_confirmed(client, user):
    h = user["headers"]
    base = {"category": "rail", "provider": "irctc", "title": "12951 Rajdhani NDLS→BCT", "reference": "4512345678",
            "amount": 3200, "start_at": "2026-12-22T16:55:00+05:30"}
    assert client.post("/api/travel/bookings/record", headers=h, json=base).status_code == 422  # berth status needed
    wl = client.post("/api/travel/bookings/record", headers=h,
                     json={**base, "details": {"berth_status": "WL"}, "provider_confirmation": True}).json()
    assert wl["status"] == "pending" and "not confirmed" in wl["verification"]["detail"]
    r = client.post(f"/api/travel/bookings/{wl['id']}/update", headers=h, json={"provider_confirmation": True})
    assert r.status_code == 422
    cnf = client.post(f"/api/travel/bookings/{wl['id']}/update", headers=h,
                      json={"berth_status": "CNF", "provider_confirmation": True}).json()
    assert cnf["status"] == "confirmed"
    refund = client.post(f"/api/travel/bookings/{wl['id']}/refund", headers=h, json={"status": "refunded", "amount": 3000})
    assert refund.json()["status"] == "refunded"
    assert client.get("/api/travel/expenses", headers=h).json()["totals"]["INR"]["total"] == 200.0


def test_food_order_uses_final_cost_formula(client, user):
    r = client.post("/api/travel/bookings/record", headers=user["headers"], json={
        "category": "food", "provider": "swiggy", "reference": "SWG-889", "provider_confirmation": True,
        "breakdown": {"base": 420, "taxes": 21, "delivery": 35, "service_fee": 10, "optional": 5, "discount": 60}})
    assert r.status_code == 201 and r.json()["amount"] == 431.0 and r.json()["status"] == "confirmed"


# ------------------------------------------------------------------ routes, comparisons, destinations
def test_cab_route_gives_distance_and_app_links_but_no_invented_fare(client, user, duffel):
    r = client.post("/api/travel/search", headers=user["headers"], json={
        "category": "cab", "query": {"from": "Connaught Place, Delhi", "to": "India Gate, Delhi"}})
    out = r.json()
    assert r.status_code == 200 and out["route"] == {"distance_km": 3.4, "duration_min": 12}
    assert {link["provider"] for link in out["links"]} >= {"uber", "ola"}
    assert "fare" not in json.dumps(out["route"])
    bad = client.post("/api/travel/search", headers=user["headers"], json={
        "category": "cab", "query": {"from": "Nowhere-land-xyz", "to": "Goa"}})
    assert bad.status_code == 422


def test_comparisons_rank_and_validate(client, user):
    h = user["headers"]
    r = client.post("/api/travel/comparisons", headers=h, json={"title": "Biryani tonight", "category": "food", "options": [
        {"label": "Swiggy - Paradise", "base": 380, "delivery": 40, "taxes": 19, "discount": 50, "quality": 4.4},
        {"label": "Zomato - Behrouz", "base": 450, "delivery": 0, "taxes": 22, "quality": 4.6},
        {"label": ""}]})
    out = r.json()
    assert r.status_code == 201 and len(out["options"]) == 2
    assert out["options"][0]["final"] == 389.0 and out["ranking"]["cheapest"]["id"] == "o1"
    assert client.post("/api/travel/comparisons", headers=h, json={"options": []}).status_code == 422


def test_destination_research_and_itinerary(client, user, duffel, monkeypatch):
    async def fake_forecast(lat, lon, name):
        assert (lat, lon) == (15.49, 73.82)  # the geocoded destination, not a same-named town elsewhere
        return "Weather near Goa: 31°C"

    monkeypatch.setattr(service, "forecast", fake_forecast)
    d = client.post("/api/travel/destinations/research", headers=user["headers"], json={"place": "Goa"}).json()
    assert d["country"]["capital"] == "New Delhi" and d["advice"]["url"].endswith("/india")
    assert d["guide"]["extract"].startswith("Goa") and d["weather"].startswith("Weather")
    assert any("passportindia" in v["url"] for v in d["visa_links"])
    provider = ScriptedProvider([text(json.dumps({"days": [{"day": 1, "title": "Beaches"}], "tips": ["Carry cash"]}))])
    monkeypatch.setattr(service, "_llm", lambda: provider)
    it = client.post("/api/travel/itineraries", headers=user["headers"], json={
        "destination": "Goa", "start_date": "2026-12-20", "end_date": "2026-12-23", "travelers": 2,
        "costs": {"budget": {"hotel_per_night": 2000, "food_per_person_day": 600, "transport": 9000}}})
    assert it.status_code == 201, it.text
    plan = it.json()["plan"]
    assert plan["costs"]["budget"]["total"] == 9000 + 2000 * 3 + 600 * 4 * 2
    assert plan["generated_by"] == "ai" and plan["days"][0]["title"] == "Beaches"


def test_discover_needs_a_model(client, user):
    r = client.post("/api/travel/destinations/discover", headers=user["headers"], json={"budget": "50000"})
    assert r.status_code == 422 and "language model" in r.json()["detail"]


def test_travel_data_is_isolated(client, user, duffel):
    me = add_traveler(client, user)
    b = client.post("/api/travel/bookings/record", headers=user["headers"], json={
        "category": "shopping", "provider": "amazon_in", "reference": "408-1", "amount": 999}).json()
    other = make_user(client)
    assert client.get(f"/api/travel/bookings/{b['id']}", headers=other["headers"]).status_code == 404
    assert client.get(f"/api/travel/travelers/{me['id']}", headers=other["headers"]).status_code == 404
    assert client.get("/api/travel/bookings", headers=other["headers"]).json() == []


def test_overview(client, user, db):
    o = client.get("/api/travel/overview", headers=user["headers"]).json()
    assert o["settings"]["permission"] == "confirm" and any(p["id"] == "irctc" for p in o["providers"])
    assert db.query(TravelBooking).count() >= 0
