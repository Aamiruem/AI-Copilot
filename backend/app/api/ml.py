"""ML Studio API: datasets, background training, versioned models, predictions with explanations, monitoring."""
import asyncio
import logging
import re
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..db import SessionLocal, get_db
from ..ml import studio
from ..models import MlModel, MlPrediction, User, iso, loads
from ..security.auth import current_user
from ..services.audit import record
from ..services.events import bus

router = APIRouter(prefix="/api/ml", tags=["ml"])
log = logging.getLogger("copilot.ml")
_TRAINING: set[asyncio.Task] = set()
MAX_UPLOAD = 5 * 1024 * 1024


def _model(db: Session, user: User, model_id: str) -> MlModel:
    m = db.get(MlModel, model_id)
    if m is None or m.user_id != user.id:
        raise HTTPException(404, "Model not found")
    return m


def model_dict(m: MlModel, full: bool = False) -> dict:
    d = {"id": m.id, "name": m.name, "version": m.version, "dataset": m.dataset, "task": m.task,
         "algorithm": m.algorithm, "algorithm_label": studio.ALGORITHMS.get(m.task, {}).get(m.algorithm, m.algorithm),
         "target": m.target, "status": m.status, "error": m.error, "rows": m.rows, "metrics": loads(m.metrics, {}),
         "created_at": iso(m.created_at)}
    if full:
        d.update(features=loads(m.features, []), eda=loads(m.eda, {}), params=loads(m.params, {}))
    return d


def _require_ml() -> None:
    ok, why = studio.available()
    if not ok:
        raise HTTPException(503, why)


@router.get("/status")
def status(user: User = Depends(current_user)):
    ok, why = studio.available()
    return {"available": ok, "detail": why,
            "datasets": [{"id": f"builtin:{k}", **v} for k, v in studio.DATASETS.items()],
            "algorithms": studio.ALGORITHMS}


# ------------------------------------------------------------------ datasets
@router.get("/datasets")
def list_datasets(user: User = Depends(current_user)):
    folder = studio.ml_dir(user.id) / "datasets"
    files = sorted(folder.glob("*.csv")) if folder.exists() else []
    return [{"id": f"upload:{p.name}", "name": p.name, "size": p.stat().st_size} for p in files]


@router.post("/datasets", status_code=201)
async def upload_dataset(file: UploadFile = File(...), user: User = Depends(current_user)):
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(file.filename or "data.csv").name)[:80]
    if not name.lower().endswith(".csv"):
        raise HTTPException(415, "Upload a .csv file.")
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "The file is larger than 5 MB.")
    try:
        table = studio.parse_csv(data)
    except studio.MlError as exc:
        raise HTTPException(422, str(exc)) from exc
    folder = studio.ml_dir(user.id) / "datasets"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)
    summary = studio.eda(table, "")
    return {"id": f"upload:{name}", "name": name, "rows": summary["rows"], "columns": summary["columns"]}


@router.get("/datasets/preview")
def preview_dataset(dataset: str, user: User = Depends(current_user)):
    """Exploratory data analysis of a dataset before training (column types, missing values, distributions)."""
    _require_ml() if dataset.startswith("builtin:") else None
    try:
        table = studio.load_dataset(user.id, dataset)
    except studio.MlError as exc:
        raise HTTPException(422, str(exc)) from exc
    target = studio.DATASETS.get(dataset.split(":", 1)[1], {}).get("target", "")
    return {**studio.eda(table, target), "sample": [dict(zip(table.columns, r, strict=False)) for r in table.rows[:5]],
            "suggested_target": target or table.columns[-1]}


# ------------------------------------------------------------------ training
class TrainIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    dataset: str = Field(min_length=8, max_length=200)
    target: str = Field(default="", max_length=120)
    algorithm: str = Field(default="auto", max_length=40)
    test_size: float = Field(default=0.2, ge=0.1, le=0.4)


async def _train_job(model_id: str, user_id: str, dataset: str, target: str, algorithm: str, test_size: float):
    try:
        result = await asyncio.to_thread(studio.train, user_id, model_id, dataset, target, algorithm, test_size)
        error = ""
    except studio.MlError as exc:
        result, error = None, str(exc)
    except Exception as exc:  # noqa: BLE001 - report the failure on the model instead of crashing
        log.exception("Training %s failed", model_id)
        result, error = None, f"Training failed: {type(exc).__name__}: {str(exc)[:300]}"
    with SessionLocal() as db:
        m = db.get(MlModel, model_id)
        if m is None:
            return
        if result:
            m.status, m.task, m.algorithm = "ready", result["task"], result["algorithm"]
            m.features, m.metrics = studio.as_json(result["features"]), studio.as_json(result["metrics"])
            m.eda, m.params, m.rows, m.artifact = (studio.as_json(result["eda"]), studio.as_json(result["params"]),
                                                   result["rows"], result["artifact"])
        else:
            m.status, m.error = "failed", error
        db.commit()
        record(db, "ml.trained", f"model={m.id}; status={m.status}", actor="ml", user_id=user_id)
        bus.publish(user_id, {"type": "ml_model", "data": model_dict(m)})


def _start_training(db: Session, user: User, req: TrainIn, target: str) -> MlModel:
    version = (db.query(func.max(MlModel.version)).filter(MlModel.user_id == user.id, MlModel.name == req.name)
               .scalar() or 0) + 1
    task_hint = studio.DATASETS.get(req.dataset.split(":", 1)[-1], {}).get("task", "")
    m = MlModel(user_id=user.id, name=req.name.strip(), version=version, dataset=req.dataset, target=target,
                task=task_hint or "pending", algorithm=req.algorithm, status="training")
    db.add(m)
    db.commit()
    task = asyncio.get_running_loop().create_task(
        _train_job(m.id, user.id, req.dataset, target, req.algorithm, req.test_size))
    _TRAINING.add(task)
    task.add_done_callback(_TRAINING.discard)
    record(db, "ml.training_started", f"model={m.id}; dataset={req.dataset}; algorithm={req.algorithm}",
           actor=user.email, user_id=user.id)
    return m


@router.post("/models", status_code=202)
async def train_model(req: TrainIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_ml()
    target = req.target or studio.DATASETS.get(req.dataset.split(":", 1)[-1], {}).get("target", "")
    if not target:
        raise HTTPException(422, "Choose the target column (what the model should predict).")
    running = db.query(MlModel).filter(MlModel.user_id == user.id, MlModel.status == "training").count()
    if running >= 2:
        raise HTTPException(429, "Two models are already training. Wait for one to finish.")
    return model_dict(_start_training(db, user, req, target))


@router.post("/models/{model_id}/retrain", status_code=202)
async def retrain(model_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Train a new version with the same configuration (e.g. after the uploaded data changed)."""
    _require_ml()
    m = _model(db, user, model_id)
    params = loads(m.params, {})
    req = TrainIn(name=m.name, dataset=m.dataset, target=m.target, algorithm=m.algorithm,
                  test_size=params.get("test_size", 0.2))
    return model_dict(_start_training(db, user, req, m.target))


@router.get("/models")
def list_models(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(MlModel).filter(MlModel.user_id == user.id).order_by(MlModel.created_at.desc()).limit(200).all()
    return [model_dict(m) for m in rows]


@router.get("/models/{model_id}")
def get_model(model_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = _model(db, user, model_id)
    preds = db.query(MlPrediction).filter(MlPrediction.model_id == m.id)
    total = preds.count()
    recent = preds.order_by(MlPrediction.created_at.desc()).limit(200).all()
    flagged = sum(1 for p in recent if loads(p.output, {}).get("warnings"))
    return {**model_dict(m, full=True),
            "monitoring": {"predictions": total, "last_used": iso(recent[0].created_at) if recent else None,
                           "recent_with_warnings": flagged, "recent_checked": len(recent),
                           "warning_rate": round(flagged / len(recent), 3) if recent else None},
            "versions": [model_dict(v) for v in db.query(MlModel).filter(
                MlModel.user_id == user.id, MlModel.name == m.name).order_by(MlModel.version.desc())]}


@router.delete("/models/{model_id}")
def delete_model(model_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = _model(db, user, model_id)
    if m.status == "training":
        raise HTTPException(409, "Wait for training to finish before deleting.")
    if m.artifact:
        Path(m.artifact).unlink(missing_ok=True)
    db.delete(m)
    db.commit()
    record(db, "ml.model_deleted", f"model={model_id}", actor=user.email, user_id=user.id)
    return {"deleted": model_id}


# ------------------------------------------------------------------ prediction
class PredictIn(BaseModel):
    inputs: dict = Field(default_factory=dict)


@router.post("/models/{model_id}/predict")
async def predict(model_id: str, req: PredictIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _require_ml()
    m = _model(db, user, model_id)
    if m.status != "ready":
        raise HTTPException(409, f"This model is {m.status}.")
    unknown = set(req.inputs) - {f["name"] for f in loads(m.features, [])}
    if unknown:
        raise HTTPException(422, f"Unknown input(s): {', '.join(sorted(unknown))[:200]}")
    try:
        out = await asyncio.to_thread(studio.predict, m.artifact, req.inputs)
    except studio.MlError as exc:
        raise HTTPException(422, str(exc)) from exc
    p = MlPrediction(user_id=user.id, model_id=m.id, inputs=studio.as_json(out["inputs"]), output=studio.as_json(out))
    db.add(p)
    db.commit()
    return {"id": p.id, **out, "model": {"id": m.id, "name": m.name, "version": m.version}}


@router.get("/models/{model_id}/predictions")
def prediction_history(model_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    m = _model(db, user, model_id)
    rows = (db.query(MlPrediction).filter(MlPrediction.model_id == m.id).order_by(MlPrediction.created_at.desc())
            .limit(100).all())
    return [{"id": p.id, "inputs": loads(p.inputs, {}), "output": loads(p.output, {}), "created_at": iso(p.created_at)}
            for p in rows]
