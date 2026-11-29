"""Official API connectors for travel.

- Duffel (flights + Stays): search with full prices, book, read back, cancel with refund. https://duffel.com/docs
- OpenStreetMap Nominatim (geocoding) and OSRM (road distance/time). Public servers: light use only, cached,
  identified by a User-Agent, as their usage policies require.
- REST Countries (country facts), GOV.UK foreign travel advice (official UK government advice), Wikivoyage (guide).

Failures are classified like the social connectors: auth, permission, rate_limit, transient (not sent, safe to
retry), ambiguous (a create call may have succeeded: never retried automatically), invalid, not_found.
"""
from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

import httpx

from ..config import settings

transport: httpx.AsyncBaseTransport | None = None  # tests swap in httpx.MockTransport
DUFFEL = "https://api.duffel.com"
_CACHE: dict[str, tuple[float, Any]] = {}


class TravelApiError(Exception):
    def __init__(self, message: str, kind: str = "invalid", status: int = 0):
        super().__init__(message)
        self.kind = kind
        self.status = status


def _message(resp: httpx.Response) -> str:
    try:
        data = resp.json()
    except ValueError:
        return (resp.text or resp.reason_phrase or "")[:300]
    errors = data.get("errors") if isinstance(data, dict) else None
    if errors:
        e = errors[0]
        return str(e.get("message") or e.get("title") or e)[:300]
    return str(data)[:300]


async def _call(method: str, url: str, *, create: bool = False, timeout: float = 30, **kw) -> httpx.Response:
    headers = {"User-Agent": settings.travel_http_user_agent, **kw.pop("headers", {})}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=10), transport=transport) as c:
            resp = await c.request(method, url, headers=headers, **kw)
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        raise TravelApiError(f"Could not connect ({type(exc).__name__}).", "transient") from exc
    except httpx.TimeoutException as exc:
        if create:
            raise TravelApiError("The provider did not answer in time. The booking may or may not exist, so it "
                                 "will not be retried automatically.", "ambiguous") from exc
        raise TravelApiError("The provider did not answer in time.", "transient") from exc
    except httpx.HTTPError as exc:
        raise TravelApiError(f"Network error: {type(exc).__name__}.", "ambiguous" if create else "transient") from exc
    if resp.status_code < 300:
        return resp
    msg, code = _message(resp), resp.status_code
    kind = {401: "auth", 403: "permission", 404: "not_found", 429: "rate_limit"}.get(code)
    if kind is None:
        kind = ("ambiguous" if create else "transient") if code >= 500 else "invalid"
    raise TravelApiError(f"{msg} (HTTP {code})", kind, code)


# ===================================================================== Duffel
def duffel_configured() -> bool:
    return bool(settings.duffel_access_token)


def duffel_mode() -> str:
    t = settings.duffel_access_token
    return "test" if t.startswith("duffel_test") else "live" if t else "off"


def _dh() -> dict:
    return {"Authorization": f"Bearer {settings.duffel_access_token}", "Duffel-Version": "v2",
            "Accept": "application/json", "Content-Type": "application/json"}


def _need_duffel() -> None:
    if not duffel_configured():
        raise TravelApiError("Flight booking is not set up: add DUFFEL_ACCESS_TOKEN on the server "
                             "(a free duffel_test_ token works for trying it).", "unconfigured")


def _minutes(iso_duration: str | None) -> int | None:
    """ISO 8601 duration like PT2H35M or P1DT3H -> minutes."""
    if not iso_duration:
        return None
    import re

    m = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?", iso_duration)
    if not m:
        return None
    d, h, mi = (int(x or 0) for x in m.groups())
    return d * 1440 + h * 60 + mi


def _offer(o: dict) -> dict:
    slices = []
    for s in o.get("slices") or []:
        segs = s.get("segments") or []
        slices.append({
            "origin": (s.get("origin") or {}).get("iata_code"), "destination": (s.get("destination") or {}).get("iata_code"),
            "duration_min": _minutes(s.get("duration")), "stops": max(0, len(segs) - 1),
            "segments": [{"flight": f"{(g.get('marketing_carrier') or {}).get('iata_code', '')}"
                                    f"{g.get('marketing_carrier_flight_number', '')}",
                          "carrier": (g.get("marketing_carrier") or {}).get("name"),
                          "from": (g.get("origin") or {}).get("iata_code"), "to": (g.get("destination") or {}).get("iata_code"),
                          "departing_at": g.get("departing_at"), "arriving_at": g.get("arriving_at"),
                          "cabin": ((g.get("passengers") or [{}])[0]).get("cabin_class_marketing_name")}
                         for g in segs]})
    bags = []
    for p in o.get("passengers") or []:
        for b in p.get("baggages") or []:
            bags.append(f"{b.get('quantity', 0)} × {b.get('type', 'bag').replace('_', ' ')}")
    cond = o.get("conditions") or {}
    refund = cond.get("refund_before_departure")
    change = cond.get("change_before_departure")
    total = float(o.get("total_amount") or 0)
    tax = float(o.get("tax_amount") or 0) if o.get("tax_amount") else None
    return {
        "id": o["id"], "provider": "duffel", "airline": (o.get("owner") or {}).get("name"),
        "currency": o.get("total_currency"), "total": total,
        "base": float(o["base_amount"]) if o.get("base_amount") else (total - tax if tax is not None else total),
        "taxes": tax or 0.0, "slices": slices, "baggage": sorted(set(bags)),
        "refundable": None if refund is None else bool(refund.get("allowed")),
        "refund_penalty": (refund or {}).get("penalty_amount"),
        "changeable": None if change is None else bool(change.get("allowed")),
        "change_penalty": (change or {}).get("penalty_amount"),
        "expires_at": o.get("expires_at"),
        "duration_min": sum(s["duration_min"] or 0 for s in slices) or None,
        "stops": sum(s["stops"] for s in slices),
    }


async def flight_search(origin: str, destination: str, date: str, return_date: str = "", adults: int = 1,
                        children: int = 0, cabin: str = "economy") -> dict:
    _need_duffel()
    slices = [{"origin": origin.upper(), "destination": destination.upper(), "departure_date": date}]
    if return_date:
        slices.append({"origin": destination.upper(), "destination": origin.upper(), "departure_date": return_date})
    passengers = [{"type": "adult"}] * adults + [{"age": 10}] * children
    resp = await _call("POST", f"{DUFFEL}/air/offer_requests?return_offers=true&supplier_timeout=20000",
                       headers=_dh(), json={"data": {"slices": slices, "passengers": passengers,
                                                     "cabin_class": cabin}}, timeout=45)
    data = resp.json()["data"]
    return {"offer_request_id": data["id"], "passenger_ids": [p["id"] for p in data.get("passengers") or []],
            "offers": [_offer(o) for o in (data.get("offers") or [])[:50]]}


async def flight_offer(offer_id: str) -> dict:
    _need_duffel()
    resp = await _call("GET", f"{DUFFEL}/air/offers/{offer_id}", headers=_dh())
    raw = resp.json()["data"]
    out = _offer(raw)
    out["passenger_ids"] = [p["id"] for p in raw.get("passengers") or []]
    return out


async def flight_book(offer_id: str, amount: str, currency: str, passengers: list[dict], key: str) -> dict:
    _need_duffel()
    body = {"data": {"type": "instant", "selected_offers": [offer_id], "passengers": passengers,
                     "payments": [{"type": "balance", "currency": currency, "amount": amount}],
                     "metadata": {"idempotency_key": key}}}
    resp = await _call("POST", f"{DUFFEL}/air/orders", headers=_dh(), json=body, create=True, timeout=60)
    return _order(resp.json()["data"])


def _order(o: dict) -> dict:
    docs = [d.get("unique_identifier") for d in o.get("documents") or [] if d.get("type") == "electronic_ticket"]
    pay = o.get("payment_status") or {}
    return {"id": o.get("id"), "booking_reference": o.get("booking_reference"), "tickets": docs,
            "total": o.get("total_amount"), "currency": o.get("total_currency"),
            "paid": bool(pay.get("paid_at")) or pay.get("awaiting_payment") is False,
            "cancelled_at": o.get("cancelled_at"),
            "passengers": [f"{p.get('given_name', '')} {p.get('family_name', '')}".strip()
                           for p in o.get("passengers") or []],
            "airline": (o.get("owner") or {}).get("name")}


async def flight_order(order_id: str) -> dict:
    _need_duffel()
    return _order((await _call("GET", f"{DUFFEL}/air/orders/{order_id}", headers=_dh())).json()["data"])


async def flight_cancel_quote(order_id: str) -> dict:
    _need_duffel()
    d = (await _call("POST", f"{DUFFEL}/air/order_cancellations", headers=_dh(),
                     json={"data": {"order_id": order_id}})).json()["data"]
    return {"id": d["id"], "refund_amount": d.get("refund_amount"), "refund_currency": d.get("refund_currency"),
            "refund_to": d.get("refund_to"), "expires_at": d.get("expires_at")}


async def flight_cancel_confirm(cancellation_id: str) -> dict:
    _need_duffel()
    d = (await _call("POST", f"{DUFFEL}/air/order_cancellations/{cancellation_id}/actions/confirm", headers=_dh(),
                     create=True)).json()["data"]
    return {"id": d["id"], "confirmed_at": d.get("confirmed_at"), "refund_amount": d.get("refund_amount"),
            "refund_currency": d.get("refund_currency"), "refund_to": d.get("refund_to")}


# --------------------------------------------------------------------- Duffel Stays
async def stays_search(lat: float, lon: float, check_in: str, check_out: str, adults: int = 1,
                       rooms: int = 1, radius_km: int = 5) -> list[dict]:
    _need_duffel()
    body = {"data": {"rooms": rooms, "check_in_date": check_in, "check_out_date": check_out,
                     "guests": [{"type": "adult"}] * adults,
                     "location": {"radius": radius_km, "geographic_coordinates": {"latitude": lat, "longitude": lon}}}}
    data = (await _call("POST", f"{DUFFEL}/stays/search", headers=_dh(), json=body, timeout=45)).json()["data"]
    out = []
    for r in (data.get("results") or [])[:40]:
        a = r.get("accommodation") or {}
        loc = (a.get("location") or {}).get("address") or {}
        out.append({"id": r.get("id"), "provider": "duffel_stays", "name": a.get("name"),
                    "stars": a.get("rating"), "review_score": a.get("review_score"),
                    "amenities": [x.get("description") or x.get("type") for x in a.get("amenities") or []][:12],
                    "address": ", ".join(x for x in (loc.get("line_one"), loc.get("city_name")) if x),
                    "total": float(r.get("cheapest_rate_total_amount") or 0),
                    "currency": r.get("cheapest_rate_currency"), "check_in": check_in, "check_out": check_out})
    return out


async def stays_rates(search_result_id: str) -> list[dict]:
    _need_duffel()
    d = (await _call("POST", f"{DUFFEL}/stays/search_results/{search_result_id}/actions/fetch_all_rates",
                     headers=_dh())).json()["data"]
    rates = []
    for room in (d.get("accommodation") or {}).get("rooms") or []:
        for rate in room.get("rates") or []:
            rates.append({"id": rate.get("id"), "room": room.get("name"), "total": float(rate.get("total_amount") or 0),
                          "currency": rate.get("total_currency"), "base": float(rate.get("base_amount") or 0),
                          "taxes": float(rate.get("tax_amount") or 0), "fees": float(rate.get("fee_amount") or 0),
                          "board": rate.get("board_type"), "payment": rate.get("payment_type"),
                          "refundable": bool(rate.get("cancellation_timeline"))})
    return rates


async def stays_quote(rate_id: str) -> dict:
    _need_duffel()
    d = (await _call("POST", f"{DUFFEL}/stays/quotes", headers=_dh(), json={"data": {"rate_id": rate_id}})).json()["data"]
    return {"id": d["id"], "total": float(d.get("total_amount") or 0), "currency": d.get("total_currency")}


async def stays_book(quote_id: str, guests: list[dict], email: str, phone: str, key: str) -> dict:
    _need_duffel()
    body = {"data": {"quote_id": quote_id, "guests": guests, "email": email, "phone_number": phone,
                     "metadata": {"idempotency_key": key}}}
    d = (await _call("POST", f"{DUFFEL}/stays/bookings", headers=_dh(), json=body, create=True, timeout=60)).json()["data"]
    return {"id": d.get("id"), "reference": d.get("reference"), "status": d.get("status")}


async def stays_booking(booking_id: str) -> dict:
    _need_duffel()
    d = (await _call("GET", f"{DUFFEL}/stays/bookings/{booking_id}", headers=_dh())).json()["data"]
    return {"id": d.get("id"), "reference": d.get("reference"), "status": d.get("status"),
            "check_in": d.get("check_in_date"), "check_out": d.get("check_out_date"),
            "property": (d.get("accommodation") or {}).get("name")}


async def stays_cancel(booking_id: str) -> dict:
    _need_duffel()
    d = (await _call("POST", f"{DUFFEL}/stays/bookings/{booking_id}/actions/cancel", headers=_dh(),
                     create=True)).json()["data"]
    return {"id": d.get("id"), "status": d.get("status"), "cancelled_at": d.get("cancelled_at")}


# ===================================================================== maps and destination data
def _cached(key: str, ttl: float):
    hit = _CACHE.get(key)
    return hit[1] if hit and time.time() - hit[0] < ttl else None


async def geocode(place: str) -> dict:
    key = f"geo:{place.lower().strip()}"
    if (hit := _cached(key, 86400)) is not None:
        return hit
    data = (await _call("GET", "https://nominatim.openstreetmap.org/search",
                        params={"q": place, "format": "jsonv2", "limit": 1, "addressdetails": 1})).json()
    if not data:
        raise TravelApiError(f"No place called '{place}' was found on OpenStreetMap.", "not_found")
    g = data[0]
    out = {"name": g.get("display_name", place), "lat": float(g["lat"]), "lon": float(g["lon"]),
           "country": (g.get("address") or {}).get("country"),
           "country_code": ((g.get("address") or {}).get("country_code") or "").upper()}
    _CACHE[key] = (time.time(), out)
    return out


async def road_route(a: dict, b: dict) -> dict:
    url = f"https://router.project-osrm.org/route/v1/driving/{a['lon']},{a['lat']};{b['lon']},{b['lat']}"
    data = (await _call("GET", url, params={"overview": "false"})).json()
    routes = data.get("routes") or []
    if data.get("code") != "Ok" or not routes:
        raise TravelApiError("No road route was found between these places.", "not_found")
    r = routes[0]
    return {"distance_km": round(r["distance"] / 1000, 1), "duration_min": round(r["duration"] / 60)}


async def country_facts(name: str) -> dict:
    key = f"country:{name.lower()}"
    if (hit := _cached(key, 7 * 86400)) is not None:
        return hit
    data = (await _call("GET", f"https://restcountries.com/v3.1/name/{quote(name)}",
                        params={"fields": "name,capital,currencies,languages,region,subregion,timezones,flags,"
                                          "cca2,population,car"})).json()
    if not data:
        raise TravelApiError("Country not found.", "not_found")
    c = data[0]
    out = {"name": (c.get("name") or {}).get("common"), "official_name": (c.get("name") or {}).get("official"),
           "code": c.get("cca2"), "capital": ", ".join(c.get("capital") or []), "region": c.get("region"),
           "subregion": c.get("subregion"),
           "currencies": [f"{v.get('name')} ({k})" for k, v in (c.get("currencies") or {}).items()],
           "languages": list((c.get("languages") or {}).values()), "timezones": c.get("timezones") or [],
           "drives_on": (c.get("car") or {}).get("side"), "flag": (c.get("flags") or {}).get("png"),
           "population": c.get("population")}
    _CACHE[key] = (time.time(), out)
    return out


async def travel_advice(country: str) -> dict:
    """GOV.UK foreign travel advice (official UK government advice, written for British travellers)."""
    slug = country.lower().strip().replace("&", "and").replace(" ", "-")
    key = f"fcdo:{slug}"
    if (hit := _cached(key, 6 * 3600)) is not None:
        return hit
    data = (await _call("GET", f"https://www.gov.uk/api/content/foreign-travel-advice/{slug}")).json()
    parts = [{"title": p.get("title"), "slug": p.get("slug")} for p in (data.get("details") or {}).get("parts") or []]
    alert = (data.get("details") or {}).get("alert_status") or []
    out = {"title": data.get("title"), "summary": data.get("description"),
           "updated": data.get("public_updated_at"), "alert_status": alert,
           "url": f"https://www.gov.uk/foreign-travel-advice/{slug}", "sections": parts,
           "source": "GOV.UK Foreign, Commonwealth & Development Office (advice for British travellers)"}
    _CACHE[key] = (time.time(), out)
    return out


async def guide_summary(title: str) -> dict:
    key = f"wv:{title.lower()}"
    if (hit := _cached(key, 86400)) is not None:
        return hit
    data = (await _call("GET", f"https://en.wikivoyage.org/api/rest_v1/page/summary/{quote(title.replace(' ', '_'))}",
                        follow_redirects=True)).json()
    out = {"title": data.get("title"), "extract": data.get("extract"),
           "url": ((data.get("content_urls") or {}).get("desktop") or {}).get("page"),
           "image": (data.get("thumbnail") or {}).get("source"),
           "source": "Wikivoyage (CC BY-SA)"}
    _CACHE[key] = (time.time(), out)
    return out
