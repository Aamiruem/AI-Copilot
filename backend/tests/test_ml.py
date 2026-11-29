"""ML Studio: real training on a published dataset and on an uploaded CSV, honest metrics, explanations, versions."""
import io
import random

import pytest
from conftest import make_user, wait_for

from app.ml import studio

ok, why = studio.available()
pytestmark = pytest.mark.skipif(not ok, reason=why or "scikit-learn unavailable")


def trained(client, user, model_id, timeout=120):
    return wait_for(lambda: (m := client.get(f"/api/ml/models/{model_id}", headers=user["headers"]).json())
                    ["status"] in {"ready", "failed"} and m, timeout=timeout)


def test_status_lists_cited_datasets(client, user):
    s = client.get("/api/ml/status", headers=user["headers"]).json()
    assert s["available"] is True
    cancer = next(d for d in s["datasets"] if d["id"] == "builtin:breast_cancer")
    assert "UCI" in cancer["citation"] and "never be used to diagnose" in cancer["note"]


def test_train_evaluate_predict_explain_and_version(client, user):
    r = client.post("/api/ml/models", headers=user["headers"], json={
        "name": "Cancer classifier", "dataset": "builtin:breast_cancer", "algorithm": "random_forest"})
    assert r.status_code == 202 and r.json()["status"] == "training"
    m = trained(client, user, r.json()["id"])
    assert m["status"] == "ready", m["error"]
    met = m["metrics"]
    assert met["accuracy"] > met["baseline_accuracy"]  # better than always guessing the majority class
    assert met["test_rows"] + met["train_rows"] == m["rows"] == 569
    assert sum(map(sum, met["confusion_matrix"])) == met["test_rows"]
    assert met["labels"] == ["benign", "malignant"] and 0 < met["roc_auc"] <= 1 and met["cv_folds"] == 5
    assert len(met["feature_importance"]) > 0 and m["eda"]["rows"] == 569

    typical = {f["name"]: f["median"] for f in m["features"]}
    p = client.post(f"/api/ml/models/{m['id']}/predict", headers=user["headers"], json={"inputs": typical}).json()
    assert p["prediction"] in {"benign", "malignant"} and 0.5 <= p["confidence"] <= 1
    assert abs(sum(p["probabilities"].values()) - 1) < 0.01 and len(p["explanation"]) > 0 and not p["warnings"]
    odd = {**typical, "mean radius": 999}
    w = client.post(f"/api/ml/models/{m['id']}/predict", headers=user["headers"], json={"inputs": odd}).json()
    assert any("outside the training range" in x for x in w["warnings"])
    assert client.post(f"/api/ml/models/{m['id']}/predict", headers=user["headers"],
                       json={"inputs": {"nonsense": 1}}).status_code == 422
    assert client.post(f"/api/ml/models/{m['id']}/predict", headers=user["headers"],
                       json={"inputs": {"mean radius": "abc"}}).status_code == 422
    hist = client.get(f"/api/ml/models/{m['id']}/predictions", headers=user["headers"]).json()
    assert len(hist) == 2
    detail = client.get(f"/api/ml/models/{m['id']}", headers=user["headers"]).json()
    assert detail["monitoring"]["predictions"] == 2 and detail["monitoring"]["recent_with_warnings"] == 1

    v2 = client.post(f"/api/ml/models/{m['id']}/retrain", headers=user["headers"]).json()
    assert v2["version"] == 2
    trained(client, user, v2["id"])
    other = make_user(client)
    assert client.get(f"/api/ml/models/{m['id']}", headers=other["headers"]).status_code == 404


def test_uploaded_csv_regression_with_missing_and_categorical_values(client, user):
    rng = random.Random(7)
    lines = ["area_sqft,city,bedrooms,price_lakh"]
    for i in range(300):
        area = rng.uniform(400, 2500)
        city = rng.choice(["Pune", "Mumbai", "Nagpur"])
        beds = rng.choice([1, 2, 3, 4])
        price = 0.05 * area + {"Pune": 20, "Mumbai": 60, "Nagpur": 5}[city] + 4 * beds + rng.gauss(0, 3)
        area_s = "" if i % 37 == 0 else f"{area:.0f}"  # some missing values
        lines.append(f"{area_s},{city},{beds},{price:.2f}")
    up = client.post("/api/ml/datasets", headers=user["headers"],
                     files={"file": ("homes.csv", io.BytesIO("\n".join(lines).encode()), "text/csv")})
    assert up.status_code == 201, up.text
    cols = {c["name"]: c for c in up.json()["columns"]}
    assert cols["city"]["kind"] == "categorical" and cols["area_sqft"]["missing"] > 0
    r = client.post("/api/ml/models", headers=user["headers"], json={
        "name": "Home prices", "dataset": up.json()["id"], "target": "price_lakh", "algorithm": "ridge"})
    m = trained(client, user, r.json()["id"])
    assert m["status"] == "ready" and m["task"] == "regression", m["error"]
    assert m["metrics"]["r2"] > 0.8 and m["metrics"]["mae"] < m["metrics"]["baseline_mae"]
    p = client.post(f"/api/ml/models/{m['id']}/predict", headers=user["headers"],
                    json={"inputs": {"area_sqft": 1200, "city": "Mumbai", "bedrooms": 2}}).json()
    assert 100 < p["prediction"] < 160  # 0.05*1200 + 60 + 8 = 128 plus noise


def test_bad_uploads_and_wrong_algorithm(client, user):
    tiny = "a,b\n1,2\n3,4\n"
    r = client.post("/api/ml/datasets", headers=user["headers"],
                    files={"file": ("tiny.csv", io.BytesIO(tiny.encode()), "text/csv")})
    assert r.status_code == 422 and "20 data rows" in r.json()["detail"]
    r = client.post("/api/ml/datasets", headers=user["headers"],
                    files={"file": ("x.txt", io.BytesIO(b"hello"), "text/plain")})
    assert r.status_code == 415
    r = client.post("/api/ml/models", headers=user["headers"], json={
        "name": "Wrong", "dataset": "builtin:diabetes", "algorithm": "logistic_regression"})
    m = trained(client, user, r.json()["id"])
    assert m["status"] == "failed" and "does not fit a regression problem" in m["error"]
