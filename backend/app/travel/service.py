"""Travel & bookings service.

Rules enforced here
- CONFIRMED only after the provider's own confirmation was read back (API), or the user recorded a provider
  confirmation they hold (manual bookings; recorded as such). Waiting-list / RAC rail tickets are never confirmed.
- A booking executes only after authorisation (permission level, exact amount, limits) and only once:
  the row is claimed atomically, an offer already booked cannot be booked again, and an unknown outcome
  (timeout on create) becomes VERIFICATION REQUIRED, never an automatic retry.
- Prices are always re-checked with the provider right before booking; a changed price needs a new confirmation.
- Card numbers, CVV, banking passwords and OTPs are never accepted or stored. Duffel bookings are paid from the
  Duffel account balance; everything else is paid on the provider's own site.
"""
from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import (TravelBooking, TravelComparison, TravelEvent, TravelExpense, TravelItinerary, TravelSearch,
                      TravelSettings, TravelTraveler, dumps, iso, loads, now_utc)
from ..security.secrets import SecretsError, decrypt_map, encrypt_map
from ..services.events import bus
from ..services.notifications import notify
from . import connectors as api
from . import rules
from .connectors import TravelApiError


class TravelError(ValueError):
    pass


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=UTC)


def event(db: Session, user_id: str, name: str, detail: str = "", booking_id: str | None = None,
          level: str = "info") -> None:
    db.add(TravelEvent(user_id=user_id, event=name, detail=detail[:2000], booking_id=booking_id, level=level))
    db.commit()
    bus.publish(user_id, {"type": "travel", "data": {"event": name, "booking_id": booking_id}})


def _llm():
    from ..llm import get_provider

    return get_provider()


# ===================================================================== settings, travellers
def get_settings(db: Session, user_id: str) -> TravelSettings:
    s = db.get(TravelSettings, user_id)
    if s is None:
        s = TravelSettings(user_id=user_id)
        db.add(s)
        db.commit()
    return s


def settings_dict(s: TravelSettings) -> dict:
    return {"permission": s.permission, "currency": s.currency, "per_booking_limit": s.per_booking_limit,
            "monthly_limit": s.monthly_limit, "preauthorized_providers": loads(s.preauthorized_providers, []),
            "preauthorized_categories": loads(s.preauthorized_categories, []), "preferences": loads(s.preferences, {}),
            "duffel": api.duffel_mode()}


def update_settings(db: Session, user_id: str, data: dict) -> dict:
    s = get_settings(db, user_id)
    if data.get("permission") is not None:
        if data["permission"] not in rules.PERMISSIONS:
            raise TravelError("Unknown permission level.")
        s.permission = data["permission"]
    if data.get("currency"):
        if not re.fullmatch(r"[A-Z]{3}", data["currency"]):
            raise TravelError("Currency must be a 3-letter code such as INR.")
        s.currency = data["currency"]
    for k in ("per_booking_limit", "monthly_limit"):
        if data.get(k) is not None:
            setattr(s, k, max(0.0, float(data[k])))
    if data.get("preauthorized_providers") is not None:
        s.preauthorized_providers = dumps([p for p in data["preauthorized_providers"]
                                           if p in rules.PROVIDERS and rules.PROVIDERS[p].kind == "api"])
    if data.get("preauthorized_categories") is not None:
        s.preauthorized_categories = dumps([c for c in data["preauthorized_categories"] if c in rules.CATEGORIES])
    if data.get("preferences") is not None:
        s.preferences = dumps({str(k)[:40]: str(v)[:300] for k, v in data["preferences"].items()})
    s.updated_at = now_utc()
    db.commit()
    event(db, user_id, "settings.updated", f"Permission level: {s.permission}")
    return settings_dict(s)


TRAVELER_FIELDS = ("title", "given_name", "family_name", "born_on", "gender", "email", "phone_number")


def traveler_dict(t: TravelTraveler, reveal: bool = False) -> dict:
    try:
        d = decrypt_map(t.details)
    except SecretsError:
        d = {}
    out = {"id": t.id, "label": t.label, "name": f"{d.get('given_name', '')} {d.get('family_name', '')}".strip(),
           "complete": all(d.get(k) for k in TRAVELER_FIELDS), "created_at": iso(t.created_at)}
    if reveal:
        out["details"] = d
    return out


def save_traveler(db: Session, user_id: str, data: dict, t: TravelTraveler | None = None) -> TravelTraveler:
    d = {k: str(data.get(k) or "").strip() for k in TRAVELER_FIELDS}
    if not d["given_name"] or not d["family_name"]:
        raise TravelError("Enter the given and family name exactly as on the passport or ID.")
    if d["born_on"] and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d["born_on"]):
        raise TravelError("Date of birth must be YYYY-MM-DD.")
    if d["gender"] and d["gender"] not in {"m", "f"}:
        raise TravelError("Gender must be m or f (as airlines require).")
    if d["title"] and d["title"] not in {"mr", "ms", "mrs", "miss", "dr"}:
        raise TravelError("Title must be mr, ms, mrs, miss or dr.")
    if d["phone_number"] and not re.fullmatch(r"\+\d{8,15}", d["phone_number"]):
        raise TravelError("Phone number must be in international format, e.g. +919876543210.")
    t = t or TravelTraveler(user_id=user_id)
    t.label = str(data.get("label") or d["given_name"])[:120]
    try:
        t.details = encrypt_map(d)
    except SecretsError as exc:
        raise TravelError(str(exc)) from exc
    db.add(t)
    db.commit()
    return t


def _travelers(db: Session, user_id: str, ids: list[str]) -> list[dict]:
    out = []
    for tid in ids:
        t = db.get(TravelTraveler, tid)
        if t is None or t.user_id != user_id:
            raise TravelError("Traveller not found.")
        out.append({"id": t.id, **traveler_dict(t, reveal=True)["details"]})
    return out


# ===================================================================== searches
def _store_search(db: Session, user_id: str, category: str, query: dict, results: list[dict], ref: dict) -> TravelSearch:
    s = TravelSearch(user_id=user_id, category=category, query=dumps(query), results=dumps(results), raw_ref=dumps(ref))
    db.add(s)
    db.commit()
    return s


def search_dict(s: TravelSearch, extra: dict | None = None) -> dict:
    return {"id": s.id, "category": s.category, "query": loads(s.query, {}), "results": loads(s.results, []),
            "created_at": iso(s.created_at), **(extra or {})}


async def search_flights(db: Session, user_id: str, q: dict) -> dict:
    for k in ("origin", "destination", "date"):
        if not q.get(k):
            raise TravelError("Enter origin, destination (airport or city IATA codes, e.g. DEL, BOM) and date.")
    if not re.fullmatch(r"[A-Za-z]{3}", q["origin"]) or not re.fullmatch(r"[A-Za-z]{3}", q["destination"]):
        raise TravelError("Use 3-letter IATA codes, e.g. DEL for Delhi, BOM for Mumbai, BLR for Bengaluru.")
    links = rules.deep_links("flight", q)
    notes: list[str] = []
    offers: list[dict] = []
    ref: dict = {}
    if api.duffel_configured():
        try:
            res = await api.flight_search(q["origin"], q["destination"], q["date"], q.get("return_date", ""),
                                          int(q.get("adults") or 1), int(q.get("children") or 0),
                                          q.get("cabin") or "economy")
            offers, ref = res["offers"], {"offer_request_id": res["offer_request_id"],
                                          "passenger_ids": res["passenger_ids"]}
            if api.duffel_mode() == "test":
                notes.append("Duffel TEST mode: results come from Duffel's sandbox airline and bookings are not "
                             "real tickets. Use a live token for real bookings.")
        except TravelApiError as exc:
            notes.append(f"Duffel search failed: {exc}")
    else:
        notes.append("Live flight search needs DUFFEL_ACCESS_TOKEN on the server. Use the official links below.")
    for o in offers:
        o["available"] = True
    if offers:
        durations = [o["duration_min"] for o in offers if o.get("duration_min")]
        lo, hi = (min(durations), max(durations)) if durations else (0, 0)
        for o in offers:
            dur = o.get("duration_min")
            speed = 0.5 if not dur or hi == lo else 1 - (dur - lo) / (hi - lo)
            o["convenience"] = round(0.7 * speed + 0.3 * (1 / (1 + o["stops"])), 3)
        fastest = min(offers, key=lambda o: (o.get("duration_min") or 10 ** 6, o["total"]))
        notes.append("Prices are the airline's total including taxes and fees for all passengers. Checked baggage "
                     "beyond the included allowance and seat selection may cost extra.")
    # rank on the provider's total (what is actually paid), split as total-minus-taxes + taxes
    ranking = rules.rank([{**o, "base": o["total"] - o["taxes"], "taxes": o["taxes"]} for o in offers]) if offers else None
    if offers:
        ranking["fastest"] = {"id": fastest["id"], "reason": f"Shortest total journey ({fastest['duration_min']} min)."}
    s = _store_search(db, user_id, "flight", q, offers, ref)
    event(db, user_id, "search.flight", f"{q['origin']}→{q['destination']} {q['date']}: {len(offers)} offers")
    return search_dict(s, {"ranking": ranking, "links": links, "notes": notes, "checked_at": _now().isoformat()})


async def search_hotels(db: Session, user_id: str, q: dict) -> dict:
    for k in ("city", "check_in", "check_out"):
        if not q.get(k):
            raise TravelError("Enter the city and check-in / check-out dates.")
    n = rules.nights(q["check_in"], q["check_out"])
    if n <= 0:
        raise TravelError("Check-out must be after check-in.")
    links = rules.deep_links("hotel", q)
    notes, results = [], []
    if api.duffel_configured():
        try:
            g = await api.geocode(q["city"])
            results = await api.stays_search(g["lat"], g["lon"], q["check_in"], q["check_out"],
                                             int(q.get("adults") or 1), int(q.get("rooms") or 1))
            for r in results:
                score = r.get("review_score")
                r["quality"] = round(score / 2, 2) if score else (float(r["stars"]) if r.get("stars") else None)
                r["base"], r["available"] = r["total"], True
                r["nights"] = n
        except TravelApiError as exc:
            notes.append(f"Hotel search via Duffel Stays failed: {exc}" + (
                " Stays must be enabled on your Duffel account." if exc.kind in {"permission", "not_found"} else ""))
    else:
        notes.append("Live hotel search needs DUFFEL_ACCESS_TOKEN with Stays access. Use the official link below.")
    if results:
        notes.append("Totals are for the whole stay and include taxes reported by the provider; some properties "
                     "charge local city tax at check-in.")
    ranking = rules.rank(results) if results else None
    s = _store_search(db, user_id, "hotel", q, results, {})
    event(db, user_id, "search.hotel", f"{q['city']} {q['check_in']}→{q['check_out']}: {len(results)} properties")
    return search_dict(s, {"ranking": ranking, "links": links, "notes": notes, "nights": n})


async def search_route(db: Session, user_id: str, category: str, q: dict) -> dict:
    """Cabs and public transport: real road distance/time, and the official apps for real fares."""
    a_name, b_name = q.get("from") or q.get("pickup_text"), q.get("to") or q.get("drop_text")
    if not a_name or not b_name:
        raise TravelError("Enter where from and where to.")
    notes = []
    try:
        a, b = await api.geocode(a_name), await api.geocode(b_name)
    except TravelApiError as exc:
        raise TravelError(str(exc)) from exc
    route = None
    try:
        route = await api.road_route(a, b)
    except TravelApiError as exc:
        notes.append(f"Road distance unavailable: {exc}")
    links = rules.deep_links(category, {"pickup": a, "drop": b, "from": a_name, "to": b_name})
    if category == "cab":
        notes.append("Fares are shown only by the cab apps themselves (they change with demand). Open each app to see "
                     "its fare, then add the quotes to a price comparison if you like.")
    else:
        notes.append("Public transport timetables and fares come from the official operator or Google Maps; road "
                     "time below is for comparison with a cab.")
    results = [{"from": a, "to": b, "route": route}]
    s = _store_search(db, user_id, category, q, results, {})
    event(db, user_id, f"search.{category}", f"{a_name} → {b_name}")
    return search_dict(s, {"links": links, "notes": notes, "route": route, "from": a, "to": b})


def search_links(db: Session, user_id: str, category: str, q: dict) -> dict:
    """Rail, food and shopping: no public booking APIs, so the official sites (pre-filled) plus guidance."""
    notes = {
        "rail": ["IRCTC has no public booking API for apps like this. Book on IRCTC (login, OTP and CAPTCHA are "
                 "yours to complete), then record the PNR here.",
                 "Only CNF is a confirmed berth. RAC and waiting-list tickets are tracked as PENDING until charted."],
        "food": ["Swiggy and Zomato do not offer ordering APIs to third-party apps. Compare the final amount "
                 "(item + delivery + platform fee + packaging + taxes - discount) in a price comparison, order in "
                 "their app, then record the order ID."],
        "restaurant": ["Check table availability in the restaurant's own booking page or app before going."],
        "shopping": ["Prefer the brand's official store or a highly rated seller; check warranty and return policy. "
                     "Record the order ID after buying to track delivery and refunds."],
    }.get(category, [])
    s = _store_search(db, user_id, category, q, [], {})
    return search_dict(s, {"links": rules.deep_links(category, q), "notes": notes})


# ===================================================================== bookings
def booking_dict(b: TravelBooking) -> dict:
    p = rules.PROVIDERS.get(b.provider)
    return {"id": b.id, "category": b.category, "provider": b.provider, "provider_name": p.name if p else b.provider,
            "source": b.source, "title": b.title, "status": b.status,
            "status_label": rules.STATUS_LABEL.get(b.status, b.status), "reference": b.reference,
            "provider_booking_id": b.provider_booking_id, "currency": b.currency, "amount": b.amount,
            "breakdown": loads(b.breakdown, {}), "details": loads(b.details, {}),
            "traveler_ids": loads(b.traveler_ids, []), "start_at": iso(b.start_at), "end_at": iso(b.end_at),
            "payment_status": b.payment_status, "refund_status": b.refund_status, "refund_amount": b.refund_amount,
            "verification": loads(b.verification, {}), "approved_by": b.approved_by, "approved_at": iso(b.approved_at),
            "error": b.error, "created_at": iso(b.created_at), "updated_at": iso(b.updated_at)}


def _verify_note(b: TravelBooking, status: str, method: str, detail: str, limitation: str = "") -> None:
    b.verification = dumps({"status": status, "method": method, "detail": detail, "limitation": limitation,
                            "checked_at": _now().isoformat()})


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


async def prepare_flight(db: Session, user_id: str, search_id: str, offer_id: str, traveler_ids: list[str]) -> TravelBooking:
    s = db.get(TravelSearch, search_id)
    if s is None or s.user_id != user_id or s.category != "flight":
        raise TravelError("Search not found.")
    ref = loads(s.raw_ref, {})
    if not any(o["id"] == offer_id for o in loads(s.results, [])):
        raise TravelError("That offer is not part of this search.")
    if len(traveler_ids) != len(ref.get("passenger_ids") or []):
        raise TravelError(f"Choose exactly {len(ref.get('passenger_ids') or [])} traveller(s) for this search.")
    people = _travelers(db, user_id, traveler_ids)
    incomplete = [p.get("given_name") for p in people if not all(p.get(k) for k in TRAVELER_FIELDS)]
    if incomplete:
        raise TravelError("Complete these travellers' details first (as on their ID): " + ", ".join(incomplete))
    dup = db.query(TravelBooking).filter(TravelBooking.user_id == user_id, TravelBooking.offer_id == offer_id,
                                         TravelBooking.status.in_(("processing", "confirmed", "pending",
                                                                   "verification_required"))).first()
    if dup:
        raise TravelError("This offer is already booked or being booked (duplicate prevented).")
    try:
        offer = await api.flight_offer(offer_id)  # current price, straight from the provider
    except TravelApiError as exc:
        raise TravelError(f"The offer could not be refreshed: {exc}. Search again.") from exc
    first = offer["slices"][0]["segments"][0] if offer["slices"] and offer["slices"][0]["segments"] else {}
    title = f"{offer.get('airline') or 'Flight'} {first.get('flight', '')} {offer['slices'][0]['origin']}→" \
            f"{offer['slices'][0]['destination']}" if offer["slices"] else "Flight"
    b = TravelBooking(user_id=user_id, category="flight", provider="duffel", source="api", title=title[:200],
                      status="awaiting_approval", offer_id=offer_id, search_id=search_id, currency=offer["currency"],
                      amount=offer["total"], breakdown=dumps({"base": offer["base"], "taxes": offer["taxes"],
                                                              "total": offer["total"]}),
                      details=dumps({"offer": offer, "duffel_passenger_ids": offer.get("passenger_ids") or
                                     ref.get("passenger_ids"), "test_mode": api.duffel_mode() == "test"}),
                      traveler_ids=dumps(traveler_ids), start_at=_parse_dt(first.get("departing_at")))
    db.add(b)
    db.commit()
    event(db, user_id, "booking.prepared", f"{title}: {offer['currency']} {offer['total']:,.2f} — waiting for approval",
          b.id)
    return b


async def prepare_stay(db: Session, user_id: str, search_id: str, rate_id: str, traveler_ids: list[str],
                       name: str = "") -> TravelBooking:
    s = db.get(TravelSearch, search_id)
    if s is None or s.user_id != user_id or s.category != "hotel":
        raise TravelError("Search not found.")
    if not traveler_ids:
        raise TravelError("Choose the guest(s).")
    _travelers(db, user_id, traveler_ids)
    try:
        quote = await api.stays_quote(rate_id)
    except TravelApiError as exc:
        raise TravelError(f"The room rate could not be confirmed: {exc}") from exc
    q = loads(s.query, {})
    b = TravelBooking(user_id=user_id, category="hotel", provider="duffel_stays", source="api",
                      title=f"{name or 'Hotel'}, {q.get('city', '')}"[:200], status="awaiting_approval",
                      offer_id=quote["id"], search_id=search_id, currency=quote["currency"], amount=quote["total"],
                      breakdown=dumps({"total": quote["total"]}),
                      details=dumps({"rate_id": rate_id, "quote_id": quote["id"], "check_in": q.get("check_in"),
                                     "check_out": q.get("check_out"), "city": q.get("city")}),
                      traveler_ids=dumps(traveler_ids), start_at=_parse_dt(q.get("check_in")),
                      end_at=_parse_dt(q.get("check_out")))
    db.add(b)
    db.commit()
    event(db, user_id, "booking.prepared", f"{b.title}: {b.currency} {b.amount:,.2f} — waiting for approval", b.id)
    return b


def spent_this_month(db: Session, user_id: str, currency: str) -> float:
    start = _now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    total = db.query(func.coalesce(func.sum(TravelExpense.amount), 0.0)).filter(
        TravelExpense.user_id == user_id, TravelExpense.currency == currency, TravelExpense.spent_on >= start).scalar()
    return float(total or 0)


async def execute(db: Session, b: TravelBooking, *, actor: str, confirmed: bool, expected_total: float | None) -> TravelBooking:
    """Authorise, re-check the price, book once, then verify with the provider."""
    if b.source != "api":
        raise TravelError("This booking was made on the provider's site; record its confirmation instead.")
    if b.status not in {"awaiting_approval", "failed"}:
        raise TravelError(f"A booking that is {rules.STATUS_LABEL.get(b.status, b.status)} cannot be booked again.")
    s = settings_dict(get_settings(db, b.user_id))
    details = loads(b.details, {})
    # re-check the live price immediately before paying
    try:
        if b.category == "flight":
            offer = await api.flight_offer(b.offer_id)
            current, refundable = offer["total"], offer.get("refundable")
        else:
            current, refundable = b.amount, None
    except TravelApiError as exc:
        raise TravelError(f"Could not re-check the price: {exc}. Search again.") from exc
    if abs(current - b.amount) >= 0.005:
        b.amount = current
        b.breakdown = dumps({**loads(b.breakdown, {}), "total": current})
        db.commit()
    auth = rules.authorize(s, category=b.category, provider_id=b.provider, amount=b.amount, currency=b.currency,
                           spent_this_month=spent_this_month(db, b.user_id, b.currency), confirmed=confirmed,
                           expected_total=expected_total, refundable=refundable)
    if not auth["ok"]:
        event(db, b.user_id, "booking.authorization_needed", auth["reason"], b.id, "warn")
        raise TravelError(auth["reason"])
    claimed = db.query(TravelBooking).filter(TravelBooking.id == b.id, TravelBooking.status == b.status).update(
        {TravelBooking.status: "processing", TravelBooking.approved_by: actor, TravelBooking.approved_at: _now(),
         TravelBooking.updated_at: now_utc()}, synchronize_session=False)
    db.commit()
    db.refresh(b)
    if not claimed:
        return b
    event(db, b.user_id, "booking.submitted", f"{b.title}: {b.currency} {b.amount:,.2f} ({auth['reason']})", b.id)
    people = _travelers(db, b.user_id, loads(b.traveler_ids, []))
    try:
        if b.category == "flight":
            pax_ids = details.get("duffel_passenger_ids") or []
            pax = [{"id": pid, **{k: p.get(k) for k in TRAVELER_FIELDS}} for pid, p in zip(pax_ids, people, strict=False)]
            order = await api.flight_book(b.offer_id, f"{b.amount:.2f}", b.currency, pax, b.idempotency_key)
            b.provider_booking_id, b.reference = order["id"] or "", order.get("booking_reference") or ""
            b.payment_status = "paid" if order["paid"] else "unknown"
        else:
            lead = people[0]
            res = await api.stays_book(details["quote_id"],
                                       [{"given_name": p.get("given_name"), "family_name": p.get("family_name")}
                                        for p in people], lead.get("email", ""), lead.get("phone_number", ""),
                                       b.idempotency_key)
            b.provider_booking_id, b.reference = res["id"] or "", res.get("reference") or ""
            b.payment_status = "paid"
    except TravelApiError as exc:
        b.error = str(exc)[:1000]
        if exc.kind == "ambiguous":
            b.status, b.payment_status = "verification_required", "unknown"
            _verify_note(b, "verification_required", "unknown outcome", str(exc),
                         "The provider may have created this booking. Check your email/Duffel dashboard before trying "
                         "again; it is not retried automatically.")
        else:
            b.status = "failed"
        db.commit()
        event(db, b.user_id, f"booking.{b.status}", str(exc), b.id, "error")
        notify(db, b.user_id, "travel.booking", f"Booking {rules.STATUS_LABEL[b.status]}: {b.title}"[:200], str(exc),
               link="travel-bookings")
        return b
    b.status = "pending"
    db.commit()
    event(db, b.user_id, "booking.accepted", f"Provider accepted: ref {b.reference or b.provider_booking_id}", b.id)
    return await verify(db, b)


async def verify(db: Session, b: TravelBooking) -> TravelBooking:
    if b.source != "api":
        raise TravelError("This booking was made on the provider's site: open it there and record its status.")
    if not b.provider_booking_id:
        raise TravelError("No provider booking ID to check.")
    try:
        if b.category == "flight":
            o = await api.flight_order(b.provider_booking_id)
            names = {n.lower() for n in o["passengers"]}
            expected = {f"{p.get('given_name', '')} {p.get('family_name', '')}".strip().lower()
                        for p in _travelers(db, b.user_id, loads(b.traveler_ids, []))}
            if o.get("cancelled_at"):
                b.status = "cancelled"
                _verify_note(b, "cancelled", "provider read-back", f"Order {o['id']} is cancelled at the airline.")
            elif o.get("booking_reference") and o["tickets"] and names == expected:
                b.status, b.reference = "confirmed", o["booking_reference"]
                b.payment_status = "paid" if o["paid"] else b.payment_status
                _verify_note(b, "confirmed", "provider read-back",
                             f"{o.get('airline') or 'Airline'} PNR {o['booking_reference']}, e-ticket(s) "
                             f"{', '.join(o['tickets'])}, passengers {', '.join(o['passengers'])}.")
            else:
                missing = []
                if not o.get("booking_reference"):
                    missing.append("PNR")
                if not o["tickets"]:
                    missing.append("e-ticket numbers")
                if names != expected:
                    missing.append("matching passenger names")
                b.status = "pending" if names == expected else "verification_required"
                _verify_note(b, b.status, "provider read-back", "Order found but still missing: " + ", ".join(missing))
        else:
            s = await api.stays_booking(b.provider_booking_id)
            if s.get("status") == "confirmed":
                b.status, b.reference = "confirmed", s.get("reference") or b.reference
                _verify_note(b, "confirmed", "provider read-back",
                             f"{s.get('property') or 'Property'} booking {b.reference} confirmed for "
                             f"{s.get('check_in')} → {s.get('check_out')}.")
            elif s.get("status") == "cancelled":
                b.status = "cancelled"
                _verify_note(b, "cancelled", "provider read-back", "The stay is cancelled.")
            else:
                b.status = "pending"
                _verify_note(b, "pending", "provider read-back", f"Provider status: {s.get('status')}")
    except TravelApiError as exc:
        if b.status not in {"confirmed", "cancelled"}:
            b.status = "verification_required"
        _verify_note(b, "verification_required", "provider read-back", str(exc))
        db.commit()
        event(db, b.user_id, "verify.unavailable", str(exc), b.id, "warn")
        return b
    db.commit()
    if b.status == "confirmed":
        _add_expense(db, b)
        notify(db, b.user_id, "travel.booking", f"Booking confirmed: {b.title}"[:200],
               loads(b.verification, {}).get("detail", ""), link="travel-bookings")
    event(db, b.user_id, f"verify.{b.status}", loads(b.verification, {}).get("detail", ""), b.id,
          "info" if b.status == "confirmed" else "warn")
    return b


def _add_expense(db: Session, b: TravelBooking) -> None:
    if db.query(TravelExpense).filter(TravelExpense.booking_id == b.id, TravelExpense.amount > 0).first():
        return
    db.add(TravelExpense(user_id=b.user_id, booking_id=b.id, category=b.category, description=b.title[:200],
                         amount=b.amount, currency=b.currency, spent_on=_now()))
    db.commit()


def record_booking(db: Session, user_id: str, data: dict, actor: str) -> TravelBooking:
    """A booking made on the provider's own site/app, recorded with its reference so it can be tracked."""
    category = data.get("category")
    if category not in rules.CATEGORIES:
        raise TravelError("Choose a category.")
    if not (data.get("reference") or "").strip():
        raise TravelError("Enter the PNR / booking / order ID shown by the provider.")
    details = {k: v for k, v in (data.get("details") or {}).items() if isinstance(v, (str, int, float, bool))}
    berth = str(details.get("berth_status") or "").upper()
    if category == "rail" and berth not in rules.BERTH:
        raise TravelError("Choose the berth status exactly as on the ticket: CNF, RAC, WL, RLWL, PQWL or TQWL.")
    breakdown = {k: float(data.get("breakdown", {}).get(k) or 0) for k in (*rules.COST_FIELDS, "discount")}
    amount = rules.final_cost(breakdown) if any(breakdown.values()) else float(data.get("amount") or 0)
    has_confirmation = bool(data.get("provider_confirmation"))
    if category == "rail" and berth != "CNF":
        status, why = "pending", f"{berth}: {rules.BERTH[berth]}. It becomes confirmed only if the provider shows CNF."
    elif has_confirmation:
        status, why = "confirmed", f"Provider confirmation recorded by {actor} (from the provider's email/SMS/app)."
    else:
        status, why = "verification_required", "Recorded without a provider confirmation yet."
    b = TravelBooking(user_id=user_id, category=category, provider=str(data.get("provider") or "other")[:40],
                      source="manual", title=str(data.get("title") or data["reference"])[:200], status=status,
                      reference=str(data["reference"]).strip()[:120], currency=str(data.get("currency") or "INR")[:3],
                      amount=amount, breakdown=dumps(breakdown), details=dumps(details),
                      start_at=_parse_dt(data.get("start_at")), end_at=_parse_dt(data.get("end_at")),
                      payment_status=data.get("payment_status") or ("paid" if has_confirmation else "unknown"),
                      approved_by=actor)
    _verify_note(b, status, "recorded by you", why, "This provider has no API this app can read; open the provider "
                 "to check live status.")
    db.add(b)
    db.commit()
    if status == "confirmed" and b.amount:
        _add_expense(db, b)
    event(db, user_id, "booking.recorded", f"{b.title} ({b.reference}): {rules.STATUS_LABEL[status]}", b.id)
    return b


def update_manual(db: Session, b: TravelBooking, data: dict, actor: str) -> TravelBooking:
    if b.source != "manual":
        raise TravelError("API bookings are updated by verifying them with the provider.")
    details = loads(b.details, {})
    if data.get("berth_status"):
        berth = data["berth_status"].upper()
        if berth not in rules.BERTH:
            raise TravelError("Unknown berth status.")
        details["berth_status"] = berth
        if berth != "CNF" and b.status == "confirmed":
            b.status = "pending"
    b.details = dumps(details)
    if data.get("provider_confirmation"):
        if b.category == "rail" and details.get("berth_status") != "CNF":
            raise TravelError("RAC and waiting-list tickets are not confirmed. Update the berth status when it "
                              "shows CNF on IRCTC/NTES.")
        b.status = "confirmed"
        _verify_note(b, "confirmed", "recorded by you", f"Provider confirmation recorded by {actor}.")
        _add_expense(db, b)
    if data.get("status") in {"failed", "cancelled"}:
        b.status = data["status"]
    db.commit()
    event(db, b.user_id, "booking.updated", f"{b.title}: {rules.STATUS_LABEL.get(b.status, b.status)}", b.id)
    return b


async def cancel_quote(db: Session, b: TravelBooking) -> dict:
    if b.status != "confirmed" or b.source != "api" or b.category != "flight":
        raise TravelError("Cancellation quotes are available for confirmed flight bookings made here.")
    try:
        q = await api.flight_cancel_quote(b.provider_booking_id)
    except TravelApiError as exc:
        raise TravelError(f"The airline did not give a cancellation quote: {exc}") from exc
    details = loads(b.details, {})
    details["cancellation"] = q
    b.details = dumps(details)
    db.commit()
    event(db, b.user_id, "cancel.quoted", f"Refund {q.get('refund_currency')} {q.get('refund_amount')} to "
          f"{q.get('refund_to')}", b.id)
    return q


async def cancel(db: Session, b: TravelBooking, actor: str, confirm_refund: str | None = None) -> TravelBooking:
    if b.status not in {"confirmed", "pending"}:
        raise TravelError("Only confirmed or pending bookings can be cancelled.")
    if b.source == "manual":
        raise TravelError("Cancel this booking on the provider's site, then record the cancellation and refund here.")
    try:
        if b.category == "flight":
            q = loads(b.details, {}).get("cancellation")
            if not q:
                raise TravelError("Get the cancellation quote first, so you see the refund before cancelling.")
            if confirm_refund is None or str(confirm_refund) != str(q.get("refund_amount")):
                raise TravelError(f"Confirm the refund amount ({q.get('refund_currency')} {q.get('refund_amount')}) "
                                  "to cancel.")
            done = await api.flight_cancel_confirm(q["id"])
            b.status = "cancelled"
            refund = float(done.get("refund_amount") or 0)
            b.refund_amount = refund
            # balance refunds are settled by Duffel immediately; card refunds take the card issuer's time
            b.refund_status = "refunded" if done.get("refund_to") == "balance" and refund else (
                "pending" if refund else "")
            if b.refund_status:
                b.status = "refunded" if b.refund_status == "refunded" else "refund_pending"
        else:
            res = await api.stays_cancel(b.provider_booking_id)
            b.status = "cancelled" if res.get("status") == "cancelled" else "verification_required"
            b.refund_status = "pending" if b.status == "cancelled" else ""
            if b.refund_status:
                b.status = "refund_pending"
    except TravelApiError as exc:
        b.error = str(exc)
        db.commit()
        event(db, b.user_id, "cancel.failed", str(exc), b.id, "error")
        raise TravelError(f"Cancellation failed: {exc}") from exc
    db.commit()
    if b.refund_status == "refunded":
        db.add(TravelExpense(user_id=b.user_id, booking_id=b.id, category=b.category, description=f"Refund: {b.title}"[:200],
                             amount=-b.refund_amount, currency=b.currency, spent_on=_now()))
        db.commit()
    event(db, b.user_id, "booking.cancelled", f"{b.title} by {actor}: {rules.STATUS_LABEL[b.status]}", b.id)
    return b


def record_refund(db: Session, b: TravelBooking, status: str, amount: float, actor: str) -> TravelBooking:
    if status not in {"pending", "refunded"}:
        raise TravelError("Refund status must be pending or refunded.")
    if b.source == "api" and b.provider == "duffel":
        raise TravelError("Refunds for Duffel bookings are recorded automatically from the provider.")
    b.refund_status, b.refund_amount = status, max(0.0, float(amount))
    b.status = "refunded" if status == "refunded" else "refund_pending"
    db.commit()
    if status == "refunded" and not db.query(TravelExpense).filter(TravelExpense.booking_id == b.id,
                                                                  TravelExpense.amount < 0).first():
        db.add(TravelExpense(user_id=b.user_id, booking_id=b.id, category=b.category, description=f"Refund: {b.title}"[:200],
                             amount=-b.refund_amount, currency=b.currency, spent_on=_now()))
        db.commit()
    event(db, b.user_id, f"refund.{status}", f"{b.title}: {b.currency} {b.refund_amount:,.2f} (recorded by {actor})", b.id)
    return b


# ===================================================================== comparisons, expenses
def comparison_dict(c: TravelComparison) -> dict:
    options = loads(c.options, [])
    for o in options:
        o["final"] = rules.final_cost(o)
    return {"id": c.id, "title": c.title, "category": c.category, "options": options,
            "ranking": rules.rank([dict(o) for o in options]) if options else None,
            "created_at": iso(c.created_at), "updated_at": iso(c.updated_at)}


def save_comparison(db: Session, user_id: str, data: dict, c: TravelComparison | None = None) -> TravelComparison:
    options = []
    for i, o in enumerate(data.get("options") or []):
        if not str(o.get("label") or "").strip():
            continue
        clean = {"id": str(o.get("id") or f"o{i + 1}"), "label": str(o["label"])[:120],
                 "provider": str(o.get("provider") or "")[:60], "currency": str(o.get("currency") or "INR")[:3],
                 "url": str(o.get("url") or "")[:500], "notes": str(o.get("notes") or "")[:500],
                 "available": bool(o.get("available", True))}
        for k in (*rules.COST_FIELDS, "discount"):
            clean[k] = round(max(0.0, float(o.get(k) or 0)), 2)
        for k, hi in (("quality", 5), ("convenience", 1)):
            v = o.get(k)
            clean[k] = None if v in (None, "") else max(0.0, min(float(hi), float(v)))
        options.append(clean)
    if not options:
        raise TravelError("Add at least one option with a name.")
    c = c or TravelComparison(user_id=user_id)
    c.title = str(data.get("title") or "Comparison")[:200]
    c.category = data.get("category") if data.get("category") in rules.CATEGORIES else "other"
    c.options, c.updated_at = dumps(options), now_utc()
    db.add(c)
    db.commit()
    return c


def expenses(db: Session, user_id: str, days: int = 90) -> dict:
    since = _now() - timedelta(days=days)
    rows = db.query(TravelExpense).filter(TravelExpense.user_id == user_id, TravelExpense.spent_on >= since).order_by(
        TravelExpense.spent_on.desc()).all()
    totals: dict[str, dict[str, float]] = {}
    for r in rows:
        cur = totals.setdefault(r.currency, {})
        cur[r.category] = round(cur.get(r.category, 0) + r.amount, 2)
    return {"days": days, "items": [{"id": r.id, "booking_id": r.booking_id, "category": r.category,
                                     "description": r.description, "amount": r.amount, "currency": r.currency,
                                     "spent_on": iso(r.spent_on)} for r in rows],
            "totals": {cur: {"by_category": cats, "total": round(sum(cats.values()), 2)} for cur, cats in totals.items()}}


# ===================================================================== destinations, discovery, itineraries
OFFICIAL_VISA = [
    {"name": "Indian passport services (MEA)", "url": "https://www.passportindia.gov.in"},
    {"name": "India e-Visa (for visitors to India)", "url": "https://indianvisaonline.gov.in/evisa/"},
    {"name": "IATA Travel Centre (entry & health rules used by airlines)", "url": "https://www.iatatravelcentre.com"},
]


async def forecast(lat: float, lon: float, name: str) -> str:
    """3-day forecast for exact coordinates (geocoding by name can pick a different town with a similar name)."""
    from ..config import settings as cfg
    from ..tools.base import ToolError
    from ..tools.weather import CODES, _get, _hosts

    if not cfg.weather_enabled:
        raise ToolError("The weather service is disabled on this server.")
    _, host = _hosts()
    data = await _get(f"{host}/v1/forecast", {
        "latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 3,
        "current": "temperature_2m,weather_code", "daily": "weather_code,temperature_2m_max,temperature_2m_min,"
                                                            "precipitation_probability_max"})
    cur, daily = data.get("current") or {}, data.get("daily") or {}
    lines = [f"Weather near {name.split(',')[0]}: now {cur.get('temperature_2m')}°C, "
             f"{CODES.get(cur.get('weather_code'), 'unknown conditions')}."]
    for i, day in enumerate(daily.get("time") or []):
        lines.append(f"{day}: {daily['temperature_2m_min'][i]}–{daily['temperature_2m_max'][i]}°C, "
                     f"{CODES.get(daily['weather_code'][i], 'unknown')}, rain chance "
                     f"{daily['precipitation_probability_max'][i]}%.")
    lines.append("Weather data by Open-Meteo.com (CC BY 4.0).")
    return "\n".join(lines)


async def destination(db: Session, user_id: str, place: str) -> dict:
    from ..tools.base import ToolError

    if not place.strip():
        raise TravelError("Enter a place.")
    out: dict[str, Any] = {"place": place, "sources": [], "visa_links": OFFICIAL_VISA,
                           "visa_note": "Visa and entry rules change and depend on your passport: check the "
                                        "destination government's official site or embassy. Approval is never "
                                        "guaranteed."}
    try:
        geo = await api.geocode(place)
        out["location"] = geo
    except TravelApiError as exc:
        raise TravelError(str(exc)) from exc
    country = geo.get("country") or place
    for key, fn, arg in (("country", api.country_facts, country), ("advice", api.travel_advice, country),
                         ("guide", api.guide_summary, place.split(",")[0].strip())):
        try:
            out[key] = await fn(arg)
        except TravelApiError as exc:
            out[key] = None
            out.setdefault("errors", []).append(f"{key}: {exc}")
    try:
        out["weather"] = await forecast(geo["lat"], geo["lon"], geo["name"])
    except ToolError as exc:
        out["weather"] = None
        out.setdefault("errors", []).append(f"weather: {exc}")
    event(db, user_id, "destination.researched", place)
    return out


async def discover(db: Session, user_id: str, data: dict) -> dict:
    provider = _llm()
    if not provider.available:
        raise TravelError("Destination suggestions are written by the language model: configure one in AI Models. "
                          "You can still research any place you name.")
    prefs = settings_dict(get_settings(db, user_id))["preferences"]
    prompt = (
        "Suggest 6 travel destinations. Use general, well-established knowledge only; do not invent prices, "
        "events or rules. Give cost levels as relative ranges (budget/moderate/expensive), not exact prices. "
        "Never state visa requirements as facts: say 'check official sources'.\n"
        f"From: {data.get('origin') or prefs.get('home_city', 'India')}. Region: {data.get('region') or 'any'}. "
        f"Days: {data.get('days') or 'flexible'}. Budget per person: {data.get('budget') or 'not given'}. "
        f"Month: {data.get('month') or 'flexible'}. Interests: {data.get('interests') or 'general'}. "
        f"Travelling: {data.get('party') or 'not given'}.\n"
        'Return JSON only: {"destinations": [{"name": str, "country": str, "why": str, "best_season": str, '
        '"cost_level": str, "family": str, "solo": str, "highlights": [str], "watch_out": str}]}')
    try:
        reply = await provider.complete([{"role": "user", "content": prompt}])
        text = reply.content or ""
        data_out = json.loads(text[text.find("{"): text.rfind("}") + 1])
    except Exception as exc:  # noqa: BLE001
        raise TravelError(f"The language model did not return suggestions: {exc}") from exc
    event(db, user_id, "destination.discovered", f"{len(data_out.get('destinations', []))} suggestions")
    return {"destinations": data_out.get("destinations", [])[:8], "generated_by": "ai",
            "note": "AI suggestions from general knowledge — research each place to see live advice, weather and facts."}


def _cost_plan(days: int, nights: int, travelers: int, inputs: dict) -> dict:
    """Budget / standard / premium totals from per-unit amounts the user entered. Nothing is invented."""
    plans = {}
    for tier in ("budget", "standard", "premium"):
        t = inputs.get(tier) or {}
        lines = {
            "transport": float(t.get("transport") or 0),
            "accommodation": float(t.get("hotel_per_night") or 0) * nights,
            "food": float(t.get("food_per_person_day") or 0) * days * travelers,
            "attractions": float(t.get("attractions_per_person") or 0) * travelers,
            "local_travel": float(t.get("local_per_day") or 0) * days,
            "other": float(t.get("other") or 0),
        }
        plans[tier] = {"lines": lines, "total": round(sum(lines.values()), 2)}
    return plans


async def plan_itinerary(db: Session, user_id: str, data: dict) -> TravelItinerary:
    dest, origin = (data.get("destination") or "").strip(), (data.get("origin") or "").strip()
    start, end = data.get("start_date") or "", data.get("end_date") or ""
    if not dest or not start or not end:
        raise TravelError("Enter the destination and the start and end dates.")
    nights = rules.nights(start, end)
    if nights <= 0 or nights > 30:
        raise TravelError("The trip must be 1 to 30 nights.")
    days, travelers = nights + 1, max(1, int(data.get("travelers") or 1))
    facts = await destination(db, user_id, dest)
    route = None
    if origin:
        try:
            route = await api.road_route(await api.geocode(origin), facts["location"])
        except TravelApiError:
            route = None
    plan: dict[str, Any] = {"costs": _cost_plan(days, nights, travelers, data.get("costs") or {}),
                            "currency": data.get("currency") or "INR", "road": route,
                            "facts": {k: facts.get(k) for k in ("country", "advice", "guide", "weather", "visa_links")},
                            "emergency": ["Save the local emergency number and your embassy's contact.",
                                          "Keep digital and paper copies of tickets, ID and insurance."],
                            "interests": data.get("interests") or ""}
    provider = _llm()
    if provider.available:
        context = json.dumps({"guide": (facts.get("guide") or {}).get("extract"),
                              "advice_summary": (facts.get("advice") or {}).get("summary"),
                              "weather": facts.get("weather"), "road": route}, ensure_ascii=False)[:4000]
        prompt = (f"Plan a {days}-day trip to {dest} from {origin or 'the traveller’s home'} for {travelers} "
                  f"traveller(s), {start} to {end}. Interests: {data.get('interests') or 'general sightseeing'}. "
                  "Use well-known attractions only; group nearby places on the same day to cut travel time. "
                  "Do NOT give prices, opening hours or bookings as facts. Facts available:\n" + context +
                  '\nReturn JSON only: {"days": [{"day": int, "title": str, "morning": str, "afternoon": str, '
                  '"evening": str, "food": str, "local_transport": str}], "tips": [str]}')
        try:
            reply = await provider.complete([{"role": "user", "content": prompt}])
            text = reply.content or ""
            ai = json.loads(text[text.find("{"): text.rfind("}") + 1])
            plan["days"], plan["tips"], plan["generated_by"] = ai.get("days", [])[:31], ai.get("tips", [])[:10], "ai"
        except Exception as exc:  # noqa: BLE001
            plan["notes"] = [f"The language model failed ({exc}); a blank day-by-day plan was made instead."]
    if not plan.get("days"):
        plan["days"] = [{"day": i + 1, "title": "Arrival" if i == 0 else "Departure" if i == days - 1 else f"Day {i + 1}",
                         "morning": "", "afternoon": "", "evening": "", "food": "", "local_transport": ""}
                        for i in range(days)]
        plan.setdefault("generated_by", "template")
    it = TravelItinerary(user_id=user_id, title=data.get("title") or f"{dest} trip", origin=origin, destination=dest,
                         start_date=start, end_date=end, travelers=travelers, plan=dumps(plan))
    db.add(it)
    db.commit()
    event(db, user_id, "itinerary.created", f"{it.title}: {days} days")
    return it


def itinerary_dict(it: TravelItinerary) -> dict:
    return {"id": it.id, "title": it.title, "origin": it.origin, "destination": it.destination,
            "start_date": it.start_date, "end_date": it.end_date, "travelers": it.travelers, "plan": loads(it.plan, {}),
            "created_at": iso(it.created_at)}


# ===================================================================== overview
def overview(db: Session, user_id: str) -> dict:
    bookings = db.query(TravelBooking).filter(TravelBooking.user_id == user_id).all()
    by_status: dict[str, int] = {}
    for b in bookings:
        by_status[b.status] = by_status.get(b.status, 0) + 1
    upcoming = sorted([b for b in bookings if b.start_at and _aware(b.start_at) >= _now()
                       and b.status in {"confirmed", "pending", "verification_required"}],
                      key=lambda b: _aware(b.start_at))[:8]
    s = settings_dict(get_settings(db, user_id))
    events = db.query(TravelEvent).filter(TravelEvent.user_id == user_id).order_by(TravelEvent.created_at.desc()).limit(15)
    trips = db.query(TravelItinerary).filter(TravelItinerary.user_id == user_id).order_by(
        TravelItinerary.created_at.desc()).limit(5).all()
    return {"by_status": by_status, "total": len(bookings), "upcoming": [booking_dict(b) for b in upcoming],
            "spent_this_month": spent_this_month(db, user_id, s["currency"]), "settings": s,
            "providers": [{"id": p.id, "name": p.name, "category": p.category, "kind": p.kind, "url": p.url,
                           "note": p.note, "region": p.region,
                           "status": (api.duffel_mode() if p.id.startswith("duffel") else "official link")}
                          for p in rules.PROVIDERS.values()],
            "itineraries": [itinerary_dict(t) for t in trips],
            "events": [{"id": e.id, "event": e.event, "detail": e.detail, "level": e.level,
                        "booking_id": e.booking_id, "created_at": iso(e.created_at)} for e in events],
            "llm_available": _llm().available}
