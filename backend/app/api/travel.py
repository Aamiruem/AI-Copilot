"""Travel & bookings API (per workspace): search, compare, book with authorisation, verify, cancel, refunds,
expenses, destinations and itineraries. No card numbers, CVV, banking passwords or OTPs are ever accepted."""
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import TravelBooking, TravelComparison, TravelEvent, TravelExpense, TravelItinerary, TravelTraveler, User
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..travel import rules, service
from ..travel.service import TravelError

router = APIRouter(prefix="/api/travel", tags=["travel"])
search_limiter = RateLimiter(30)  # outbound provider/map calls per user per minute


def _err(exc: Exception) -> HTTPException:
    return HTTPException(422, str(exc))


def _actor(user: User) -> str:
    return user.name or user.email


def _rate(user: User) -> None:
    if not search_limiter.allow(f"travel:{user.id}"):
        raise HTTPException(429, "Too many searches: wait a minute (map and provider services have fair-use limits).")


def _own(db: Session, model, user: User, obj_id: str, what: str):
    obj = db.get(model, obj_id)
    if obj is None or obj.user_id != user.id:
        raise HTTPException(404, f"{what} not found")
    return obj


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.overview(db, user.id)


@router.get("/reference")
def reference(user: User = Depends(current_user)):
    return {"categories": list(rules.CATEGORIES), "permissions": list(rules.PERMISSIONS), "berth": rules.BERTH,
            "status_labels": rules.STATUS_LABEL,
            "providers": [{"id": p.id, "name": p.name, "category": p.category, "kind": p.kind, "url": p.url,
                           "note": p.note, "region": p.region} for p in rules.PROVIDERS.values()]}


# ------------------------------------------------------------------ settings + travellers
class SettingsIn(BaseModel):
    permission: Literal["search_only", "confirm", "preauthorized"] | None = None
    currency: str | None = Field(default=None, max_length=3)
    per_booking_limit: float | None = Field(default=None, ge=0)
    monthly_limit: float | None = Field(default=None, ge=0)
    preauthorized_providers: list[str] | None = None
    preauthorized_categories: list[str] | None = None
    preferences: dict[str, str] | None = None


@router.get("/settings")
def get_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.settings_dict(service.get_settings(db, user.id))


@router.put("/settings")
def put_settings(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.update_settings(db, user.id, body.model_dump(exclude_none=True))
    except TravelError as exc:
        raise _err(exc) from exc


class TravelerIn(BaseModel):
    label: str = Field(default="", max_length=120)
    title: str = ""
    given_name: str = Field(max_length=80)
    family_name: str = Field(max_length=80)
    born_on: str = ""
    gender: str = ""
    email: str = Field(default="", max_length=320)
    phone_number: str = Field(default="", max_length=20)


@router.get("/travelers")
def list_travelers(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(TravelTraveler).filter(TravelTraveler.user_id == user.id).order_by(TravelTraveler.created_at)
    return [service.traveler_dict(t) for t in rows]


@router.get("/travelers/{traveler_id}")
def get_traveler(traveler_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return service.traveler_dict(_own(db, TravelTraveler, user, traveler_id, "Traveller"), reveal=True)


@router.post("/travelers", status_code=201)
def add_traveler(body: TravelerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.traveler_dict(service.save_traveler(db, user.id, body.model_dump()))
    except TravelError as exc:
        raise _err(exc) from exc


@router.put("/travelers/{traveler_id}")
def edit_traveler(traveler_id: str, body: TravelerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _own(db, TravelTraveler, user, traveler_id, "Traveller")
    try:
        return service.traveler_dict(service.save_traveler(db, user.id, body.model_dump(), t))
    except TravelError as exc:
        raise _err(exc) from exc


@router.delete("/travelers/{traveler_id}", status_code=204)
def delete_traveler(traveler_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, TravelTraveler, user, traveler_id, "Traveller"))
    db.commit()


# ------------------------------------------------------------------ search
class SearchIn(BaseModel):
    category: Literal["flight", "hotel", "rail", "cab", "transit", "food", "restaurant", "shopping"]
    query: dict[str, Any] = Field(default_factory=dict)


@router.post("/search")
async def search(body: SearchIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _rate(user)
    q = {k: (v.strip() if isinstance(v, str) else v) for k, v in body.query.items()}
    try:
        if body.category == "flight":
            return await service.search_flights(db, user.id, q)
        if body.category == "hotel":
            return await service.search_hotels(db, user.id, q)
        if body.category in {"cab", "transit"}:
            return await service.search_route(db, user.id, body.category, q)
        return service.search_links(db, user.id, body.category, q)
    except TravelError as exc:
        raise _err(exc) from exc


class RatesIn(BaseModel):
    result_id: str


@router.post("/hotel-rates")
async def hotel_rates(body: RatesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..travel import connectors

    _rate(user)
    try:
        rates = await connectors.stays_rates(body.result_id)
    except connectors.TravelApiError as exc:
        raise _err(exc) from exc
    return {"rates": rates, "ranking": rules.rank([{**r, "base": r["total"]} for r in rates]) if rates else None}


# ------------------------------------------------------------------ bookings
class PrepareIn(BaseModel):
    search_id: str
    offer_id: str = ""  # flight offer
    rate_id: str = ""  # hotel rate
    hotel_name: str = ""
    traveler_ids: list[str]


@router.post("/bookings/prepare", status_code=201)
async def prepare(body: PrepareIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        if body.rate_id:
            b = await service.prepare_stay(db, user.id, body.search_id, body.rate_id, body.traveler_ids, body.hotel_name)
        else:
            b = await service.prepare_flight(db, user.id, body.search_id, body.offer_id, body.traveler_ids)
    except TravelError as exc:
        raise _err(exc) from exc
    return service.booking_dict(b)


class ExecuteIn(BaseModel):
    confirmed: bool = False
    expected_total: float | None = None


@router.post("/bookings/{booking_id}/book")
async def book(booking_id: str, body: ExecuteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, TravelBooking, user, booking_id, "Booking")
    try:
        b = await service.execute(db, b, actor=_actor(user), confirmed=body.confirmed,
                                  expected_total=body.expected_total)
    except TravelError as exc:
        raise _err(exc) from exc
    return service.booking_dict(b)


@router.post("/bookings/{booking_id}/verify")
async def verify(booking_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.booking_dict(await service.verify(db, _own(db, TravelBooking, user, booking_id, "Booking")))
    except TravelError as exc:
        raise _err(exc) from exc


@router.post("/bookings/{booking_id}/cancel-quote")
async def cancel_quote(booking_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return await service.cancel_quote(db, _own(db, TravelBooking, user, booking_id, "Booking"))
    except TravelError as exc:
        raise _err(exc) from exc


class CancelIn(BaseModel):
    confirm_refund: str | None = None


@router.post("/bookings/{booking_id}/cancel")
async def cancel(booking_id: str, body: CancelIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        b = await service.cancel(db, _own(db, TravelBooking, user, booking_id, "Booking"), _actor(user),
                                 body.confirm_refund)
    except TravelError as exc:
        raise _err(exc) from exc
    return service.booking_dict(b)


class RecordIn(BaseModel):
    category: str
    provider: str = Field(default="other", max_length=40)
    title: str = Field(default="", max_length=200)
    reference: str = Field(max_length=120)
    currency: str = Field(default="INR", max_length=3)
    amount: float = Field(default=0, ge=0)
    breakdown: dict[str, float] = Field(default_factory=dict)
    details: dict[str, Any] = Field(default_factory=dict)
    start_at: str | None = None
    end_at: str | None = None
    provider_confirmation: bool = False
    payment_status: Literal["paid", "not_paid", "unknown", "failed"] | None = None


@router.post("/bookings/record", status_code=201)
def record(body: RecordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.booking_dict(service.record_booking(db, user.id, body.model_dump(), _actor(user)))
    except TravelError as exc:
        raise _err(exc) from exc


class ManualUpdateIn(BaseModel):
    berth_status: str | None = None
    provider_confirmation: bool = False
    status: Literal["failed", "cancelled"] | None = None


@router.post("/bookings/{booking_id}/update")
def update_manual(booking_id: str, body: ManualUpdateIn, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    try:
        b = service.update_manual(db, _own(db, TravelBooking, user, booking_id, "Booking"), body.model_dump(), _actor(user))
    except TravelError as exc:
        raise _err(exc) from exc
    return service.booking_dict(b)


class RefundIn(BaseModel):
    status: Literal["pending", "refunded"]
    amount: float = Field(ge=0)


@router.post("/bookings/{booking_id}/refund")
def refund(booking_id: str, body: RefundIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        b = service.record_refund(db, _own(db, TravelBooking, user, booking_id, "Booking"), body.status, body.amount,
                                  _actor(user))
    except TravelError as exc:
        raise _err(exc) from exc
    return service.booking_dict(b)


@router.get("/bookings")
def list_bookings(status: str | None = None, category: str | None = None, q: str | None = Query(default=None, max_length=120),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    query = db.query(TravelBooking).filter(TravelBooking.user_id == user.id)
    if status:
        query = query.filter(TravelBooking.status.in_(status.split(",")))
    if category:
        query = query.filter(TravelBooking.category == category)
    if q:
        like = f"%{q}%"
        query = query.filter(or_(TravelBooking.title.ilike(like), TravelBooking.reference.ilike(like)))
    return [service.booking_dict(b) for b in query.order_by(TravelBooking.created_at.desc()).limit(500)]


@router.get("/bookings/{booking_id}")
def get_booking(booking_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, TravelBooking, user, booking_id, "Booking")
    out = service.booking_dict(b)
    out["travelers"] = [service.traveler_dict(t) for t in db.query(TravelTraveler).filter(
        TravelTraveler.id.in_(out["traveler_ids"] or [""]))]
    out["events"] = [{"event": e.event, "detail": e.detail, "level": e.level, "created_at": e.created_at.isoformat()}
                     for e in db.query(TravelEvent).filter(TravelEvent.booking_id == b.id).order_by(
                         TravelEvent.created_at.desc()).limit(50)]
    return out


@router.delete("/bookings/{booking_id}", status_code=204)
def delete_booking(booking_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    b = _own(db, TravelBooking, user, booking_id, "Booking")
    if b.status not in {"draft", "awaiting_approval", "failed"}:
        raise HTTPException(422, "Booked, pending and cancelled bookings stay in the history.")
    db.delete(b)
    db.commit()


@router.get("/calendar")
def calendar(start: datetime | None = None, end: datetime | None = None, user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    now = datetime.now(UTC)
    start, end = start or now - timedelta(days=7), end or now + timedelta(days=60)
    rows = db.query(TravelBooking).filter(TravelBooking.user_id == user.id, TravelBooking.start_at.between(start, end))
    trips = db.query(TravelItinerary).filter(TravelItinerary.user_id == user.id,
                                             TravelItinerary.start_date <= end.date().isoformat(),
                                             TravelItinerary.end_date >= start.date().isoformat())
    return {"bookings": [service.booking_dict(b) for b in rows], "trips": [service.itinerary_dict(t) for t in trips]}


# ------------------------------------------------------------------ comparisons + expenses
class ComparisonIn(BaseModel):
    title: str = Field(default="", max_length=200)
    category: str = "other"
    options: list[dict[str, Any]] = Field(default_factory=list, max_length=30)


@router.get("/comparisons")
def list_comparisons(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(TravelComparison).filter(TravelComparison.user_id == user.id).order_by(
        TravelComparison.updated_at.desc()).limit(100)
    return [service.comparison_dict(c) for c in rows]


@router.post("/comparisons", status_code=201)
def create_comparison(body: ComparisonIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        return service.comparison_dict(service.save_comparison(db, user.id, body.model_dump()))
    except (TravelError, ValueError) as exc:
        raise _err(exc) from exc


@router.put("/comparisons/{comparison_id}")
def update_comparison(comparison_id: str, body: ComparisonIn, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    c = _own(db, TravelComparison, user, comparison_id, "Comparison")
    try:
        return service.comparison_dict(service.save_comparison(db, user.id, body.model_dump(), c))
    except (TravelError, ValueError) as exc:
        raise _err(exc) from exc


@router.delete("/comparisons/{comparison_id}", status_code=204)
def delete_comparison(comparison_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, TravelComparison, user, comparison_id, "Comparison"))
    db.commit()


class ExpenseIn(BaseModel):
    category: str = "other"
    description: str = Field(max_length=200)
    amount: float
    currency: str = Field(default="INR", max_length=3)
    spent_on: datetime | None = None


@router.get("/expenses")
def list_expenses(days: int = Query(default=90, ge=1, le=730), user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    return service.expenses(db, user.id, days)


@router.post("/expenses", status_code=201)
def add_expense(body: ExpenseIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.category not in rules.CATEGORIES:
        raise HTTPException(422, "Unknown category.")
    e = TravelExpense(user_id=user.id, category=body.category, description=body.description, amount=body.amount,
                      currency=body.currency.upper(), spent_on=body.spent_on or datetime.now(UTC))
    db.add(e)
    db.commit()
    return {"id": e.id}


@router.delete("/expenses/{expense_id}", status_code=204)
def delete_expense(expense_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    e = _own(db, TravelExpense, user, expense_id, "Expense")
    if e.booking_id:
        raise HTTPException(422, "Expenses from bookings follow the booking (cancel or refund it instead).")
    db.delete(e)
    db.commit()


# ------------------------------------------------------------------ destinations + itineraries
class PlaceIn(BaseModel):
    place: str = Field(max_length=120)


@router.post("/destinations/research")
async def research(body: PlaceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _rate(user)
    try:
        return await service.destination(db, user.id, body.place)
    except TravelError as exc:
        raise _err(exc) from exc


class DiscoverIn(BaseModel):
    origin: str = Field(default="", max_length=120)
    region: str = Field(default="", max_length=120)
    days: str = Field(default="", max_length=20)
    budget: str = Field(default="", max_length=60)
    month: str = Field(default="", max_length=30)
    interests: str = Field(default="", max_length=300)
    party: str = Field(default="", max_length=60)


@router.post("/destinations/discover")
async def discover(body: DiscoverIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _rate(user)
    try:
        return await service.discover(db, user.id, body.model_dump())
    except TravelError as exc:
        raise _err(exc) from exc


class ItineraryIn(BaseModel):
    title: str = Field(default="", max_length=200)
    origin: str = Field(default="", max_length=120)
    destination: str = Field(max_length=120)
    start_date: str
    end_date: str
    travelers: int = Field(default=1, ge=1, le=20)
    interests: str = Field(default="", max_length=300)
    currency: str = Field(default="INR", max_length=3)
    costs: dict[str, dict[str, float]] = Field(default_factory=dict)


@router.post("/itineraries", status_code=201)
async def create_itinerary(body: ItineraryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _rate(user)
    try:
        return service.itinerary_dict(await service.plan_itinerary(db, user.id, body.model_dump()))
    except TravelError as exc:
        raise _err(exc) from exc


@router.get("/itineraries")
def list_itineraries(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(TravelItinerary).filter(TravelItinerary.user_id == user.id).order_by(
        TravelItinerary.created_at.desc()).limit(50)
    return [service.itinerary_dict(t) for t in rows]


@router.delete("/itineraries/{itinerary_id}", status_code=204)
def delete_itinerary(itinerary_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, TravelItinerary, user, itinerary_id, "Itinerary"))
    db.commit()
