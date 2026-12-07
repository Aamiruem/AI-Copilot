"""Knowledge library: document viewer, rename, re-index all, URL import (SSRF-guarded) and status totals."""
import httpx

from app.api import platform


def _add(client, h, title, content):
    r = client.post("/api/knowledge", headers=h, json={"title": title, "content": content})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_detail_rename_reindex_all_and_status_totals(client, user):
    h = user["headers"]
    doc = _add(client, h, "Refund policy", "Customers can request a refund within 30 days of delivery. " * 40)
    _add(client, h, "Shipping", "Orders ship within two business days worldwide.")

    d = client.get(f"/api/knowledge/{doc}/detail", headers=h).json()
    assert d["title"] == "Refund policy" and d["content"].startswith("Customers")
    assert d["passages"] and d["passages"][0]["idx"] == 0 and len(d["passages"]) == d["chunks"]

    r = client.patch(f"/api/knowledge/{doc}", headers=h, json={"title": "Refunds (2026)"})
    assert r.status_code == 200 and r.json()["title"] == "Refunds (2026)"
    assert client.patch(f"/api/knowledge/{doc}", headers=h, json={"title": ""}).status_code == 422

    all_ = client.post("/api/knowledge/reindex-all", headers=h).json()
    assert all_["documents"] == 2 and all_["passages"] >= 2

    s = client.get("/api/knowledge/status", headers=h).json()
    assert s["documents"] == 2 and s["passages"] == all_["passages"] and s["total_bytes"] > 0


def test_other_users_cannot_see_or_rename_a_document(client, user):
    from conftest import make_user as mk

    doc = _add(client, user["headers"], "Private", "Only mine to read.")
    other = mk(client)["headers"]
    assert client.get(f"/api/knowledge/{doc}/detail", headers=other).status_code == 404
    assert client.patch(f"/api/knowledge/{doc}", headers=other, json={"title": "x"}).status_code == 404


def test_url_import_refuses_internal_addresses(client, user):
    r = client.post("/api/knowledge/import-url", headers=user["headers"], json={"url": "http://127.0.0.1:8000/admin"})
    assert r.status_code == 422 and "private or internal" in r.json()["detail"]
    r = client.post("/api/knowledge/import-url", headers=user["headers"], json={"url": "file:///etc/passwd"})
    assert r.status_code == 422


def test_url_import_saves_the_readable_text(client, user, monkeypatch):
    page = ("<html><head><title>Warranty terms</title><style>p{}</style></head><body><h1>Warranty</h1>"
            "<p>Every product carries a two year warranty covering manufacturing defects.</p>"
            "<script>alert(1)</script></body></html>")

    async def fake_get(url, **_):
        return httpx.Response(200, text=page, headers={"content-type": "text/html"}, request=httpx.Request("GET", url))

    monkeypatch.setattr(platform, "safe_get", fake_get)
    h = user["headers"]
    r = client.post("/api/knowledge/import-url", headers=h, json={"url": "https://example.com/warranty"})
    assert r.status_code == 201, r.text
    doc = r.json()
    assert doc["title"] == "Warranty terms" and doc["source"] == "url:https://example.com/warranty"
    assert doc["filename"] == "example.com" and doc["chunks"] >= 1
    text = client.get(f"/api/knowledge/{doc['id']}/detail", headers=h).json()["content"]
    assert "two year warranty" in text and "alert(1)" not in text
    hits = client.get("/api/knowledge/search", headers=h, params={"q": "warranty defects"}).json()
    assert hits and hits[0]["title"] == "Warranty terms"

    async def binary(url, **_):
        return httpx.Response(200, content=b"%PDF", headers={"content-type": "application/pdf"},
                              request=httpx.Request("GET", url))

    monkeypatch.setattr(platform, "safe_get", binary)
    r = client.post("/api/knowledge/import-url", headers=h, json={"url": "https://example.com/a.pdf"})
    assert r.status_code == 422 and "upload" in r.json()["detail"]
