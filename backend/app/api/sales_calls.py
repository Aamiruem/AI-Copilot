"""AI call agent for every call type: catalog (projects / services with live price + availability), leads captured
and qualified on calls, bookings (site visits, appointments, test drives ...), funnel, CRM webhook test."""

import csv
import io
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import CallAppointment, CallCatalogItem, CallLead, User, dumps
from ..security.auth import current_user
from ..services.audit import record
from ..support import leads, service

router = APIRouter(prefix="/api/support", tags=["support-sales"])
AVAIL = Literal["available", "limited", "sold_out"]


def _own(db: Session, model, user: User, obj_id: str):
    obj = db.get(model, obj_id)
    if obj is None or obj.user_id != user.id:
        raise HTTPException(404, "Not found.")
    return obj


# ------------------------------------------------------------------ catalog
class ItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    category: str = Field(default="", max_length=60)
    location: str = Field(default="", max_length=160)
    price_min: float | None = Field(default=None, ge=0)
    price_max: float | None = Field(default=None, ge=0)
    currency: str = Field(default="INR", pattern=r"^[A-Z]{3}$")
    price_note: str = Field(default="", max_length=160)
    availability: AVAIL = "available"
    units_left: int | None = Field(default=None, ge=0)
    details: str = Field(default="", max_length=3000)
    link: str = Field(default="", max_length=500)
    active: bool = True


def _apply(item: CallCatalogItem, req: ItemIn) -> CallCatalogItem:
    if req.price_min is not None and req.price_max is not None and req.price_max < req.price_min:
        raise HTTPException(422, "The maximum price must not be below the minimum price.")
    if req.link and not req.link.startswith(("https://", "http://")):
        raise HTTPException(422, "The link must start with https:// or http://.")
    for k, v in req.model_dump().items():
        setattr(item, k, v.strip() if isinstance(v, str) else v)
    item.updated_at = datetime.now(UTC)
    return item


@router.get("/catalog")
def list_catalog(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(CallCatalogItem).filter(CallCatalogItem.user_id == user.id).order_by(CallCatalogItem.name).all()
    return [leads.item_dict(i) for i in rows]


@router.post("/catalog", status_code=201)
def add_item(req: ItemIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if db.query(CallCatalogItem).filter(CallCatalogItem.user_id == user.id).count() >= 500:
        raise HTTPException(422, "The catalog is limited to 500 entries.")
    item = _apply(CallCatalogItem(user_id=user.id), req)
    db.add(item)
    db.commit()
    record(db, "support.catalog_added", item.name, user.email, user.id)
    return leads.item_dict(item)


@router.put("/catalog/{item_id}")
def update_item(item_id: str, req: ItemIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = _apply(_own(db, CallCatalogItem, user, item_id), req)
    db.commit()
    return leads.item_dict(item)


@router.delete("/catalog/{item_id}", status_code=204)
def delete_item(item_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, CallCatalogItem, user, item_id))
    db.commit()


def _num(v: str) -> float | None:
    v = (v or "").strip().lower().replace(",", "").replace("₹", "")
    if not v:
        return None
    mult = 1.0
    for suffix, m in (("crore", 1e7), ("cr", 1e7), ("lakh", 1e5), ("lac", 1e5), ("l", 1e5), ("k", 1e3)):
        if v.endswith(suffix):
            v, mult = v[: -len(suffix)].strip(), m
            break
    try:
        return float(v) * mult
    except ValueError:
        return None


@router.post("/catalog/import")
async def import_catalog(file: UploadFile, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """CSV with a header row: name, category, location, price_min, price_max, currency, price_note, availability,
    units_left, details, link. Prices accept 85 lakh / 1.2 crore / 950000. Rows with an existing name are updated."""
    raw = (await file.read(1_000_001))
    if len(raw) > 1_000_000:
        raise HTTPException(413, "The CSV must be under 1 MB.")
    try:
        rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    except (UnicodeDecodeError, csv.Error) as exc:
        raise HTTPException(422, f"Could not read the CSV: {exc}") from exc
    existing = {i.name.lower(): i for i in db.query(CallCatalogItem).filter(CallCatalogItem.user_id == user.id)}
    added = updated = 0
    errors = []
    for n, row in enumerate(rows[:500], start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        try:
            req = ItemIn(name=row.get("name", ""), category=row.get("category", ""), location=row.get("location", ""),
                         price_min=_num(row.get("price_min", "")), price_max=_num(row.get("price_max", "")),
                         currency=(row.get("currency") or "INR").upper(), price_note=row.get("price_note", ""),
                         availability=(row.get("availability") or "available").lower().replace(" ", "_"),
                         units_left=int(row["units_left"]) if row.get("units_left", "").isdigit() else None,
                         details=row.get("details", ""), link=row.get("link", ""))
            item = existing.get(req.name.lower())
            if item is None:
                item = CallCatalogItem(user_id=user.id)
                db.add(item)
                existing[req.name.lower()] = item
                added += 1
            else:
                updated += 1
            _apply(item, req)
        except (ValueError, HTTPException) as exc:
            errors.append(f"Row {n}: {getattr(exc, 'detail', None) or str(exc).splitlines()[0]}")
    db.commit()
    record(db, "support.catalog_imported", f"added={added} updated={updated}", user.email, user.id)
    return {"added": added, "updated": updated, "errors": errors[:20]}


# ------------------------------------------------------------------ leads
class LeadPatch(BaseModel):
    status: Literal["new", "qualified", "visit_booked", "follow_up", "won", "lost", "not_interested"] | None = None
    notes: str | None = Field(default=None, max_length=4000)
    name: str | None = Field(default=None, max_length=160)
    email: str | None = Field(default=None, max_length=320)


@router.get("/leads")
def list_leads(status: str | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = db.query(CallLead).filter(CallLead.user_id == user.id)
    if status:
        q = q.filter(CallLead.status == status)
    rows = q.order_by(CallLead.score.desc(), CallLead.updated_at.desc()).limit(500).all()
    appts: dict[str, list] = {}
    for a in db.query(CallAppointment).filter(CallAppointment.user_id == user.id):
        appts.setdefault(a.lead_id, []).append(a)
    return {"leads": [leads.lead_dict(x, appts.get(x.id)) for x in rows], "funnel": leads.funnel(db, user.id)}


@router.patch("/leads/{lead_id}")
async def patch_lead(lead_id: str, req: LeadPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lead = _own(db, CallLead, user, lead_id)
    for k, v in req.model_dump(exclude_none=True).items():
        setattr(lead, k, v.strip() if isinstance(v, str) else v)
    lead.updated_at = datetime.now(UTC)
    db.commit()
    await leads.push_crm(db, service.get_settings(db, user.id), "lead.updated", lead)
    return leads.lead_dict(lead, db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id).all())


@router.delete("/leads/{lead_id}", status_code=204)
def delete_lead(lead_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    lead = _own(db, CallLead, user, lead_id)
    db.query(CallAppointment).filter(CallAppointment.lead_id == lead.id).delete()
    db.delete(lead)
    db.commit()
    record(db, "support.lead_deleted", lead_id, user.email, user.id)


# ------------------------------------------------------------------ appointments
class AppointmentPatch(BaseModel):
    status: Literal["booked", "confirmed", "cancelled", "done", "no_show"] | None = None
    starts_at: datetime | None = None
    notes: str | None = Field(default=None, max_length=2000)


@router.get("/appointments")
def list_appointments(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (db.query(CallAppointment).filter(CallAppointment.user_id == user.id)
            .order_by(CallAppointment.starts_at).limit(500).all())
    names = {x.id: x.name for x in db.query(CallLead).filter(CallLead.user_id == user.id)}
    return [{**leads.appointment_dict(a), "lead_name": names.get(a.lead_id, "")} for a in rows]


@router.patch("/appointments/{appt_id}")
def patch_appointment(appt_id: str, req: AppointmentPatch, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    a = _own(db, CallAppointment, user, appt_id)
    for k, v in req.model_dump(exclude_none=True).items():
        setattr(a, k, v)
    if req.status == "done" and a.lead_id and (lead := db.get(CallLead, a.lead_id)):
        lead.notes = (lead.notes + f"\n{a.kind.capitalize()} done {datetime.now(UTC):%d %b}.").strip()
    db.commit()
    return leads.appointment_dict(a)


# ------------------------------------------------------------------ CRM
@router.post("/crm/test")
async def crm_test(user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = service.get_settings(db, user.id)
    if not s.crm_webhook_url:
        raise HTTPException(422, "Set a CRM webhook URL first.")
    sample = CallLead(id="test", user_id=user.id, name="Test lead", phone="+910000000000", industry=s.industry,
                      requirements=dumps({"budget": "80 lakh", "location": "Whitefield"}), interests="[]", score=55,
                      temperature="warm", status="qualified", notes="", details_sent="", crm_error="")
    ok = await leads.push_crm(db, s, "test", sample)
    db.rollback()  # the sample lead is never stored
    if not ok:
        raise HTTPException(502, sample.crm_error or "The CRM did not accept the test event.")
    return {"ok": True}
