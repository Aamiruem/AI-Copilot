"""Providers, statuses, the final-cost formula, ranking and booking authorisation. Pure functions only.

Provider kinds
- api:  searched and booked through an official, documented API this app integrates (Duffel).
- link: no public booking API is available to third-party apps. The app opens the provider's official site or
        app (pre-filled where the provider supports it) and the user books there, then records the PNR/order ID.
        Nothing is scraped, and no login, OTP or CAPTCHA is ever automated.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any
from urllib.parse import quote, quote_plus, urlencode

CATEGORIES = ("flight", "hotel", "rail", "cab", "transit", "food", "restaurant", "shopping", "other")
STATUSES = ("draft", "awaiting_approval", "processing", "confirmed", "pending", "failed", "cancelled",
            "refund_pending", "refunded", "verification_required")
STATUS_LABEL = {"confirmed": "CONFIRMED", "pending": "PENDING", "failed": "FAILED", "cancelled": "CANCELLED",
                "refund_pending": "REFUND PENDING", "refunded": "REFUNDED",
                "verification_required": "VERIFICATION REQUIRED", "draft": "Draft",
                "awaiting_approval": "Awaiting your approval", "processing": "Processing…"}
PERMISSIONS = ("search_only", "confirm", "preauthorized")
# Rail berth statuses (Indian Railways): only CNF is a confirmed seat
BERTH = {"CNF": "Confirmed", "RAC": "Reservation Against Cancellation (not confirmed)",
         "WL": "Waiting list (not confirmed)", "RLWL": "Remote location waiting list (not confirmed)",
         "PQWL": "Pooled quota waiting list (not confirmed)", "TQWL": "Tatkal waiting list (not confirmed)"}


@dataclass(frozen=True)
class Provider:
    id: str
    name: str
    category: str
    kind: str  # api | link
    url: str
    note: str = ""
    region: str = "Global"


PROVIDERS: dict[str, Provider] = {p.id: p for p in (
    Provider("duffel", "Duffel (airlines)", "flight", "api", "https://duffel.com",
             "Licensed airline booking API: live prices with taxes, booking, e-tickets, cancellation and refunds."),
    Provider("duffel_stays", "Duffel Stays (hotels)", "hotel", "api", "https://duffel.com/stays",
             "Hotel search and booking through Duffel. Needs Stays access enabled on your Duffel account."),
    Provider("google_flights", "Google Flights", "flight", "link", "https://www.google.com/travel/flights",
             "Compare airlines; book on the airline or agent site it links to."),
    Provider("booking_com", "Booking.com", "hotel", "link", "https://www.booking.com"),
    Provider("irctc", "IRCTC (Indian Railways)", "rail", "link", "https://www.irctc.co.in/nget/train-search",
             "Official railway booking. Booking needs your IRCTC login, OTP and CAPTCHA — done by you, never "
             "automated.", "India"),
    Provider("ntes", "NTES train running status", "rail", "link", "https://enquiry.indianrail.gov.in/mntes/",
             "Official Indian Railways running status.", "India"),
    Provider("uber", "Uber", "cab", "link", "https://m.uber.com",
             "Opens Uber with pickup and drop filled in; the app shows the real fare before you confirm."),
    Provider("ola", "Ola", "cab", "link", "https://book.olacabs.com", "Opens Ola with pickup and drop.", "India"),
    Provider("rapido", "Rapido", "cab", "link", "https://www.rapido.bike", "Bike taxis and autos.", "India"),
    Provider("google_maps_transit", "Google Maps (public transport)", "transit", "link",
             "https://www.google.com/maps", "Metro, bus and train routes with times and fares where available."),
    Provider("dmrc", "Delhi Metro (DMRC)", "transit", "link", "https://www.delhimetrorail.com", "", "India"),
    Provider("bmrcl", "Namma Metro (Bengaluru)", "transit", "link", "https://english.bmrc.co.in", "", "India"),
    Provider("mumbai_metro", "Mumbai Metro", "transit", "link", "https://www.mmmocl.co.in", "", "India"),
    Provider("swiggy", "Swiggy", "food", "link", "https://www.swiggy.com", "", "India"),
    Provider("zomato", "Zomato", "food", "link", "https://www.zomato.com", "", "India"),
    Provider("amazon_in", "Amazon.in", "shopping", "link", "https://www.amazon.in", "", "India"),
    Provider("flipkart", "Flipkart", "shopping", "link", "https://www.flipkart.com", "", "India"),
    Provider("myntra", "Myntra", "shopping", "link", "https://www.myntra.com", "", "India"),
)}


def provider(pid: str) -> Provider:
    if pid not in PROVIDERS:
        raise ValueError(f"Unknown provider: {pid}")
    return PROVIDERS[pid]


def deep_links(category: str, q: dict[str, Any]) -> list[dict]:
    """Official links for a search, pre-filled only with parameters the provider documents or accepts publicly."""
    links: list[dict] = []
    if category == "flight":
        text = f"Flights from {q.get('origin', '')} to {q.get('destination', '')} on {q.get('date', '')}"
        if q.get("return_date"):
            text += f" returning {q['return_date']}"
        links.append({"provider": "google_flights", "url": "https://www.google.com/travel/flights?q=" + quote(text)})
    elif category == "hotel":
        params = {"ss": q.get("city", ""), "checkin": q.get("check_in", ""), "checkout": q.get("check_out", ""),
                  "group_adults": q.get("adults", 1), "no_rooms": q.get("rooms", 1)}
        links.append({"provider": "booking_com",
                      "url": "https://www.booking.com/searchresults.html?" + urlencode(params)})
    elif category == "rail":
        links += [{"provider": "irctc", "url": PROVIDERS["irctc"].url},
                  {"provider": "ntes", "url": PROVIDERS["ntes"].url}]
    elif category == "cab":
        p, d = q.get("pickup") or {}, q.get("drop") or {}
        if p.get("lat") is not None and d.get("lat") is not None:
            uber = {"action": "setPickup", "pickup[latitude]": p["lat"], "pickup[longitude]": p["lon"],
                    "pickup[formatted_address]": p.get("name", ""), "dropoff[latitude]": d["lat"],
                    "dropoff[longitude]": d["lon"], "dropoff[formatted_address]": d.get("name", "")}
            links.append({"provider": "uber", "url": "https://m.uber.com/ul/?" + urlencode(uber)})
            ola = {"pickup_lat": p["lat"], "pickup_lng": p["lon"], "drop_lat": d["lat"], "drop_lng": d["lon"]}
            links.append({"provider": "ola", "url": "https://book.olacabs.com/?" + urlencode(ola)})
        links.append({"provider": "rapido", "url": PROVIDERS["rapido"].url})
    elif category == "transit":
        params = {"api": 1, "origin": q.get("from", ""), "destination": q.get("to", ""), "travelmode": "transit"}
        links.append({"provider": "google_maps_transit", "url": "https://www.google.com/maps/dir/?" + urlencode(params)})
        city = (q.get("from", "") + " " + q.get("to", "")).lower()
        for pid, words in (("dmrc", ("delhi", "noida", "gurugram", "gurgaon")), ("bmrcl", ("bengaluru", "bangalore")),
                           ("mumbai_metro", ("mumbai",))):
            if any(w in city for w in words):
                links.append({"provider": pid, "url": PROVIDERS[pid].url})
    elif category in {"food", "restaurant"}:
        term = q.get("query", "")
        links.append({"provider": "swiggy", "url": "https://www.swiggy.com/search?query=" + quote_plus(term)})
        links.append({"provider": "zomato", "url": PROVIDERS["zomato"].url})
    elif category == "shopping":
        term = q.get("query", "")
        links += [{"provider": "amazon_in", "url": "https://www.amazon.in/s?k=" + quote_plus(term)},
                  {"provider": "flipkart", "url": "https://www.flipkart.com/search?q=" + quote_plus(term)},
                  {"provider": "myntra", "url": "https://www.myntra.com/" + quote(term.replace(' ', '-'))}]
    for link in links:
        link["name"] = PROVIDERS[link["provider"]].name
        link["note"] = PROVIDERS[link["provider"]].note
    return links


# ------------------------------------------------------------------ final cost and ranking
COST_FIELDS = ("base", "taxes", "service_fee", "booking_fee", "delivery", "optional")


def final_cost(option: dict) -> float:
    """Final cost = base + taxes + service fees + booking charges + delivery + optional charges - discounts."""
    total = sum(float(option.get(k) or 0) for k in COST_FIELDS) - float(option.get("discount") or 0)
    return round(max(total, 0.0), 2)


def rank(options: list[dict]) -> dict:
    """Cheapest, best value and premium, with the reason for each. Options must share one currency."""
    opts = [o for o in options if o.get("available", True)]
    if not opts:
        return {"cheapest": None, "best_value": None, "premium": None, "notes": ["No available options."]}
    currencies = {o.get("currency", "") for o in opts}
    notes = []
    if len(currencies) > 1:
        notes.append("Options are in different currencies (" + ", ".join(sorted(currencies)) +
                     "): compare them only after converting at your bank's rate.")
    for o in opts:
        o["final"] = final_cost(o)
    prices = [o["final"] for o in opts]
    lo, hi = min(prices), max(prices)

    def quality(o) -> float | None:
        q = o.get("quality")  # 0-5 (rating, stars or a class score)
        return None if q in (None, "") else max(0.0, min(5.0, float(q)))

    def value_score(o) -> float:
        price_part = 1.0 if hi == lo else 1 - (o["final"] - lo) / (hi - lo)
        q = quality(o)
        q_part = 0.5 if q is None else q / 5
        conv = o.get("convenience")  # 0-1, e.g. shorter duration / fewer stops
        conv_part = 0.5 if conv is None else max(0.0, min(1.0, float(conv)))
        return 0.45 * price_part + 0.4 * q_part + 0.15 * conv_part

    cheapest = min(opts, key=lambda o: (o["final"], -(quality(o) or 0)))
    best = max(opts, key=value_score)
    rated = [o for o in opts if quality(o) is not None]
    premium = max(rated, key=lambda o: (quality(o), -o["final"])) if rated else max(opts, key=lambda o: o["final"])
    cur = cheapest.get("currency", "")
    out = {
        "cheapest": {"id": cheapest["id"], "reason": f"Lowest final payable amount: {cur} {cheapest['final']:,.2f} "
                     "including every listed charge."},
        "best_value": {"id": best["id"], "reason": "Best balance of final price"
                       + (f" ({best.get('currency', '')} {best['final']:,.2f})")
                       + (f", quality {quality(best)}/5" if quality(best) is not None else "")
                       + (", convenience" if best.get("convenience") is not None else "") + "."},
        "premium": {"id": premium["id"], "reason": (f"Highest quality ({quality(premium)}/5)" if quality(premium)
                                                    is not None else "Highest price, no quality data")
                    + f" at {premium.get('currency', '')} {premium['final']:,.2f}."},
        "notes": notes,
    }
    if not rated:
        out["notes"].append("No ratings were given, so 'premium' is only the most expensive option.")
    return out


# ------------------------------------------------------------------ authorisation
NEEDS_EXPLICIT = {"flight", "hotel", "rail"}  # travel tickets and stays: always confirm unless preauthorized exactly


def authorize(settings: dict, *, category: str, provider_id: str, amount: float, currency: str,
              spent_this_month: float, confirmed: bool, expected_total: float | None, refundable: bool | None) -> dict:
    """Decide whether a booking may execute now. Returns {ok, needs_confirmation, reason}."""
    level = settings.get("permission", "confirm")
    if level == "search_only":
        return {"ok": False, "needs_confirmation": False,
                "reason": "Your permission level is 'search only': bookings are disabled. Change it in Travel settings."}
    confirmed_ok = confirmed and expected_total is not None and abs(float(expected_total) - float(amount)) < 0.005
    if confirmed and not confirmed_ok:
        return {"ok": False, "needs_confirmation": True,
                "reason": f"The price changed: it is now {currency} {amount:,.2f}. Review and confirm the new amount."}
    if level == "preauthorized":
        within = (currency == settings.get("currency") and settings.get("per_booking_limit", 0) > 0
                  and amount <= settings["per_booking_limit"]
                  and (not settings.get("monthly_limit") or spent_this_month + amount <= settings["monthly_limit"]))
        allowed = (provider_id in settings.get("preauthorized_providers", [])
                   and category in settings.get("preauthorized_categories", []))
        if within and allowed and refundable is not False:
            return {"ok": True, "needs_confirmation": False, "reason": "Within your preauthorized limits."}
        if not confirmed_ok:
            why = ("non-refundable" if refundable is False else "outside your preauthorized providers, categories "
                   "or limits")
            return {"ok": False, "needs_confirmation": True,
                    "reason": f"This booking is {why}: confirm the exact amount to continue."}
        return {"ok": True, "needs_confirmation": False, "reason": "Confirmed by you."}
    if not confirmed_ok:
        return {"ok": False, "needs_confirmation": True,
                "reason": f"Confirm the final amount ({currency} {amount:,.2f}) to book."}
    return {"ok": True, "needs_confirmation": False, "reason": "Confirmed by you."}


def nights(check_in: str, check_out: str) -> int:
    try:
        return max(0, (date.fromisoformat(check_out) - date.fromisoformat(check_in)).days)
    except ValueError:
        return 0
