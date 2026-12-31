"""JARVIS: instant skills, local-first routing with telemetry, the learning loop, SKILL.md skills, monitors,
morning briefing, deep research and doctor. External services are faked; nothing leaves the machine."""

import httpx
import pytest

from app.jarvis import actions, agents, engines, research, skills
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


def test_instant_skills(client, db, monkeypatch):
    async def no_video(q):
        return ""

    u = make_user(client)
    assert ask(client, u, "what time is it")["intent"] == "time"
    assert ask(client, u, "what is 12 * 7 + 1")["reply"].endswith("= 85")
    assert ask(client, u, "open youtube")["actions"] == [{"type": "open_url", "url": "https://www.youtube.com"}]
    assert ask(client, u, "open calculator")["actions"][0] == {"type": "launch_app", "app": "calculator", "label": "Calculator"}
    assert ask(client, u, "open network map")["actions"][0] == {"type": "navigate", "view": "cyber-network"}
    monkeypatch.setattr(actions, "first_video", no_video)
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
    assert r["trace"]["engine"] == "none" and "no ai model is connected" in r["reply"].lower() and "open ai models" in r["reply"].lower()


def test_cloud_first_is_the_default_with_local_backup(client, fake_engines):
    u = make_user(client)
    assert client.get("/api/jarvis/settings", headers=u["headers"]).json()["policy"] == "cloud_first"
    fake_engines["cloud"] = FakeLLM("openai", "gemini-2.5-flash", "cloud answer")
    t = ask(client, u, "explain recursion")["trace"]
    assert t["engine"] == "cloud" and t["routed_by"] == "policy: cloud first"
    fake_engines["cloud"].fail = True  # cloud down -> the local engine still answers
    t = ask(client, u, "explain closures")["trace"]
    assert t["engine"] == "local" and "fallback" in t["routed_by"]


def test_keyless_cloud_endpoint_is_not_a_model(monkeypatch):
    from app.llm import providers

    assert not providers._build("openai", "https://generativelanguage.googleapis.com/v1beta/openai/", "", "m").available
    assert providers._build("openai", "http://localhost:11434/v1", "", "llama3.2").available
    assert providers._build("openai", "https://api.example.com/v1", "k", "m").available
    monkeypatch.setattr(providers.settings, "llm_provider", "openai")
    monkeypatch.setattr(providers.settings, "llm_base_url", "https://api.example.com/v1")
    monkeypatch.setattr(providers.settings, "llm_api_key", "")
    assert "LLM_API_KEY" in providers.setup_problem()


def test_local_first_routing_and_telemetry(client, fake_engines):
    u = make_user(client)
    client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": "local_first"})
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


def test_alexa_persona_is_scoped_to_alexa_requests(client, fake_engines):
    u = make_user(client)
    payload = {"text": "explain recursion", "assistant_name": "alexa"}
    for endpoint in ("/api/jarvis/ask", "/api/jarvis/ask/stream"):
        r = client.post(endpoint, headers=u["headers"], json=payload)
        assert r.status_code == 200
        assert fake_engines["local"].calls[-1][0]["content"].startswith(
            "You are Alexa, Autopilot's built-in personal voice-and-chat assistant"
        )

    assert client.post(
        "/api/jarvis/ask",
        headers=u["headers"],
        json={"text": "explain recursion", "assistant_name": "siri"},
    ).status_code == 422
    wake = client.post(
        "/api/jarvis/ask",
        headers=u["headers"],
        json={"text": "Alexa", "assistant_name": "alexa"},
    ).json()
    assert wake["intent"] == "wake" and "listening" in wake["reply"]


def test_learning_loop_routes_rejected_category_to_cloud(client, fake_engines):
    u = make_user(client)
    client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": "local_first"})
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
        return [{"title": f"Src {q[:5]}", "url": f"https://ex{abs(hash(q))}.example/a", "snippet": "facts"}]

    async def fake_page(url):
        return "Detailed facts about the topic."
    monkeypatch.setattr(research, "search_web", fake_search)
    monkeypatch.setattr(research, "page", fake_page)
    fake_engines["local"].reply = "Answer with a claim [1]."
    r = client.post("/api/jarvis/research", headers=u["headers"], json={"question": "what is quantum computing"}).json()
    assert r["answer"].endswith("[1].") and len(r["sources"]) == 2 and r["sources"][0]["n"] == 1
    assert "numbered sources" in fake_engines["local"].calls[-1][0]["content"]
    fake_engines["local"] = None
    r = client.post("/api/jarvis/research", headers=u["headers"], json={"question": "what is quantum computing"}).json()
    assert r["engine"] == "none" and r["single"][0]["cites"] == [1]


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


# ------------------------------------------------------------------ JARVIS 2: memory, smart routing, voice
def test_memory_commands_save_recall_and_forget(client, db, fake_engines):
    from app.models import Memory

    u = make_user(client)
    r = ask(client, u, "Jarvis, remember that my favourite language is Python")
    assert r["intent"] == "memory_save" and "favourite language is Python" in r["reply"]
    ask(client, u, "remember that my favourite language is Python")  # no duplicate
    assert db.query(Memory).filter(Memory.user_id == u["user"]["id"]).count() == 1
    assert "favourite language is Python" in ask(client, u, "what do you remember about me")["reply"]
    # saved memories reach the model's system prompt
    ask(client, u, "suggest a weekend project for me")
    assert "favourite language is Python" in fake_engines["local"].calls[-1][0]["content"]
    assert ask(client, u, "forget python")["intent"] == "memory_forget"
    assert db.query(Memory).filter(Memory.user_id == u["user"]["id"]).count() == 0
    # "remember to ..." is a reminder-style request, not a fact
    assert ask(client, u, "remember to drink water")["intent"] != "memory_save"


def test_smart_routing_sends_complex_tasks_to_the_cloud(client, fake_engines):
    from app.jarvis import brain

    assert brain.is_complex("Make a step by step plan to prepare for a system design interview", "general")
    assert not brain.is_complex("who wrote hamlet", "knowledge")
    u = make_user(client)
    client.put("/api/jarvis/settings", headers=u["headers"], json={"policy": "local_first"})
    fake_engines["cloud"] = FakeLLM("openai", "gpt-4o-mini", "cloud answer")
    r = ask(client, u, "Make a step by step plan to prepare for a system design interview")
    assert r["trace"]["engine"] == "cloud" and r["trace"]["routed_by"].startswith("smart:") and r["complex"]
    assert ask(client, u, "who wrote hamlet")["trace"]["engine"] == "local"
    client.put("/api/jarvis/settings", headers=u["headers"], json={"smart_routing": False})
    r = ask(client, u, "Make a step by step plan to prepare for a system design interview")
    assert r["trace"]["engine"] == "local"


def test_conversation_continuity_after_reload(client, fake_engines):
    u = make_user(client)
    ask(client, u, "my project is called Falcon, explain what a vector database is")
    ask(client, u, "what was my project called")  # no history sent, as after a page reload
    sent = fake_engines["local"].calls[-1]
    assert any("Falcon" in m["content"] for m in sent if m["role"] == "user")


def test_hindi_reply_is_tagged_for_the_hindi_voice(client, fake_engines):
    u = make_user(client)
    fake_engines["local"].reply = "नमस्ते! मैं आपकी मदद कर सकता हूँ।"
    assert ask(client, u, "namaste jarvis, kaise ho")["lang"] == "hi"


def test_voice_selection_and_cleanup():
    from app.jarvis import voice

    assert voice.pick_voice("deep", "auto", "Hello there") == "en-US-ChristopherNeural"
    assert voice.pick_voice("professional", "auto", "आप कैसे हैं") == "hi-IN-MadhurNeural"
    assert voice.pick_voice("calm", "en-IN", "Hello") == "en-IN-PrabhatNeural"
    assert voice.pick_voice("deep", "en-GB", "Hello") == "en-GB-RyanNeural"
    assert voice.pick_voice("human", "auto", "Sir, aapka din kaafi busy hai, pehle meeting kar lete hain") == \
        "en-IN-PrabhatNeural"  # Hinglish
    assert voice.pick_voice("human", "auto", "Tell me the main idea so we can go") == "en-US-BrianMultilingualNeural"
    assert voice.clean_for_speech("**Done** see [docs](https://x.y) https://a.b ```x=1```") == "Done see docs link (code omitted)"


def test_voice_settings_round_trip_and_validation(client):
    u = make_user(client)
    s = client.get("/api/jarvis/settings", headers=u["headers"]).json()
    assert s["voice"]["persona"] == "professional" and s["voice"]["volume"] == 100 and s["smart_routing"] is True
    v = {**s["voice"], "persona": "deep", "volume": 80, "boost": "max", "lang": "hi-IN"}
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"voice": v})
    assert r.status_code == 200 and r.json()["voice"]["persona"] == "deep" and r.json()["voice"]["boost"] == "max"
    bad = client.put("/api/jarvis/settings", headers=u["headers"], json={"voice": {**v, "volume": 150}})
    assert bad.status_code == 422
    vs = client.get("/api/jarvis/voices", headers=u["headers"]).json()
    assert [p["id"] for p in vs["personas"]] == ["gemini", "gemini_female", "human", "professional", "ultron", "deep",
                                                 "natural", "command", "calm", "friendly", "energetic", "executive",
                                                 "instructor", "news"]


def test_tts_returns_audio_or_503_for_browser_fallback(client, monkeypatch):
    from app.jarvis import voice

    u = make_user(client)

    async def fake(text, persona, lang, rate, pitch):
        return b"ID3fake-mp3"

    monkeypatch.setattr(voice, "synthesize", fake)
    r = client.post("/api/jarvis/tts", headers=u["headers"], json={"text": "All systems online.", "persona": "command"})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/mpeg" and r.content == b"ID3fake-mp3"

    async def down(*a):
        raise voice.VoiceError("offline")

    monkeypatch.setattr(voice, "synthesize", down)
    assert client.post("/api/jarvis/tts", headers=u["headers"], json={"text": "Hi"}).status_code == 503


# ------------------------------------------------------------------ JARVIS EYES (vision)
JPEG = "data:image/jpeg;base64," + __import__("base64").b64encode(b"\xff\xd8\xff\xe0fake-jpeg").decode()


def test_vision_settings_round_trip_and_validation(client):
    u = make_user(client)
    s = client.get("/api/jarvis/settings", headers=u["headers"]).json()["vision"]
    assert s["detect_face"] is False and s["gesture_map"]["thumbs_up"] == "confirm" and s["gesture_hold_ms"] == 600
    v = {**s, "model": "lite2", "detect_face": True, "checklist": ["laptop"],
         "gesture_map": {**s["gesture_map"], "wave": "describe"}}
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"vision": v})
    assert r.status_code == 200, r.text
    out = r.json()["vision"]
    assert out["model"] == "lite2" and out["gesture_map"]["wave"] == "describe" and out["checklist"] == ["laptop"]
    for bad in ({"gesture_map": {"rm -rf": "listen"}}, {"gesture_map": {"wave": "delete_files"}},
                {"min_confidence": 2}, {"alerts": [{"id": "x", "type": "unlock_door"}]}):
        assert client.put("/api/jarvis/settings", headers=u["headers"], json={"vision": {**v, **bad}}).status_code == 422


def test_camera_context_reaches_the_brain(client, fake_engines):
    u = make_user(client)
    r = client.post("/api/jarvis/ask", headers=u["headers"], json={
        "text": "is my desk tidy?", "vision": "Visible: a laptop, three cups and a book."})
    assert r.status_code == 200
    system = fake_engines["local"].calls[-1][0]["content"]
    assert "JARVIS EYES is on" in system and "three cups" in system and "never guess who a person is" in system
    ask(client, u, "hello there")  # without vision context nothing camera-related is added
    assert "JARVIS EYES" not in fake_engines["local"].calls[-1][0]["content"]


def test_detailed_description_uses_a_local_vision_model(client, monkeypatch):
    from app.jarvis import vision

    u = make_user(client)
    monkeypatch.setattr(vision, "local_vision_model", lambda: "moondream:latest")
    sent = {}

    class FakeResp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"message": {"content": "A laptop on a wooden desk with a blue mug on the right."}}

    class FakeClient:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json=None, headers=None):
            sent.update(url=url, body=json)
            return FakeResp()

    monkeypatch.setattr(vision.httpx, "AsyncClient", FakeClient)
    r = client.post("/api/jarvis/vision/describe", headers=u["headers"],
                    json={"image": JPEG, "question": "what is on my desk?", "context": "Visible: a laptop."})
    assert r.status_code == 200, r.text
    assert r.json()["engine"] == "local" and "blue mug" in r.json()["text"]
    msg = sent["body"]["messages"][1]
    assert sent["url"].endswith("/api/chat") and msg["images"] and "Visible: a laptop." in msg["content"]
    assert "never guess who a person is" in sent["body"]["messages"][0]["content"].lower()


def test_detailed_description_without_a_vision_model_is_an_honest_503(client, monkeypatch):
    from app.jarvis import engines, vision

    u = make_user(client)
    monkeypatch.setattr(vision, "local_vision_model", lambda: "")
    monkeypatch.setattr(engines, "cloud_provider", lambda: None)
    r = client.post("/api/jarvis/vision/describe", headers=u["headers"], json={"image": JPEG})
    assert r.status_code == 503 and "ollama pull moondream" in r.json()["detail"]
    st = client.get("/api/jarvis/vision/status", headers=u["headers"]).json()
    assert st["available"] is False


def test_vision_frames_are_validated():
    import pytest as _pytest

    from app.jarvis import vision

    with _pytest.raises(vision.VisionError):
        vision.decode_image("data:text/html;base64,PGgxPg==")
    with _pytest.raises(vision.VisionError):
        vision.decode_image("data:image/png;base64,***not-base64***")
    big = "data:image/jpeg;base64," + __import__("base64").b64encode(b"x" * 1_600_000).decode()
    with _pytest.raises(vision.VisionError):
        vision.decode_image(big)
    raw, mime = vision.decode_image(JPEG)
    assert mime == "image/jpeg" and raw.startswith(b"\xff\xd8")


# ------------------------------------------------------------------ JARVIS-MARK5 features
DECK = """# Solar Power
> Energy from the sun
## Overview
- Sunlight becomes electricity
- Panels & inverters <do the work>
## Slide 2: How it works
1. Photons free electrons
2. Inverters convert DC to AC
## Summary
- Clean and cheap
"""


def test_presentation_outline_and_pptx():
    import io
    import xml.dom.minidom
    import zipfile

    from app.jarvis import slides

    deck = slides.parse_outline("Sure, here you go:\n" + DECK)
    assert deck["title"] == "Solar Power" and deck["subtitle"] == "Energy from the sun"
    assert [s["title"] for s in deck["slides"]] == ["Overview", "How it works", "Summary"]
    assert deck["slides"][1]["bullets"] == ["Photons free electrons", "Inverters convert DC to AC"]
    data = slides.build_pptx(deck)
    z = zipfile.ZipFile(io.BytesIO(data))
    assert "ppt/presentation.xml" in z.namelist() and "ppt/slides/slide4.xml" in z.namelist()
    for name in z.namelist():  # every part is well-formed XML; text is escaped
        xml.dom.minidom.parseString(z.read(name))
    assert b"&lt;do the work&gt;" in z.read("ppt/slides/slide2.xml")
    assert slides.filename("Solar Power: 2026!") == "Solar-Power-2026.pptx"



async def test_presentation_and_github_skills(monkeypatch):
    r = await actions.quick("Make a presentation about black holes")
    assert r["intent"] == "presentation" and r["actions"] == [{"type": "presentation", "topic": "black holes"}]
    assert (await actions.quick("create a ppt"))["actions"] == []

    seen = []

    async def fake_github(q):
        seen.append(q)
        return actions._r("github", "web", "ok")

    monkeypatch.setattr(actions, "github_search", fake_github)
    for text in ("search github for jarvis assistant", "find jarvis assistant on github", "github repos for jarvis assistant"):
        assert (await actions.quick(text))["intent"] == "github"
    assert seen == ["jarvis assistant"] * 3
    assert (await actions.quick("open github"))["intent"] == "open_url"


def test_presentation_endpoint(client, fake_engines):
    u = make_user(client)
    fake_engines["local"].reply = DECK
    r = client.post("/api/jarvis/presentation", headers=u["headers"], json={"topic": "solar power"})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.presentationml")
    assert r.headers["x-deck-source"] == "ai" and r.headers["x-deck-slides"] == "4"
    assert r.content[:2] == b"PK"
    assert client.post("/api/jarvis/presentation", json={"topic": "x y"}).status_code == 401


# ------------------------------------------------------------------ multi-task + command center
def test_multitask_split():
    from app.jarvis.multitask import split

    assert split("JARVIS, open Chrome, search for AI jobs, summarize my emails and prepare a project report.") == [
        "open Chrome", "search for AI jobs", "summarize my emails", "prepare a project report",
    ]
    for one in ("tell me about Tom and Jerry", "remind me to buy milk and eggs", "compare python and java",
                "set a timer for 5 minutes and 30 seconds", "make a presentation about pros and cons of AI"):
        assert split(one) == [one]
    assert split("open youtube and open youtube and flip a coin") == ["open youtube", "flip a coin"]  # de-duplicated


def test_multitask_runs_in_parallel_and_isolates_failures(client, db, fake_engines):
    u = make_user(client)
    fake_engines["local"].reply = "Here is your report outline."
    r = ask(client, u, "open youtube, summarize my emails, remind me to stretch and prepare a project report")
    assert r["intent"] == "multi" and len(r["tasks"]) == 4
    by = {t["text"]: t for t in r["tasks"]}
    assert by["open youtube"]["intent"] == "open_url" and by["open youtube"]["status"] == "done"
    assert by["summarize my emails"]["intent"] == "unsupported"  # honest, never a made-up inbox summary
    assert by["prepare a project report"]["reply"] == "Here is your report outline."
    assert db.query(Task).filter(Task.title == "stretch").count() == 1
    assert {"type": "open_url", "url": "https://www.youtube.com"} in r["actions"]
    assert r["reply"].startswith("All 4 tasks done")

    fake_engines["local"].fail = True  # the model task fails; the instant one still succeeds
    r = ask(client, u, "flip a coin and write a poem about rain")
    assert [t["status"] for t in r["tasks"]] == ["done", "failed"]
    assert r["reply"].startswith("1 of 2 tasks done")


def test_multitask_plan_keeps_the_order_and_finds_dependencies():
    from app.jarvis.multitask import plan

    p = plan("ALTRON, first research solar panels, then summarize it, open youtube and urgently check the weather")
    assert [t["text"] for t in p] == ["research solar panels", "summarize it", "open youtube", "urgently check the weather"]
    assert [t["id"] for t in p] == ["T1", "T2", "T3", "T4"]
    assert p[1]["depends_on"] == ["T1"] and p[1]["uses_result"]
    assert p[2]["depends_on"] == [] and p[3]["depends_on"] == []  # independent: they run at the same time
    assert p[3]["priority"] == "high" and p[0]["priority"] == "normal"
    q = plan("open notepad, after that flip a coin")
    assert q[1]["depends_on"] == ["T1"] and not q[1]["uses_result"]  # sequence only, no result needed
    assert len(plan("tell me about Tom and Jerry")) == 1


def test_multitask_passes_results_along_and_blocks_after_a_failure(client, db, fake_engines):
    u = make_user(client)
    fake_engines["local"].reply = "Solar panels turn sunlight into electricity."
    r = ask(client, u, "explain solar panels, then summarize it, flip a coin")
    assert [t["status"] for t in r["tasks"]] == ["done", "done", "done"]
    assert r["tasks"][1]["depends_on"] == ["T1"]
    second = [m for m in fake_engines["local"].calls if "summarize it" in m[-1]["content"]]
    assert second and second[0][-1]["content"].startswith("Result of task T1 (explain solar panels):\nSolar panels")
    assert r["reply"].startswith("All 3 tasks done: 2 in parallel, 1 in sequence")
    assert r["summary"] == {"done": 3, "failed": 0, "blocked": 0, "total": 3, "parallel": 2, "sequential": 1}
    assert r["tasks"][2]["verify"] == "Done by a built-in skill."
    assert r["tasks"][0]["verify"].startswith("AI answer")

    fake_engines["local"].fail = True
    r = ask(client, u, "explain solar panels then summarize it and flip a coin")
    assert [t["status"] for t in r["tasks"]] == ["failed", "blocked", "done"]
    assert "needs task T1" in r["tasks"][1]["reply"]
    assert r["reply"].startswith("1 of 3 tasks done") and "1 failed, 1 blocked" in r["reply"].splitlines()[0]


def test_hud(client, fake_engines):
    u = make_user(client)
    ask(client, u, "flip a coin")
    h = client.get("/api/jarvis/hud", headers=u["headers"]).json()
    assert 0 <= h["host"]["cpu"] <= 100 and h["host"]["mem"]["total"] > 0
    assert isinstance(h["host"]["drives"], list) and 0 <= h["host"]["swap"] <= 100
    assert all({"name", "percent", "total", "free"} <= set(d) for d in h["host"]["drives"])
    assert h["today"]["requests"] >= 1 and h["activity"][0]["intent"] == "coin"
    assert {"tasks", "engines", "monitors", "halt", "workers", "notifications"} <= set(h)
    assert h["engines"]["local"]["hosted"] is False and "setup" in h["engines"]["cloud"]
    assert client.get("/api/jarvis/hud").status_code == 401


def test_hud_explains_a_hosted_server_without_a_model(client, fake_engines, monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    u = make_user(client)
    h = client.get("/api/jarvis/hud", headers=u["headers"]).json()
    assert h["engines"]["local"]["hosted"] is True
    assert h["engines"]["cloud"]["ok"] is False and h["engines"]["cloud"]["setup"]


# ------------------------------------------------------------------ computer control (phase 5)
@pytest.fixture()
def pc(monkeypatch, tmp_path):
    """Computer control against temporary folders: flag on, the test client counted as this machine."""
    from app.config import settings
    from app.jarvis import computer

    dl, docs = tmp_path / "Downloads", tmp_path / "Documents"
    dl.mkdir()
    docs.mkdir()
    (docs / "Projects").mkdir()
    (docs / "Projects" / "resume-2026.pdf").write_bytes(b"%PDF")
    for name in ("photo.JPG", "report.pdf", "song.mp3", "setup.exe", "notes.txt", "weird.xyz", "half.crdownload"):
        (dl / name).write_bytes(b"x" * 10)
    (dl / "Images").mkdir()
    (dl / "Images" / "photo.JPG").write_bytes(b"old")  # name clash: the move must not overwrite it
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)
    monkeypatch.setattr(computer, "LOOPBACK", computer.LOOPBACK | {"testclient"})
    monkeypatch.setattr(computer, "roots", lambda: {"downloads": dl.resolve(), "documents": docs.resolve()})
    monkeypatch.setattr(computer, "UNDO_DIR", tmp_path / "undo")
    return {"dl": dl, "docs": docs, "computer": computer}


def test_computer_control_is_off_by_default_and_local_only(client, monkeypatch):
    from app.config import settings

    u = make_user(client)
    r = client.get("/api/jarvis/computer/status", headers=u["headers"]).json()
    assert r["enabled"] is False and "JARVIS_ALLOW_COMPUTER_CONTROL" in r["reason"]
    assert client.post("/api/jarvis/computer/organize/plan", headers=u["headers"]).status_code == 403
    monkeypatch.setattr(settings, "jarvis_allow_computer_control", True)  # on, but the caller is not this machine
    r = client.get("/api/jarvis/computer/files", headers=u["headers"])
    assert r.status_code == 403 and "own computer" in r.json()["detail"]


def test_computer_list_search_launch(client, pc, monkeypatch):
    u = make_user(client)
    h = u["headers"]
    files = client.get("/api/jarvis/computer/files?folder=downloads", headers=h).json()
    assert files["files"] == 7 and files["dirs"] == 1
    hits = client.get("/api/jarvis/computer/search?q=resume", headers=h).json()["results"]
    assert [x["path"] for x in hits] == [str(__import__("pathlib").Path("Projects/resume-2026.pdf"))]
    launched = []
    monkeypatch.setattr(pc["computer"].subprocess, "Popen", lambda args, **kw: launched.append(args))
    monkeypatch.setattr(pc["computer"].sys, "platform", "linux")
    assert client.post("/api/jarvis/computer/launch", headers=h, json={"app": "calculator"}).status_code == 200
    assert launched == [["gnome-calculator"]]
    assert client.post("/api/jarvis/computer/launch", headers=h, json={"app": "cmd"}).status_code == 400


def test_computer_close_program_is_gated_and_never_touches_windows_or_autopilot(client, pc, monkeypatch):
    computer = pc["computer"]
    for name in ("explorer.exe", "svchost.exe", "python.exe", "Code.exe", "lsass.exe", "notepad"):
        with pytest.raises(computer.ControlError) as err:
            computer.close_program(name)
        assert err.value.status in (403, 501)
    assert computer._closable_name("chrome.exe") and not computer._closable_name("EXPLORER.EXE")
    u = make_user(client)
    h = u["headers"]
    closed = []
    monkeypatch.setattr(computer, "close_program", lambda name: closed.append(name) or {"name": name, "closed": True,
                                                                                        "text": f"Closed {name}."})
    r = client.post("/api/jarvis/computer/close", headers=h, json={"name": "chrome.exe"})
    assert r.status_code == 200 and r.json()["closed"] is True and closed == ["chrome.exe"]
    assert client.post("/api/jarvis/computer/close", headers=h, json={"name": "rm -rf /"}).status_code == 422
    assert client.post("/api/jarvis/computer/close", headers=h, json={"name": "..\\x.exe"}).status_code == 422
    from app.config import settings

    monkeypatch.setattr(settings, "jarvis_allow_computer_control", False)
    assert client.post("/api/jarvis/computer/close", headers=h, json={"name": "chrome.exe"}).status_code == 403
    assert closed == ["chrome.exe"]


def test_diagnose_lists_closable_programs_without_protected_ones(pc):
    d = pc["computer"].diagnose()
    assert isinstance(d["closable"], list) and len(d["closable"]) <= 4
    assert all(pc["computer"]._closable_name(g["name"]) for g in d["closable"])


def test_computer_organize_preview_apply_undo(client, pc):
    u = make_user(client)
    h, dl = u["headers"], pc["dl"]
    plan = client.post("/api/jarvis/computer/organize/plan", headers=h).json()
    assert plan["count"] == 5 and plan["left_alone"] == 1  # weird.xyz stays; partial downloads are never touched
    assert plan["groups"] == {"Images": 1, "PDFs": 1, "Audio": 1, "Installers": 1, "Documents": 1}
    assert (dl / "report.pdf").exists()  # a preview moves nothing

    other = make_user(client, email="other@example.com")
    assert client.post(f"/api/jarvis/computer/organize/{plan['id']}/apply", headers=other["headers"]).status_code == 410
    out = client.post(f"/api/jarvis/computer/organize/{plan['id']}/apply", headers=h).json()
    assert out["moved"] == 5 and not out["failed"]
    assert (dl / "PDFs" / "report.pdf").exists() and (dl / "Images" / "photo (1).JPG").exists()
    assert (dl / "Images" / "photo.JPG").read_bytes() == b"old"  # never overwritten
    assert (dl / "half.crdownload").exists() and (dl / "weird.xyz").exists()
    assert client.post(f"/api/jarvis/computer/organize/{plan['id']}/apply", headers=h).status_code == 410  # once

    back = client.post(f"/api/jarvis/computer/organize/{plan['id']}/undo", headers=h).json()
    assert back["restored"] == 5 and (dl / "report.pdf").exists() and (dl / "photo.JPG").exists()
    assert not (dl / "PDFs").exists()  # folders the run created are removed again ...
    assert (dl / "Images" / "photo.JPG").exists()  # ... but a folder that was already there stays
    assert client.post(f"/api/jarvis/computer/organize/{plan['id']}/undo", headers=h).status_code == 404


async def test_computer_intents():
    assert (await actions.quick("organize my downloads"))["actions"] == [{"type": "organize", "folder": "downloads"}]
    assert (await actions.quick("show my documents"))["actions"] == [{"type": "list_files", "folder": "documents"}]
    assert (await actions.quick("find resume on my computer"))["actions"] == [{"type": "search_files", "q": "resume"}]
    assert (await actions.quick("delete my files"))["intent"] == "unsupported"
    assert (await actions.quick("search for cats"))["intent"] == "search"


class StreamLLM(FakeLLM):
    """Streams its reply in pieces; `break_after` raises mid-answer to exercise the reset + fallback path."""

    def __init__(self, *a, break_after=None, **kw):
        super().__init__(*a, **kw)
        self.break_after = break_after

    async def stream(self, messages, tools, on_delta, on_reset=None):
        self.calls.append(messages)
        for i, piece in enumerate(self.reply.split(" ")):
            if self.break_after is not None and i == self.break_after:
                raise RuntimeError("connection dropped")
            await on_delta(piece + " ")
        return LLMResult(content=self.reply, usage={"prompt_tokens": 10, "completion_tokens": 5}, model=self.model)


def _stream(client, u, text):
    import json

    r = client.post("/api/jarvis/ask/stream", headers=u["headers"], json={"text": text})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/x-ndjson")
    return [json.loads(line) for line in r.text.splitlines() if line.strip()]


def test_streamed_answer_arrives_token_by_token_and_matches_the_saved_reply(client, fake_engines):
    u = make_user(client)
    fake_engines["cloud"] = StreamLLM("openai", "gemini-2.5-flash", "Recursion is a function calling itself.")
    events = _stream(client, u, "explain recursion")
    deltas = [e["text"] for e in events if e["type"] == "delta"]
    assert len(deltas) == 6 and "".join(deltas).strip() == "Recursion is a function calling itself."
    done = events[-1]
    assert done["type"] == "done" and done["result"]["reply"] == "Recursion is a function calling itself."
    assert done["result"]["trace"]["engine"] == "cloud"


def test_stream_resets_and_falls_back_when_the_engine_drops_mid_answer(client, fake_engines):
    u = make_user(client)
    fake_engines["cloud"] = StreamLLM("openai", "gemini-2.5-flash", "this answer will break", break_after=2)
    events = _stream(client, u, "explain closures")
    kinds = [e["type"] for e in events]
    assert kinds[:3] == ["delta", "delta", "reset"]  # partial cloud text, then cleared
    assert events[-1]["result"]["reply"] == "local answer" and events[-1]["result"]["trace"]["engine"] == "local"


def test_instant_skills_stream_as_a_single_done(client):
    u = make_user(client)
    events = _stream(client, u, "what is 12 * 7 + 1")
    assert [e["type"] for e in events] == ["done"] and events[0]["result"]["reply"].endswith("= 85")


# ------------------------------------------------------------------ conversation modes, personalization, greeting
def test_style_and_language_modes_by_voice_and_in_the_prompt(client, fake_engines):
    u = make_user(client)
    r = ask(client, u, "Jarvis, switch to quick mode")
    assert r["intent"] == "settings" and r["actions"] == [{"type": "prefs", "patch": {"style": "quick"}}]
    r = ask(client, u, "speak in Hindi")
    assert r["actions"][0]["patch"] == {"reply_lang": "hi"} and r["trace"]["engine"] == "builtin"
    voice = client.get("/api/jarvis/settings", headers=u["headers"]).json()["voice"]
    assert voice["style"] == "quick" and voice["reply_lang"] == "hi"
    ask(client, u, "explain black holes")
    prompt = fake_engines["local"].calls[-1][0]["content"]
    assert "quick responses" in prompt and "Always reply in Hindi" in prompt
    assert ask(client, u, "hinglish mode")["actions"][0]["patch"] == {"reply_lang": "hinglish"}
    assert ask(client, u, "detailed mode")["actions"][0]["patch"] == {"style": "detailed"}
    ask(client, u, "explain black holes")
    prompt = fake_engines["local"].calls[-1][0]["content"]
    assert "detailed explanations" in prompt and "Always reply in Hinglish" in prompt
    # ordinary sentences that mention a mode are still questions for the model
    assert ask(client, u, "what is airplane mode on a phone")["intent"] != "settings"


def test_personalization_off_stops_saving_and_using_memories(client, db, fake_engines):
    from app.models import Memory

    u = make_user(client)
    ask(client, u, "remember that my favourite colour is green")
    voice = client.get("/api/jarvis/settings", headers=u["headers"]).json()["voice"]
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"voice": {**voice, "personalize": False}})
    assert r.json()["voice"]["personalize"] is False
    r = ask(client, u, "remember that my car is red")
    assert r["intent"] == "memory_off" and "Personalization is off" in r["reply"]
    assert db.query(Memory).filter(Memory.user_id == u["user"]["id"]).count() == 1
    ask(client, u, "what should I wear today")
    assert "favourite colour" not in fake_engines["local"].calls[-1][0]["content"]
    # what is already saved stays visible and can still be deleted
    assert "green" in ask(client, u, "what do you remember about me")["reply"]
    assert ask(client, u, "forget colour")["intent"] == "memory_forget"


def test_autonomy_and_greeting_settings_are_validated(client):
    u = make_user(client)
    voice = client.get("/api/jarvis/settings", headers=u["headers"]).json()["voice"]
    assert voice["autonomy"] == 2 and voice["greet"] is True and voice["style"] == "normal"
    ok = client.put("/api/jarvis/settings", headers=u["headers"], json={"voice": {**voice, "autonomy": 1, "greet": False}})
    assert ok.json()["voice"]["autonomy"] == 1 and ok.json()["voice"]["greet"] is False
    assert voice["sensitivity"] == "normal" and voice["noise_cancel"] and voice["interrupt"]
    assert voice["wake_match"] == "similar"
    ok = client.put("/api/jarvis/settings", headers=u["headers"],
                    json={"voice": {**voice, "sensitivity": "ultra", "interrupt": False, "wake_match": "exact"}})
    assert ok.json()["voice"]["sensitivity"] == "ultra" and ok.json()["voice"]["wake_match"] == "exact"
    for bad in ({"autonomy": 4}, {"style": "sarcastic"}, {"reply_lang": "fr"}, {"sensitivity": "max"},
                {"wake_match": "any"}):
        assert client.put("/api/jarvis/settings", headers=u["headers"], json={"voice": {**voice, **bad}}).status_code == 422


def _report(fails=(), warns=0, total=12):
    checks = [{"check": n, "status": "fail", "detail": "", "fix": "x"} for n in fails]
    checks += [{"check": f"opt{i}", "status": "warn", "detail": "", "fix": ""} for i in range(warns)]
    return {"sections": [{"title": "All", "checks": checks}], "total": total, "fail": len(fails), "warn": warns}


def test_greeting_reports_only_what_was_checked(client, monkeypatch):
    from app.jarvis import brain
    from app.ultron import boot

    text = brain.greeting(330, _report())
    assert ", Sir. JARVIS is online." in text and "all 12 systems" in text and text.endswith("do today?")
    text = brain.greeting(330, _report(warns=3))
    assert "core systems are working, and 3 optional items" in text
    text = brain.greeting(330, _report(fails=["Cloud engine", "Internet", "Database"]), {"title": "Gym", "time": "18:00"})
    assert "Cloud engine and Internet and 1 more need attention" in text and "Your next task is Gym at 18:00." in text
    assert "they are working" not in text and "core systems are working" not in text

    async def fake(db, user, host):
        return _report(fails=["Cloud engine"])

    monkeypatch.setattr(boot, "diagnostics", fake)
    u = make_user(client)
    r = client.get("/api/jarvis/greeting", headers=u["headers"])
    assert r.status_code == 200 and "Cloud engine needs attention" in r.json()["text"]
    assert r.json()["report"]["fail"] == 1


def test_insights_are_computed_from_real_records(client, db, fake_engines):
    from app.models import Approval, Notification

    u = make_user(client)
    h = u["headers"]
    empty = client.get("/api/jarvis/insights", headers=h).json()
    assert empty["kpis"]["health"] is None and empty["kpis"]["approval_rate"] is None  # no data: no made-up numbers
    assert len(empty["daily"]) == 30 and all(d["requests"] == 0 for d in empty["daily"])

    ask(client, u, "flip a coin")
    ask(client, u, "remind me to stretch in 10 minutes")
    fake_engines["local"].fail = True
    ask(client, u, "write a poem about rain")  # fails: no working engine
    uid = u["user"]["id"]
    db.add_all([
        Approval(user_id=uid, tool="send_email", agent="email", reason="Reply to Priya", status="pending"),
        Approval(user_id=uid, tool="publish_post", agent="social", status="approved"),
        Approval(user_id=uid, tool="delete_file", agent="files", status="rejected"),
        Notification(user_id=uid, kind="job.failed", title="Backup job failed", body="disk full"),
    ])
    db.commit()

    r = client.get("/api/jarvis/insights", headers=h).json()
    k = r["kpis"]
    assert k["requests_today"] == 3 and r["daily"][-1]["requests"] == 3 and r["daily"][-1]["errors"] == 1
    assert k["health"] == 66.7 and k["approval_rate"] == 50.0 and k["approvals_decided"] == 2
    paths = {p["id"]: p["count"] for p in r["routing"]["paths"]}
    assert paths["builtin"] == 2 and paths["none"] == 1 and r["routing"]["total"] == 3
    agents = {a["id"]: a for a in r["agents"]}
    assert agents["tasks"]["requests"] == 1 and agents["core"]["requests"] == 3
    assert agents["voice"]["requests"] is None and agents["voice"]["status"] == "browser"
    assert agents["coding"]["status"] == "idle"
    assert r["approvals"]["pending"] == 1 and r["approvals"]["items"][0]["tool"] == "send_email"
    assert any(a["title"] == "Backup job failed" and a["level"] == "bad" for a in r["alerts"])
    assert r["memory"]["open_tasks"] == 1  # the reminder
    assert r["activity"][0]["query"] == "write a poem about rain" and r["activity"][0]["ok"] is False


def test_vision_history_is_opt_in(client):
    u = make_user(client)
    s = client.get("/api/jarvis/settings", headers=u["headers"]).json()
    assert s["vision"]["keep_history"] is False  # nothing is kept unless the user turns it on
    r = client.put("/api/jarvis/settings", headers=u["headers"], json={"vision": {**s["vision"], "keep_history": True}})
    assert r.status_code == 200 and r.json()["vision"]["keep_history"] is True


# ------------------------------------------------------------------ master brain: model tiers + decision record
def test_brain_picks_a_model_tier_per_task(monkeypatch):
    from app.config import settings
    from app.jarvis import mind

    assert mind.tier_for("hi there", "general", False) == "fast"
    assert mind.tier_for("fix this python function", "code", False) == "coding"
    assert mind.tier_for("compare these two plans", "general", True) == "reasoning"
    assert mind.tier_for("research solid state batteries", "general", False) == "research"
    assert mind.model_for("reasoning") == ""  # not configured: the main model answers
    monkeypatch.setattr(settings, "jarvis_model_reasoning", "big-model")
    assert mind.model_for("reasoning") == "big-model"
    assert {t["tier"] for t in mind.tier_table()} >= {"fast", "reasoning", "coding", "research"}


def test_every_answer_carries_an_honest_decision_record(client, db, fake_engines):
    u = make_user(client)
    r = ask(client, u, "what time is it")
    b = r["brain"]
    assert [s["id"] for s in b["steps"]] == [
        "understand", "context", "memory", "complexity", "model", "strategy", "agents", "execute", "verify", "explain",
    ]
    assert b["tier"] == "skill" and b["verified"] == "verified"
    assert ask(client, u, "open calculator")["brain"]["verified"] == "prepared"  # runs on the device, not claimed

    fake_engines["local"].reply = "Python is a programming language."
    b = ask(client, u, "write a python function that reverses a string")["brain"]
    assert b["tier"] == "coding" and b["agent"] == "coding" and b["verified"] == "unchecked"
    assert b["model"] == "llama3.2"

    fake_engines["local"] = None  # no engine at all: the record says it failed, never "done"
    b = ask(client, u, "compose a haiku about autumn leaves")["brain"]
    assert b["verified"] == "failed" and next(s for s in b["steps"] if s["id"] == "model")["state"] == "fail"


def test_multi_task_plans_report_a_plan_decision(client, db, fake_engines):
    u = make_user(client)
    fake_engines["local"].fail = True
    b = ask(client, u, "flip a coin and write a poem about rain")["brain"]
    assert b["complexity"] == "multi-step" and b["verified"] == "partial"
    assert "1 of 2 tasks finished, 1 failed" in b["verify_note"]


def test_the_tier_model_reaches_the_cloud_engine(monkeypatch):
    from app.jarvis import engines as eng

    seen = []
    monkeypatch.setattr(eng, "cloud_provider", lambda model="": seen.append(model) or None)
    monkeypatch.setattr(eng, "local_provider", lambda model="": None)
    import asyncio

    asyncio.run(eng.answer([{"role": "user", "content": "x"}], "cloud_first", cloud_model="big-model"))
    assert seen and seen[0] == "big-model"


# ------------------------------------------------------------------ start-up briefing + safe auto-recovery
class _FakeWorker:
    def __init__(self, starts=True):
        self.starts, self._task, self.calls = starts, None, []

    async def stop(self):
        self.calls.append("stop")

    async def start(self):
        import asyncio

        self.calls.append("start")
        if self.starts:
            self._task = asyncio.get_running_loop().create_future()  # pending = alive


def _boot_fakes(monkeypatch, workers, objs, admin=True, halted=False):
    from app.jarvis import engines as eng
    from app.jarvis import startup
    from app.services import control

    monkeypatch.setattr(control, "workers", lambda: workers)
    monkeypatch.setattr(control, "is_halted", lambda: halted)
    monkeypatch.setattr(control, "breakers", lambda: [])
    monkeypatch.setattr(startup, "_workers", lambda: objs)
    monkeypatch.setattr(startup, "has", lambda user, perm: admin)
    monkeypatch.setattr(eng, "local_models", lambda force=False: ([{"name": "qwen"}], ""))


def test_startup_restarts_a_stalled_service_and_checks_it(client, db, monkeypatch):
    import asyncio

    from app.jarvis import startup
    from app.models import User

    u = make_user(client)
    user = db.get(User, u["user"]["id"])
    good, bad = _FakeWorker(), _FakeWorker(starts=False)
    _boot_fakes(monkeypatch, [
        {"name": "jobs", "label": "Background task queue", "state": "stalled"},
        {"name": "social", "label": "Social media publisher", "state": "stalled"},
        {"name": "jarvis", "label": "JARVIS monitors", "state": "running"},
    ], {"jobs": good, "social": bad})

    fixes = asyncio.run(startup.recover(db, user))
    by = {f["issue"]: f for f in fixes}
    assert by["Background task queue stopped responding"]["result"] == "fixed" and good.calls == ["stop", "start"]
    assert by["Social media publisher stopped responding"]["result"] == "not_fixed"  # never claimed when it didn't hold

    _boot_fakes(monkeypatch, [{"name": "jobs", "label": "Background task queue", "state": "stalled"}],
                {"jobs": _FakeWorker()}, admin=False, halted=False)
    assert asyncio.run(startup.recover(db, user))[0]["result"] == "needs_you"  # only admins restart shared services

    _boot_fakes(monkeypatch, [], {}, halted=True)
    stop = asyncio.run(startup.recover(db, user))[0]
    assert stop["issue"] == "Emergency stop is on" and stop["result"] == "needs_you"  # never lifted automatically


def test_startup_briefing_speaks_good_news_pc_health_fixes_and_needs(client, monkeypatch):
    from app.jarvis import startup
    from app.ultron import boot

    async def fake_diag(db, user, host):
        r = _report(fails=["Gmail"])
        r["sections"][0]["checks"] += [{"check": "Internet", "status": "ok", "detail": "", "fix": ""},
                                       {"check": "Cloud engine", "status": "ok", "detail": "", "fix": ""}]
        return r

    async def fake_pc(host):
        return {"available": True, "reason": "", "good": ["memory 40% used"],
                "issues": [{"level": "high", "title": "System drive almost full", "text": "C: is 95% full.",
                            "kind": "fact"}]}

    async def fake_recover(db, user):
        return [{"issue": "Workflow scheduler stopped responding", "action": "Restarted it", "result": "fixed",
                 "detail": "", "link": ""}]

    monkeypatch.setattr(boot, "diagnostics", fake_diag)
    monkeypatch.setattr(startup, "pc_health", fake_pc)
    monkeypatch.setattr(startup, "recover", fake_recover)
    u = make_user(client)
    r = client.post("/api/jarvis/startup", headers=u["headers"])
    assert r.status_code == 200
    t = r.json()["text"]
    assert t.startswith(("Good", "Hello")) and ", Test. Welcome back. JARVIS is online and at your service." in t
    assert r.json()["opening"] in t and r.json()["body"] in t and r.json()["name"] == "Test"
    assert "Working well: the internet and the cloud AI model." in t
    assert "On your PC I found 1 thing to look at; memory 40% used is fine." in t
    assert "System drive almost full: C: is 95% full." in t
    assert "I fixed workflow scheduler stopped responding (restarted it)." in t
    assert "To work at full power I need your help with this. Gmail: x." in t
    assert t.endswith("What would you like me to do?") and r.json()["requirements"][0]["check"] == "Gmail"
    assert client.post("/api/jarvis/startup").status_code == 401


def test_jarvis_asks_for_a_missing_name_and_remembers_the_answer(client, db, monkeypatch):
    from app.jarvis import startup
    from app.models import User
    from app.ultron import boot

    async def fake_diag(db, user, host):
        return _report(warns=2)

    async def fake_pc(host):
        return {"available": False, "reason": "busy", "good": [], "issues": []}

    async def no_fixes(db, user):
        return []

    monkeypatch.setattr(boot, "diagnostics", fake_diag)
    monkeypatch.setattr(startup, "pc_health", fake_pc)
    monkeypatch.setattr(startup, "recover", no_fixes)
    u = make_user(client)
    row = db.get(User, u["user"]["id"])
    row.name = ""
    db.commit()
    r = client.post("/api/jarvis/startup", headers=u["headers"]).json()
    assert r["ask_name"] is True and r["body"].endswith("what should I call you? Just say your name.")
    assert "2 optional features are not set up yet, such as opt0 and opt1" in r["body"]
    assert ask(client, u, "open youtube")["intent"] == "open_url"  # a command is never taken as a name
    reply = ask(client, u, "Aamir")
    assert reply["intent"] == "set_name" and reply["reply"].startswith("Nice to meet you, Aamir.")
    db.expire_all()
    assert db.get(User, u["user"]["id"]).name == "Aamir"
    assert ask(client, u, "Aamir")["intent"] != "set_name"  # only right after asking
    assert ask(client, u, "call me Tony Stark")["reply"].startswith("Nice to meet you, Tony.")


def test_computer_organize_the_desktop(client, pc):
    h = make_user(client)["headers"]
    r = client.post("/api/jarvis/computer/organize/plan?folder=desktop", headers=h)
    assert r.status_code in (200, 404)
    assert client.post("/api/jarvis/computer/organize/plan?folder=documents", headers=h).status_code == 422


@pytest.mark.asyncio
async def test_play_opens_the_first_video_or_the_results(monkeypatch):
    async def found(q):
        return "dQw4w9WgXcQ" if q == "lo-fi" else ""

    monkeypatch.setattr(actions, "first_video", found)
    r = await actions.quick("play lo-fi")
    assert r["actions"][0]["url"].endswith("watch?v=dQw4w9WgXcQ") and r["reply"].startswith("Playing")
    r = await actions.quick("play music")
    assert "results?search_query=music+mix" in r["actions"][0]["url"] and "Pick" in r["reply"]
    assert (await actions.quick("organize my desktop"))["actions"] == [{"type": "organize", "folder": "desktop"}]
