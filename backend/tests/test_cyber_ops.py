"""Cyber Command operations: consent-based device enrollment with the real agent payload, network map,
vulnerability intel (NVD + CISA KEV, mocked HTTP), incident response lifecycle, library, global controls."""

import httpx
import pytest

from app.cyber import devices as dev
from app.cyber import vulnintel
from conftest import make_user


def _target(client, u):
    r = client.post("/api/cyber/targets", headers=u["headers"],
                    json={"name": "Local", "owner": "Me", "hosts": ["127.0.0.1"], "max_intensity": "deep"})
    assert r.status_code == 201
    return r.json()


def test_device_enrollment_requires_consent_and_valid_token(client):
    u = make_user(client)
    h = u["headers"]
    assert client.post("/api/cyber/devices", headers=h, json={"name": "Laptop", "owner": "Asha"}).status_code == 422
    r = client.post("/api/cyber/devices", headers=h, json={"name": "Laptop", "owner": "Asha", "consent": True,
                                                         "category": "computer", "interval": 30})
    assert r.status_code == 201
    d = r.json()
    assert d["status"] == "pending" and d["token"].startswith("aad_") and "--token" in d["command"]
    assert "token" not in client.get("/api/cyber/devices", headers=h).json()[0]  # token is shown once only

    report = dev.self_report()  # the real agent payload from this machine
    assert client.post("/api/cyber/agent/report", json=report).status_code == 401
    assert client.post("/api/cyber/agent/report", json=report,
                       headers={"Authorization": "Bearer aad_wrong"}).status_code == 403
    ok = client.post("/api/cyber/agent/report", json=report, headers={"Authorization": f"Bearer {d['token']}"})
    assert ok.status_code == 200 and ok.json()["interval"] == 30
    full = client.get(f"/api/cyber/devices/{d['id']}", headers=h).json()
    assert full["status"] == "enrolled" and full["online"] and full["hostname"] == report["hostname"]
    assert full["telemetry"]["os"]["system"] and full["history"]
    assert {p["check"] for p in full["posture"]} >= {"Host firewall enabled", "Agent reporting on time"}

    assert client.post(f"/api/cyber/devices/{d['id']}/refresh", headers=h).status_code == 409  # never pulls from agents
    client.post(f"/api/cyber/devices/{d['id']}/revoke", headers=h)
    assert client.post("/api/cyber/agent/report", json=report,
                       headers={"Authorization": f"Bearer {d['token']}"}).status_code == 403
    other = make_user(client)
    assert client.get(f"/api/cyber/devices/{d['id']}", headers=other["headers"]).status_code == 404


def test_enroll_server_and_network_map(client, db):
    u = make_user(client)
    _target(client, u)
    srv = client.post("/api/cyber/devices/self", headers=u["headers"]).json()
    assert srv["source"] == "server" and srv["status"] == "enrolled" and srv["telemetry"]["cpu"]["cores"]
    again = client.post(f"/api/cyber/devices/{srv['id']}/refresh", headers=u["headers"]).json()
    assert len(again["history"]) == 2
    m = client.get("/api/cyber/network-map", headers=u["headers"]).json()
    types = {n["type"] for n in m["nodes"]}
    assert {"platform", "target", "host", "server"} <= types
    assert any(i["source"] == "server" and i["online"] for i in m["inventory"])
    assert all({"source", "target"} <= set(link) for link in m["links"])


@pytest.fixture()
def nvd(monkeypatch):
    calls = {"nvd": 0, "kev": 0}

    def handler(req: httpx.Request):
        if req.url.host == "services.nvd.nist.gov":
            calls["nvd"] += 1
            cve = {"id": "CVE-2021-44228", "published": "2021-12-10", "vulnStatus": "Analyzed",
                   "descriptions": [{"lang": "en", "value": "Apache Log4j2 JNDI features do not protect…"}],
                   "metrics": {"cvssMetricV31": [{"cvssData": {"baseScore": 10.0, "baseSeverity": "CRITICAL",
                                                               "vectorString": "CVSS:3.1/AV:N/AC:L", "version": "3.1"}}]},
                   "weaknesses": [{"description": [{"value": "CWE-502"}]}],
                   "references": [{"url": "https://logging.apache.org/log4j/2.x/security.html"}]}
            return httpx.Response(200, json={"vulnerabilities": [{"cve": cve}]})
        calls["kev"] += 1
        return httpx.Response(200, json={"vulnerabilities": [
            {"cveID": "CVE-2021-44228", "vendorProject": "Apache", "product": "Log4j2", "vulnerabilityName": "Log4Shell",
             "dateAdded": "2021-12-10", "requiredAction": "Apply updates", "knownRansomwareCampaignUse": "Known"}]})

    monkeypatch.setattr(vulnintel, "_client", lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    vulnintel._kev.update(at=0.0, items={})
    return calls


def test_cve_lookup_kev_and_cache(client, nvd):
    h = make_user(client)["headers"]
    r = client.get("/api/cyber/vulns/cve/cve-2021-44228", headers=h).json()
    assert r["cvss"] == 10.0 and r["severity"] == "critical" and r["kev"] is True and r["priority"] == 15.0
    assert r["kev_entry"]["ransomware"] == "Known" and "CWE-502" in r["cwes"]
    client.get("/api/cyber/vulns/cve/CVE-2021-44228", headers=h)
    assert nvd["nvd"] == 1  # second lookup served from the cache
    assert client.get("/api/cyber/vulns/cve/not-a-cve", headers=h).status_code == 422
    kev = client.get("/api/cyber/vulns/kev?q=log4", headers=h).json()
    assert kev["matches"] == 1 and kev["items"][0]["name"] == "Log4Shell"
    res = client.get("/api/cyber/vulns/search?q=log4j", headers=h).json()
    assert res[0]["id"] == "CVE-2021-44228" and res[0]["kev"]


def test_incident_lifecycle_from_finding(client):
    u = make_user(client)
    h = u["headers"]
    logs = "\n".join(f"sshd[1]: Failed password for root from 198.51.100.9 port {i} ssh2" for i in range(12))
    a = client.post("/api/cyber/assessments", headers=h,
                    json={"kind": "logs", "confirm_authorized": True, "params": {"text": logs}}).json()
    from conftest import wait_for
    wait_for(lambda: client.get(f"/api/cyber/assessments/{a['id']}", headers=h).json()["status"] == "completed", 30)
    f = next(x for x in client.get("/api/cyber/findings?severity=high", headers=h).json() if "Brute" in x["title"])
    i = client.post(f"/api/cyber/incidents/from-finding/{f['id']}", headers=h).json()
    assert i["playbook"] == "brute_force" and i["stage"] == "detect" and i["checklist"] and i["progress"] == 0
    i = client.patch(f"/api/cyber/incidents/{i['id']}", headers=h, json={"stage": "contain", "toggle": 0,
                                                                        "note": "Blocked 198.51.100.9"}).json()
    assert i["stage"] == "contain" and i["checklist"][0]["done"] and i["progress"] > 0
    assert [t["kind"] for t in i["timeline"]] == ["created", "stage", "task", "note"]
    assert i["findings"][0]["id"] == f["id"]
    closed = client.patch(f"/api/cyber/incidents/{i['id']}", headers=h, json={"stage": "closed"}).json()
    assert closed["closed_at"]
    ov = client.get("/api/cyber/overview", headers=h).json()
    assert ov["incident_pipeline"]["closed"] == 1 and "asset_summary" in ov and len(ov["discovery_trend"]) == 30
    linked = client.put(f"/api/cyber/findings/{f['id']}/cves", headers=h, json={"cves": ["cve-2021-44228"]}).json()
    assert linked["cves"] == ["CVE-2021-44228"]
    summ = client.get("/api/cyber/vulns/summary", headers=h).json()
    assert any(r["cves"] == ["CVE-2021-44228"] for r in summ["items"])
    other = make_user(client)
    assert client.get(f"/api/cyber/incidents/{i['id']}", headers=other["headers"]).status_code == 404


def test_library_and_global_controls(client):
    u = make_user(client)
    h = u["headers"]
    lib = client.get("/api/cyber/library?q=nmap", headers=h).json()
    assert lib["total"] >= 40 and all("nmap" in (c["name"] + c["syntax"] + c["example"]).lower() for c in lib["items"])
    assert {"syntax", "params", "os", "risk", "permission", "expected", "docs"} <= set(lib["items"][0])
    assert client.post("/api/cyber/ops/pause-all", headers=h).json()["affected"] == 0
    assert client.post("/api/cyber/session/unlock", headers=h, json={"password": "wrong"}).status_code == 403
    assert client.post("/api/cyber/session/unlock", headers=h, json={"password": u["password"]}).json()["ok"]
    assert client.post("/api/cyber/session/kill-all", headers=h).json()["revoked"]
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401
