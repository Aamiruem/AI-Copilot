"""Career & learning: your job-application pipeline, follow-ups, a skill-gap view and a weekly study plan."""
import re
from datetime import date

from sqlalchemy.orm import Session

from ..models import LifeJob, LifeLearning, LifeStudy
from .core import JOB_STATUSES, as_dict, shift_day, today

ACTIVE = ("applied", "interview", "offer")


def _skills(text: str) -> list[str]:
    return [s.strip().lower() for s in re.split(r"[,;/\n]", text or "") if 1 < len(s.strip()) <= 40]


def summary(db: Session, user_id: str) -> dict:
    day = today(db, user_id)
    jobs = db.query(LifeJob).filter_by(user_id=user_id).order_by(LifeJob.updated_at.desc()).all()
    pipeline = {s: 0 for s in JOB_STATUSES}
    for j in jobs:
        pipeline[j.status] = pipeline.get(j.status, 0) + 1
    follow = []
    for j in jobs:
        if j.status not in ACTIVE:
            continue
        if j.next_date and j.next_date <= shift_day(day, 2):
            follow.append({"id": j.id, "title": f"{j.next_step or 'Next step'}: {j.role} at {j.company}",
                           "date": j.next_date, "overdue": j.next_date < day})
        elif j.status == "applied" and j.applied_on and not j.next_date:
            waited = (date.fromisoformat(day) - date.fromisoformat(j.applied_on)).days
            if waited >= 10:
                follow.append({"id": j.id, "title": f"No reply from {j.company} for {waited} days: consider a "
                                                    f"polite follow-up", "date": "", "overdue": False})
    learning = db.query(LifeLearning).filter_by(user_id=user_id).order_by(LifeLearning.created_at).all()
    tracked = {x.topic.strip().lower() for x in learning}
    demand: dict[str, int] = {}
    for j in jobs:
        if j.status in ("wishlist", *ACTIVE):
            for s in _skills(j.skills):
                demand[s] = demand.get(s, 0) + 1
    gaps = [{"topic": x.topic, "level": x.level, "target": x.target_level, "gap": x.target_level - x.level,
             "wanted_by": demand.get(x.topic.strip().lower(), 0)}
            for x in learning if x.status == "active" and x.target_level > x.level]
    gaps.sort(key=lambda g: (-g["wanted_by"], -g["gap"]))
    missing = sorted(((s, n) for s, n in demand.items() if s not in tracked), key=lambda x: -x[1])[:8]
    week_from = shift_day(day, -6)
    mins: dict[str, int] = {}
    for s in db.query(LifeStudy).filter(LifeStudy.user_id == user_id, LifeStudy.day >= week_from).all():
        key = s.learning_id or s.topic.lower()
        mins[key] = mins.get(key, 0) + s.minutes
    plan = []
    for x in learning:
        if x.status != "active":
            continue
        target = int(x.weekly_hours * 60)
        plan.append({"id": x.id, "topic": x.topic, "week_target_min": target, "week_done_min": mins.get(x.id, 0),
                     "today_min": max(15, round(target / 7 / 15) * 15) if target else 0,
                     "pct": min(100, round(100 * mins.get(x.id, 0) / target)) if target else 0})
    return {
        "pipeline": pipeline, "jobs": [as_dict(j) for j in jobs], "follow_ups": follow,
        "gaps": gaps, "missing_skills": [{"skill": s, "jobs": n} for s, n in missing],
        "learning": [as_dict(x) for x in learning], "study_plan": plan,
        "study_week_min": sum(mins.values()),
        "note": "A tracker: JARVIS doesn't apply, message recruiters or submit anything for you.",
    }
