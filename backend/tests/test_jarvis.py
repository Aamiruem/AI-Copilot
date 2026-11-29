"""JARVIS: instant skills, local-first routing with telemetry, the learning loop, SKILL.md skills, monitors,
morning briefing, deep research and doctor. External services are faked; nothing leaves the machine."""

import httpx
import pytest

from app.jarvis import actions, agents, engines, skills
from app.llm.providers import LLMResult
from app.models import Task
from conftest import make_user


def ask(client, u, text, history=None):
    r = client.post("/api/jarvis/ask", headers=u["headers"], json={"text": text, "history": history or []})
    assert r.status_code == 200, r.text
    return r.json()


class FakeLLM:
    def __init__(self, name, model, reply="ok", fail=False):
        self.name, self.model, self.reply, self.fail, self.calls = name, model, reply, fail, []
        self.available = True

    async def complete(self, messages, tools=None):
        self.calls.append(messages)
        if self.fail:
            raise RuntimeError("engine down")
        return LLMResult(content=self.reply, usage={"prompt_tokens": 100, "completion_tokens": 20}, model=self.model)


@pytest.fixture()
def fake_engines(monkeypatch):
    state = {"local": FakeLLM("ollama", "llama3.2", "local answer"), "cloud": None}
    monkeypatch.setattr(engines, "local_provider", lambda model="": state["local"])
    monkeypatch.setattr(engines, "cloud_provider", lambda: state["cloud"])
    return state


def test_instant_skills(client, db):
    u = make_user(client)
    assert ask(client, u, "what time is it")["intent"] == "time"
    assert ask(client, u, "what is 12 * 7 + 1")["reply"].endswith("= 85")
    assert ask(client, u, "open youtube")["actions"] == [{"type": "open_url", "url": "https://www.youtube.com"}]
    assert ask(client, u, "open calculator")["actions"][0] == {"type": "launch_app", "app": "calculator", "label": "Calculator"}
    assert ask(client, u, "open network map")["actions"][0] == {"type": "navigate", "view": "cyber-network"}
    play = ask(client, u, "play lo-fi beats on youtube")["actions"][0]
    assert play["url"].startswith("https://www.youtube.com/results?search_query=lo-fi")
    assert ask(client, u, "set a timer for 5 minutes")["actions"][0]["seconds"] == 300
    r = ask(client, u, "remind me to call mom in 10 minutes")
    assert r["intent"] == "remind" and r["actions"][0]["seconds"] == 600
    assert db.query(Task).filter(Task.user_id == u["user"]["id"], Task.title == "call mom").count() == 1
    assert ask(client, u, "flip a coin")["reply"] in ("It's heads.", "It's tails.")
    assert "CPU" in ask(client, u, "system status")["reply"]
    assert ask(client, u, "hey")["intent"] in ("wake", "chat")
    t = ask(client, u, "tell me a joke")["trace"]
    assert t["engine"] == "builtin" and t["latency_ms"] >= 0


def test_calculator_is_arithmetic_only():
    assert actions.safe_eval("(2+3)**2 % 7") == 4
    for bad in ("__import__('os').system('x')", "a+1", "9**999999"):
        with pytest.raises((ValueError, SyntaxError)):
            actions.safe_eval(bad)


def test_chat_without_any_engine_is_honest(client):
    u = make_user(client)
    r = ask(client, u, "explain how photosynthesis works")
    assert r["trace"]["engine"] == "none" and "no language model" in r["reply"].lower()


def test_local_first_routing_and_telemetry(client, fake_engines):
    u = make_user(client)
    r = ask(client, u, "explain recursion", [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}])
    t = r["trace"]
    assert r["reply"] == "local answer" and t["engine"] == "local" and t["model"] == "llama3.2"
    assert t["cost_usd"] == 0 and t["prompt_tokens"] == 100 and t["routed_by"] == "local-first"
    msgs = fake_engines["local"].calls[0]
    assert msgs[0]["role"] == "system" and "JARVIS" in msgs[0]["content"] and msgs[1]["content"] == "hi"

    fake_engines["local"].fail = True  # local engine down -> cloud fallback with a cost estimate
    fake_engines["cloud"] = FakeLLM("openai", "gpt-4o-mini", "cloud answer")
    t = ask(client, u, "explain closures")["trace"]
    assert t["engine"] == "cloud" and t["cost_usd"] > 0 and "fallback" in t["routed_by"]

    client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": "local_only"})
    assert ask(client, u, "explain monads")["trace"]["engine"] == "none"  # local only, and local is down


def test_learning_loop_routes_rejected_category_to_cloud(client, fake_engines):
    u = make_user(client)
    fake_engines["cloud"] = FakeLLM("openai", "gpt-4o-mini", "cloud answer")
    for i in range(3):
        t = ask(client, u, f"fix this python function {i}")["trace"]
        assert t["engine"] == "local" and t["category"] == "code"
        fb = client.post(f"/api/jarvis/traces/{t['id']}/feedback", headers=u["headers"], json={"value": -1}).json()
    assert fb["routes"]["code"]["prefer_cloud"] is True
    t = ask(client, u, "fix this python bug")["trace"]
    assert t["engine"] == "cloud" and t["routed_by"].startswith("learned")
    assert ask(client, u, "write an email to my landlord")["trace"]["engine"] == "local"  # other categories stay local
    eng = client.get("/api/jarvis/engines", headers=u["headers"]).json()
    assert eng["usage"]["local"]["answers"] == 4 and eng["usage"]["local"]["down"] == 3
    other = make_user(client)
    assert client.post(f"/api/jarvis/traces/{t['id']}/feedback", headers=other["headers"], json={"value": 1}).status_code == 404


def test_skills_install_match_and_github_urls(client, fake_engines, monkeypatch):
    u = make_user(client)
    names = {s["name"] for s in client.get("/api/jarvis/skills", headers=u["headers"]).json()}
    assert {"concise-briefer", "code-reviewer"} <= names
    md = "---\nname: Pirate Speak\ndescription: talk like a pirate, pirate voice, arr\n---\nAnswer like a pirate. Say arr."
    s = client.post("/api/jarvis/skills", headers=u["headers"], json={"markdown": md}).json()
    assert s["name"] == "pirate-speak" and s["source"] == "pasted"
    ask(client, u, "answer in pirate voice please, what is rain")
    assert "Say arr." in fake_engines["local"].calls[-1][0]["content"]
    assert client.post("/api/jarvis/skills", headers=u["headers"], json={"markdown": "no front matter"}).status_code == 422

    assert skills.raw_url("https://github.com/acme/skills/tree/main/skills/pdf") == \
        "https://raw.githubusercontent.com/acme/skills/main/skills/pdf/SKILL.md"
    assert skills.raw_url("https://github.com/acme/skills") == "https://raw.githubusercontent.com/acme/skills/HEAD/SKILL.md"
    with pytest.raises(skills.SkillError):
        skills.raw_url("https://evil.example/SKILL.md")
    monkeypatch.setattr(skills.httpx, "get", lambda url, **kw: httpx.Response(
        200, text="---\nname: pdf-helper\ndescription: work with pdf files\n---\nUse page numbers.",
        request=httpx.Request("GET", url)))
    r = client.post("/api/jarvis/skills", headers=u["headers"], json={"url": "https://github.com/acme/skills/tree/main/pdf"})
    assert r.status_code == 201 and r.json()["source"].startswith("https://raw.githubusercontent.com/acme/skills/main/pdf")
    off = client.patch(f"/api/jarvis/skills/{s['id']}", headers=u["headers"], json={"enabled": False}).json()
    assert off["enabled"] is False


def test_monitors_detect_change_and_keyword(client, monkeypatch):
    u = make_user(client)
    page = {"text": "<html><body>Price: 100</body></html>"}

    async def fake_get(url, **kw):
        return httpx.Response(200, text=page["text"], headers={"content-type": "text/html"}, request=httpx.Request("GET", url))
    monkeypatch.setattr(agents, "safe_get", fake_get)
    monkeypatch.setattr(agents, "check_url", lambda url: None)
    monkeypatch.setattr("app.tools.web.check_url", lambda url: None)
    m = client.post("/api/jarvis/monitors", headers=u["headers"],
                    json={"name": "Shop", "url": "https://shop.example.com/item", "kind": "change"}).json()
    assert "baseline" in m["last_status"]
    assert client.post(f"/api/jarvis/monitors/{m['id']}/check", headers=u["headers"]).json()["alert"] is False
    page["text"] = "<html><body>Price: 89</body></html>"
    r = client.post(f"/api/jarvis/monitors/{m['id']}/check", headers=u["headers"]).json()
    assert r["alert"] is True and "changed" in r["last_status"] and r["last_changed"]
    k = client.post("/api/jarvis/monitors", headers=u["headers"],
                    json={"name": "Sale", "url": "https://shop.example.com", "kind": "keyword", "keyword": "price: 89"}).json()
    assert "keyword found" in k["last_status"]


async def test_worker_runs_monitors_and_scheduled_digest(client, monkeypatch, db):
    from app.models import JarvisSettings, Notification

    u = make_user(client)
    client.put("/api/jarvis/settings", headers=u["headers"],
               json={"digest_enabled": True, "digest_time": "00:00", "location": "", "news_topic": "space"})

    async def fake_news(topic="", region="IN"):
        return {"reply": "Top headlines on space: Rocket launched.", "sources": [{"title": "Rocket", "url": "https://n.example"}]}
    monkeypatch.setattr(actions, "news", fake_news)
    n = await agents.run_due_once()
    assert n >= 1
    s = db.get(JarvisSettings, u["user"]["id"])
    db.refresh(s)
    assert s.last_digest
    note = db.query(Notification).filter(Notification.user_id == u["user"]["id"], Notification.kind == "jarvis.digest").first()
    assert note and "Rocket launched" in note.body
    await agents.run_due_once()  # already sent today: must not repeat
    assert db.query(Notification).filter(Notification.user_id == u["user"]["id"],
                                         Notification.kind == "jarvis.digest").count() == 1


def test_research_cites_sources(client, fake_engines, monkeypatch):
    u = make_user(client)

    async def fake_search(q, n=5):
        return [{"title": f"Src {q[:5]}", "url": f"https://ex.example/{abs(hash(q)) % 999}", "snippet": "facts"}]

    async def fake_page(url):
        return "Detailed facts about the topic."
    monkeypatch.setattr(agents, "search_web", fake_search)
    monkeypatch.setattr(agents, "_page", fake_page)
    fake_engines["local"].reply = "Answer with a claim [1]."
    r = client.post("/api/jarvis/research", headers=u["headers"], json={"question": "what is quantum computing"}).json()
    assert r["answer"].endswith("[1].") and len(r["sources"]) == 3 and r["sources"][0]["n"] == 1
    assert "numbered sources" in fake_engines["local"].calls[-1][0]["content"]
    fake_engines["local"] = None
    r = client.post("/api/jarvis/research", headers=u["headers"], json={"question": "what is quantum computing"}).json()
    assert r["engine"] == "none" and "[1]" in r["answer"]


def test_news_parsing_and_doctor(client, monkeypatch):
    rss = ("<rss><channel><item><title>Big story - Paper</title><link>https://n.example/1</link></item>"
           "<item><title>Second - Daily</title><link>https://n.example/2</link></item></channel></rss>")
    real = httpx.AsyncClient
    monkeypatch.setattr(actions.httpx, "AsyncClient", lambda **kw: real(
        transport=httpx.MockTransport(lambda req: httpx.Response(200, text=rss)), **{k: v for k, v in kw.items() if k != "transport"}))
    u = make_user(client)
    r = ask(client, u, "latest news")
    assert r["intent"] == "news" and "Big story" in r["reply"] and r["sources"][1]["url"] == "https://n.example/2"

    async def no_net(url):
        return False
    monkeypatch.setattr(agents, "http_ok", no_net)
    checks = {c["check"]: c for c in client.get("/api/jarvis/doctor", headers=u["headers"]).json()["checks"]}
    assert checks["Local engine (Ollama)"]["status"] == "fail" and checks["Local engine (Ollama)"]["fix"]
    assert "Background worker (monitors, briefing)" in checks
