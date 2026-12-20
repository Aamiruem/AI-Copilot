"""CORS: a local dev server on any port may call the API in development; unknown sites may not."""


def test_local_dev_server_on_any_port_is_allowed(client):
    for origin in ("http://localhost:5174", "http://127.0.0.1:5199"):
        r = client.get("/health", headers={"Origin": origin})
        assert r.headers.get("access-control-allow-origin") == origin


def test_other_sites_are_not_allowed(client):
    r = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers
    r = client.get("/health", headers={"Origin": "http://localhost.evil.example:5174"})
    assert "access-control-allow-origin" not in r.headers
