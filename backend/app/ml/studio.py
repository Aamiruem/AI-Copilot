"""ML Studio: train, evaluate, version, explain and monitor real scikit-learn models.

Honesty rules built into the code:
- Metrics are measured on a held-out test split the model never saw, plus 5-fold cross-validation on the training
  split, and are shown next to a naive baseline (majority class / predicting the mean) so a useless model is
  obvious.
- Built-in datasets are real, published datasets shipped with scikit-learn (citations below). Users can also
  upload their own CSV.
- Predictions come with a per-input explanation ("what changes if this input were typical?") and a warning when an
  input is outside the range seen in training.
scikit-learn is imported lazily, so the rest of the platform runs even where it is not installed.
"""
from __future__ import annotations

import csv
import io
import json
import math
import re
import statistics
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..config import settings

_THOUSANDS = re.compile(r"-?\d{1,3}(,\d{3})+(\.\d+)?")
MAX_ROWS = 50_000
MAX_COLUMNS = 60
DATASETS = {
    "breast_cancer": {
        "title": "Breast cancer diagnosis (Wisconsin)", "task": "classification", "target": "diagnosis",
        "citation": "W. Wolberg, O. Mangasarian, N. Street, W. Street. Breast Cancer Wisconsin (Diagnostic). "
                    "UCI Machine Learning Repository, 1995. CC BY 4.0.",
        "note": "Educational example only. A model like this must never be used to diagnose anyone."},
    "diabetes": {
        "title": "Diabetes progression after one year", "task": "regression", "target": "progression",
        "citation": "B. Efron, T. Hastie, I. Johnstone, R. Tibshirani. Least Angle Regression. Annals of Statistics, "
                    "2004. Inputs are mean-centred and scaled by the authors.",
        "note": "Educational example only, not for medical decisions."},
    "wine": {
        "title": "Wine cultivar from chemical analysis", "task": "classification", "target": "cultivar",
        "citation": "M. Forina et al. Wine. UCI Machine Learning Repository, 1991. CC BY 4.0.", "note": ""},
    "iris": {
        "title": "Iris species from flower measurements", "task": "classification", "target": "species",
        "citation": "R. A. Fisher. The use of multiple measurements in taxonomic problems. Annals of Eugenics, 1936.",
        "note": ""},
}
ALGORITHMS = {
    "classification": {"logistic_regression": "Logistic regression", "random_forest": "Random forest",
                       "gradient_boosting": "Gradient boosting"},
    "regression": {"linear_regression": "Linear regression", "ridge": "Ridge regression",
                   "random_forest": "Random forest", "gradient_boosting": "Gradient boosting"},
}


class MlError(ValueError):
    pass


def available() -> tuple[bool, str]:
    try:
        import sklearn  # noqa: F401
    except Exception as exc:  # noqa: BLE001 - ImportError, or an OS policy blocking a compiled library
        return False, f"scikit-learn is not usable on this server ({type(exc).__name__}: {str(exc)[:160]})."
    return True, ""


def ml_dir(user_id: str | None) -> Path:
    path = settings.workspace_path / "users" / (user_id or "anonymous") / ".ml"
    path.mkdir(parents=True, exist_ok=True)
    return path


@dataclass
class Table:
    columns: list[str]
    rows: list[list[Any]]  # numbers as float, text as str, missing as None


# ------------------------------------------------------------------ data loading
def _to_value(raw: str) -> Any:
    raw = (raw or "").strip()
    if raw == "" or raw.lower() in {"na", "n/a", "nan", "null", "none", "?"}:
        return None
    candidate = raw.replace(",", "") if _THOUSANDS.fullmatch(raw) else raw  # "1,234.5" -> 1234.5
    try:
        value = float(candidate)
    except ValueError:
        return raw[:100]
    return value if math.isfinite(value) else None


def parse_csv(data: bytes) -> Table:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("latin-1")
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(io.StringIO(text), dialect)
    header = next(reader, None)
    if not header:
        raise MlError("The file is empty.")
    columns = [(h or f"column_{i + 1}").strip()[:80] for i, h in enumerate(header)]
    if len(set(columns)) != len(columns):
        raise MlError("Column names must be unique.")
    if len(columns) > MAX_COLUMNS:
        raise MlError(f"At most {MAX_COLUMNS} columns are supported.")
    rows = []
    for line in reader:
        if not any(c.strip() for c in line):
            continue
        rows.append([_to_value(line[i]) if i < len(line) else None for i in range(len(columns))])
        if len(rows) > MAX_ROWS:
            raise MlError(f"At most {MAX_ROWS:,} rows are supported.")
    if len(rows) < 20:
        raise MlError("At least 20 data rows are needed to train and test a model honestly.")
    return Table(columns, rows)


def builtin_table(name: str) -> Table:
    from sklearn import datasets

    loader = {"breast_cancer": datasets.load_breast_cancer, "diabetes": datasets.load_diabetes,
              "wine": datasets.load_wine, "iris": datasets.load_iris}[name]
    bunch = loader()
    names = getattr(bunch, "target_names", None)  # a numpy array (never use it in a boolean context)
    target_names = [str(n) for n in names] if names is not None else []
    columns = [str(c) for c in bunch.feature_names] + [DATASETS[name]["target"]]
    rows = []
    for x, y in zip(bunch.data.tolist(), bunch.target.tolist(), strict=True):
        label = str(target_names[int(y)]) if target_names and DATASETS[name]["task"] == "classification" else float(y)
        rows.append([float(v) for v in x] + [label])
    return Table(columns, rows)


def load_dataset(user_id: str | None, dataset: str) -> Table:
    if dataset.startswith("builtin:"):
        name = dataset.split(":", 1)[1]
        if name not in DATASETS:
            raise MlError("Unknown built-in dataset.")
        return builtin_table(name)
    if dataset.startswith("upload:"):
        path = ml_dir(user_id) / "datasets" / Path(dataset.split(":", 1)[1]).name
        if not path.is_file():
            raise MlError("Uploaded dataset not found.")
        return parse_csv(path.read_bytes())
    raise MlError("Dataset must be builtin:<name> or upload:<file>.")


# ------------------------------------------------------------------ analysis
def column_kind(values: list[Any]) -> str:
    present = [v for v in values if v is not None]
    if not present:
        return "empty"
    numeric = sum(isinstance(v, float) for v in present)
    return "numeric" if numeric / len(present) >= 0.95 else "categorical"


def eda(table: Table, target: str) -> dict:
    """Exploratory summary: per-column type, missing values and distribution."""
    out = {"rows": len(table.rows), "columns": []}
    for i, name in enumerate(table.columns):
        values = [r[i] for r in table.rows]
        present = [v for v in values if v is not None]
        kind = column_kind(values)
        col: dict[str, Any] = {"name": name, "kind": kind, "missing": len(values) - len(present),
                               "is_target": name == target}
        if kind == "numeric":
            nums = [float(v) for v in present if isinstance(v, float)]
            col.update(min=round(min(nums), 4), max=round(max(nums), 4), mean=round(statistics.fmean(nums), 4),
                       std=round(statistics.pstdev(nums), 4) if len(nums) > 1 else 0.0,
                       median=round(statistics.median(nums), 4))
        elif kind == "categorical":
            counts: dict[str, int] = {}
            for v in present:
                counts[str(v)] = counts.get(str(v), 0) + 1
            col.update(unique=len(counts), top=sorted(counts.items(), key=lambda kv: -kv[1])[:8])
        out["columns"].append(col)
    return out


def detect_task(values: list[Any]) -> str:
    present = [v for v in values if v is not None]
    if any(not isinstance(v, float) for v in present):
        return "classification"
    unique = set(present)
    return "classification" if len(unique) <= 10 and all(float(v).is_integer() for v in unique) else "regression"


# ------------------------------------------------------------------ training
def train(user_id: str | None, model_id: str, dataset: str, target: str, algorithm: str, test_size: float) -> dict:
    """Train + evaluate. Returns {task, features, params, metrics, eda, rows, artifact}. Raises MlError."""
    import joblib
    import numpy as np
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyClassifier, DummyRegressor
    from sklearn.ensemble import (GradientBoostingClassifier, GradientBoostingRegressor, RandomForestClassifier,
                                  RandomForestRegressor)
    from sklearn.impute import SimpleImputer
    from sklearn.inspection import permutation_importance
    from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
    from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score, mean_absolute_error,
                                 mean_squared_error, precision_score, r2_score, recall_score, roc_auc_score)
    from sklearn.model_selection import cross_val_score, train_test_split
    from sklearn.pipeline import Pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler

    table = load_dataset(user_id, dataset)
    if target not in table.columns:
        raise MlError(f"Target column '{target}' is not in the dataset.")
    t_idx = table.columns.index(target)
    rows = [r for r in table.rows if r[t_idx] is not None]  # rows without a label cannot be used
    if len(rows) < 20:
        raise MlError("Fewer than 20 rows have a value in the target column.")
    y_raw = [r[t_idx] for r in rows]
    task = detect_task(y_raw)
    if algorithm == "auto":
        algorithm = "random_forest"
    if algorithm not in ALGORITHMS[task]:
        raise MlError(f"'{algorithm}' does not fit a {task} problem. Choose: {', '.join(ALGORITHMS[task])}.")

    features = []
    for i, name in enumerate(table.columns):
        if i == t_idx:
            continue
        kind = column_kind([r[i] for r in rows])
        if kind == "empty":
            continue
        if kind == "categorical" and len({r[i] for r in rows if r[i] is not None}) > 50:
            continue  # free text / ids: not useful as categories
        features.append({"name": name, "kind": kind, "index": i})
    if not features:
        raise MlError("No usable input columns were found.")

    def matrix(source_rows):
        X = np.empty((len(source_rows), len(features)), dtype=object)
        for j, f in enumerate(features):
            for k, r in enumerate(source_rows):
                v = r[f["index"]]
                X[k, j] = (np.nan if v is None or not isinstance(v, float) else v) if f["kind"] == "numeric" \
                    else ("<missing>" if v is None else str(v))
        return X

    X = matrix(rows)
    y = np.array([str(v) for v in y_raw]) if task == "classification" else np.array([float(v) for v in y_raw])
    if task == "classification":
        classes, counts = np.unique(y, return_counts=True)
        if len(classes) < 2:
            raise MlError("The target has only one class; there is nothing to predict.")
        stratify = y if counts.min() >= 2 else None
    else:
        stratify = None
    pre = ColumnTransformer([
        ("num", Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler())]),
         [j for j, f in enumerate(features) if f["kind"] == "numeric"]),
        ("cat", Pipeline([("impute", SimpleImputer(strategy="most_frequent")),
                          ("onehot", OneHotEncoder(handle_unknown="ignore"))]),
         [j for j, f in enumerate(features) if f["kind"] == "categorical"]),
    ])
    estimator = {
        ("classification", "logistic_regression"): lambda: LogisticRegression(max_iter=2000),
        ("classification", "random_forest"): lambda: RandomForestClassifier(n_estimators=200, random_state=42),
        ("classification", "gradient_boosting"): lambda: GradientBoostingClassifier(random_state=42),
        ("regression", "linear_regression"): LinearRegression,
        ("regression", "ridge"): Ridge,
        ("regression", "random_forest"): lambda: RandomForestRegressor(n_estimators=200, random_state=42),
        ("regression", "gradient_boosting"): lambda: GradientBoostingRegressor(random_state=42),
    }[(task, algorithm)]()
    pipe = Pipeline([("pre", pre), ("model", estimator)])
    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=test_size, random_state=42,
                                                        stratify=stratify)
    folds = 5 if len(y_train) >= 50 else 3
    cv = cross_val_score(pipe, X_train, y_train, cv=folds,
                         scoring="accuracy" if task == "classification" else "r2")
    pipe.fit(X_train, y_train)
    pred = pipe.predict(X_test)

    if task == "classification":
        labels = sorted(set(y.tolist()))
        baseline = DummyClassifier(strategy="most_frequent").fit(X_train, y_train).score(X_test, y_test)
        metrics: dict[str, Any] = {
            "accuracy": round(float(accuracy_score(y_test, pred)), 4),
            "precision_macro": round(float(precision_score(y_test, pred, average="macro", zero_division=0)), 4),
            "recall_macro": round(float(recall_score(y_test, pred, average="macro", zero_division=0)), 4),
            "f1_macro": round(float(f1_score(y_test, pred, average="macro", zero_division=0)), 4),
            "baseline_accuracy": round(float(baseline), 4),
            "labels": labels, "confusion_matrix": confusion_matrix(y_test, pred, labels=labels).tolist(),
        }
        try:
            proba = pipe.predict_proba(X_test)
            metrics["roc_auc"] = round(float(roc_auc_score(y_test, proba[:, 1]) if len(labels) == 2
                                             else roc_auc_score(y_test, proba, multi_class="ovr")), 4)
        except ValueError:
            pass
        scoring = "accuracy"
    else:
        baseline_pred = DummyRegressor(strategy="mean").fit(X_train, y_train).predict(X_test)
        metrics = {"mae": round(float(mean_absolute_error(y_test, pred)), 4),
                   "rmse": round(float(math.sqrt(mean_squared_error(y_test, pred))), 4),
                   "r2": round(float(r2_score(y_test, pred)), 4),
                   "baseline_mae": round(float(mean_absolute_error(y_test, baseline_pred)), 4)}
        scoring = "r2"
    metrics.update(cv_mean=round(float(cv.mean()), 4), cv_std=round(float(cv.std()), 4), cv_folds=folds,
                   cv_metric=scoring, train_rows=len(y_train), test_rows=len(y_test))
    imp = permutation_importance(pipe, X_test, y_test, n_repeats=5, random_state=42, scoring=scoring)
    metrics["feature_importance"] = sorted(
        ({"feature": features[j]["name"], "importance": round(float(imp.importances_mean[j]), 4)}
         for j in range(len(features))), key=lambda d: -d["importance"])[:15]

    # what the model saw in training: used for input validation, explanations and drift warnings
    feature_meta = []
    for j, f in enumerate(features):
        col = X_train[:, j]
        if f["kind"] == "numeric":
            vals = np.array([v for v in col if not (isinstance(v, float) and math.isnan(v))], dtype=float)
            feature_meta.append({"name": f["name"], "kind": "numeric", "min": float(vals.min()),
                                 "max": float(vals.max()), "median": float(np.median(vals))})
        else:
            uniq, cnt = np.unique(col.astype(str), return_counts=True)
            feature_meta.append({"name": f["name"], "kind": "categorical", "values": uniq.tolist()[:50],
                                 "mode": str(uniq[cnt.argmax()])})
    artifact = ml_dir(user_id) / f"{model_id}.joblib"
    joblib.dump({"pipeline": pipe, "features": feature_meta, "task": task}, artifact)
    return {"task": task, "algorithm": algorithm, "features": feature_meta, "metrics": metrics,
            "eda": eda(Table(table.columns, rows), target), "rows": len(rows), "artifact": str(artifact),
            "params": {"test_size": test_size, "random_state": 42}}


# ------------------------------------------------------------------ prediction
def predict(artifact: str, inputs: dict[str, Any]) -> dict:
    import joblib
    import numpy as np

    bundle = joblib.load(artifact)
    pipe, features, task = bundle["pipeline"], bundle["features"], bundle["task"]
    row, warnings, used = [], [], {}
    for f in features:
        raw = inputs.get(f["name"])
        if f["kind"] == "numeric":
            if raw in (None, ""):
                value = float("nan")
                warnings.append(f"{f['name']} was missing, so the training median ({f['median']:.4g}) was used.")
            else:
                try:
                    value = float(raw)
                except (TypeError, ValueError) as exc:
                    raise MlError(f"'{f['name']}' must be a number.") from exc
                if not math.isfinite(value):
                    raise MlError(f"'{f['name']}' must be a finite number.")
                if value < f["min"] or value > f["max"]:
                    warnings.append(f"{f['name']} = {value:g} is outside the training range "
                                    f"{f['min']:.4g}–{f['max']:.4g}; the prediction is less reliable.")
            used[f["name"]] = None if math.isnan(value) else value
        else:
            value = "<missing>" if raw in (None, "") else str(raw)
            if value not in f["values"]:
                warnings.append(f"'{value}' was never seen for {f['name']} in training.")
            used[f["name"]] = value
        row.append(value)
    X = np.array([row], dtype=object)

    def score(matrix) -> np.ndarray:
        if task == "classification":
            return pipe.predict_proba(matrix)
        return pipe.predict(matrix)

    base = score(X)
    out: dict[str, Any] = {"task": task, "warnings": warnings, "inputs": used}
    if task == "classification":
        classes = [str(c) for c in pipe.classes_]
        top = int(base[0].argmax())
        out.update(prediction=classes[top], confidence=round(float(base[0][top]), 4),
                   probabilities={c: round(float(p), 4) for c, p in zip(classes, base[0], strict=True)})
    else:
        out.update(prediction=round(float(base[0]), 4))
    # local explanation: how the output moves if each input were replaced by its typical training value
    effects = []
    for j, f in enumerate(features):
        alt = X.copy()
        alt[0, j] = f["median"] if f["kind"] == "numeric" else f["mode"]
        changed = score(alt)
        delta = float(base[0][top] - changed[0][top]) if task == "classification" else float(base[0] - changed[0])
        effects.append({"feature": f["name"], "effect": round(delta, 4)})
    out["explanation"] = sorted(effects, key=lambda e: -abs(e["effect"]))[:6]
    out["explanation_note"] = ("Effect = how much this input moves the result compared with a typical value "
                               "(positive pushes towards the prediction).")
    return out


def as_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
