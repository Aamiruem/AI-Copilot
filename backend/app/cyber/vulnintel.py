"""Vulnerability intelligence from authoritative public sources:
- NVD CVE API 2.0 (https://nvd.nist.gov/developers/vulnerabilities) for CVE details and CVSS scores;
- CISA Known Exploited Vulnerabilities catalogue (KEV) for "actively exploited" status.
Results are cached locally; set NVD_API_KEY for a higher NVD rate limit."""

import os
import re
import threading
import time
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy.orm import Session

from ..models import CyberCve, SystemState, dumps, loads, now_utc

NVD_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0"
KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
CVE_RE = re.compile(r"^CVE-\d{4}-\d{4,7}$", re.I)
_kev_lock = threading.Lock()
_kev: dict = {"at": 0.0, "items": {}}


class IntelError(RuntimeError):
    pass


def _client() -> httpx.Client:
    headers = {"User-Agent": "AAMIR-AI-CyberCommand/1.0"}
    if os.environ.get("NVD_API_KEY"):
        headers["apiKey"] = os.environ["NVD_API_KEY"]
    return httpx.Client(timeout=25, headers=headers)


def parse(v: dict) -> dict:
    cve = v.get("cve", v)
    metrics = cve.get("metrics", {})
    score, sev, vector, version = None, "", "", ""
    for key in ("cvssMetricV40", "cvssMetricV31", "cvssMetricV30", "cvssMetricV2"):
        if metrics.get(key):
            m = metrics[key][0]
            d = m.get("cvssData", {})
            score, vector, version = d.get("baseScore"), d.get("vectorString", ""), d.get("version", "")
            sev = d.get("baseSeverity") or m.get("baseSeverity", "")
            break
    desc = next((x["value"] for x in cve.get("descriptions", []) if x.get("lang") == "en"), "")
    cwes = sorted({d["value"] for w in cve.get("weaknesses", []) for d in w.get("description", []) if d.get("value")})
    return {
        "id": cve.get("id"),
        "published": cve.get("published"),
        "modified": cve.get("lastModified"),
        "status": cve.get("vulnStatus"),
        "description": desc,
        "cvss": score,
        "severity": (sev or "").lower(),
        "vector": vector,
        "cvss_version": version,
        "cwes": cwes,
        "references": [r["url"] for r in cve.get("references", [])[:12]],
    }


def kev_catalog(db: Session, force: bool = False) -> dict[str, dict]:
    """CVE id -> KEV entry. Refreshed at most every 12 hours (persisted between restarts)."""
    with _kev_lock:
        if _kev["items"] and not force and time.time() - _kev["at"] < 43200:
            return _kev["items"]
        row = db.get(SystemState, "cyber_kev")
        cached = loads(row.value, {}) if row else {}
        fresh = bool(cached.get("at")) and datetime.fromisoformat(cached["at"]) > datetime.now(UTC) - timedelta(hours=12)
        if cached.get("items") and fresh and not force:
            _kev.update(at=time.time(), items=cached["items"])
            return _kev["items"]
        try:
            with _client() as c:
                r = c.get(KEV_URL)
                r.raise_for_status()
                data = r.json()
        except (httpx.HTTPError, ValueError) as exc:
            if cached.get("items"):
                return cached["items"]
            raise IntelError(f"CISA KEV catalogue unavailable: {exc}") from exc
        items = {
            v["cveID"]: {
                "vendor": v.get("vendorProject"),
                "product": v.get("product"),
                "name": v.get("vulnerabilityName"),
                "added": v.get("dateAdded"),
                "due": v.get("dueDate"),
                "action": v.get("requiredAction"),
                "ransomware": v.get("knownRansomwareCampaignUse"),
            }
            for v in data.get("vulnerabilities", [])
            if v.get("cveID")
        }
        row = row or SystemState(key="cyber_kev")
        row.value = dumps({"at": datetime.now(UTC).isoformat(), "items": items})
        row.updated_by, row.updated_at = "system", now_utc()
        db.add(row)
        db.commit()
        _kev.update(at=time.time(), items=items)
        return items


def kev_flag(db: Session, cve_id: str) -> dict:
    try:
        entry = kev_catalog(db).get(cve_id)
    except IntelError:
        return {"kev": None, "kev_entry": None}
    return {"kev": entry is not None, "kev_entry": entry}


def get_cve(db: Session, cve_id: str) -> dict:
    cve_id = cve_id.strip().upper()
    if not CVE_RE.match(cve_id):
        raise IntelError("Not a CVE id (expected CVE-YYYY-NNNN).")
    row = db.get(CyberCve, cve_id)
    if row is not None:
        fetched = row.fetched_at if row.fetched_at.tzinfo else row.fetched_at.replace(tzinfo=UTC)
        if fetched > datetime.now(UTC) - timedelta(days=7):
            return {**loads(row.data, {}), **kev_flag(db, cve_id)}
    try:
        with _client() as c:
            r = c.get(NVD_URL, params={"cveId": cve_id})
            r.raise_for_status()
            vulns = r.json().get("vulnerabilities", [])
    except (httpx.HTTPError, ValueError) as exc:
        if row is not None:
            return {**loads(row.data, {}), **kev_flag(db, cve_id), "stale": True}
        raise IntelError(f"NVD lookup failed: {exc}") from exc
    if not vulns:
        raise IntelError(f"{cve_id} was not found in the NVD.")
    data = parse(vulns[0])
    row = row or CyberCve(id=cve_id)
    row.data, row.fetched_at = dumps(data), now_utc()
    db.add(row)
    db.commit()
    return {**data, **kev_flag(db, cve_id)}


def search(db: Session, keyword: str, limit: int = 20) -> list[dict]:
    keyword = keyword.strip()
    if len(keyword) < 3:
        raise IntelError("Type at least 3 characters (e.g. 'openssh 7.2' or 'log4j').")
    try:
        with _client() as c:
            r = c.get(NVD_URL, params={"keywordSearch": keyword[:100], "resultsPerPage": min(limit, 50)})
            r.raise_for_status()
            vulns = r.json().get("vulnerabilities", [])
    except (httpx.HTTPError, ValueError) as exc:
        raise IntelError(f"NVD search failed: {exc}") from exc
    try:
        kev = kev_catalog(db)
    except IntelError:
        kev = {}
    out = []
    for v in vulns:
        p = parse(v)
        out.append({**p, "kev": p["id"] in kev})
    return sorted(out, key=priority, reverse=True)


def priority(c: dict) -> float:
    """Patch priority: CVSS base score, boosted when the CVE is known to be exploited (KEV)."""
    return round((c.get("cvss") or 0) + (5 if c.get("kev") else 0), 1)
