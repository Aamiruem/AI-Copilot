"""AI Autopilot: pipeline (demo + scripted model), self-healing, permissions, workspace safety, preview, router."""
import asyncio
import io
import re
import zipfile

import pytest

from app.autopilot import engine, router as ap_router, runner
from app.llm import LLMError, LLMResult
from app.models import AutopilotProject, User
from conftest import make_user, wait_for

DONE = {"completed", "failed", "needs_input", "stopped"}


def _role(db, user, role):
    u = db.get(User, user["user"]["id"])
    u.role = role
    db.commit()


def _wait(client, h, pid, statuses=DONE, timeout=90):
    def check():
        r = client.get(f"/api/autopilot/projects/{pid}", headers=h).json()
        return r if r["status"] in statuses and not r["running"] else None

    return wait_for(check, timeout=timeout, interval=0.2)


def _create(client, h, requirement, **kw):
    r = client.post("/api/autopilot/projects", headers=h, json={"requirement": requirement, **kw})
    assert r.status_code == 201, r.text
    return r.json()


# ----------------------------------------------------------------- demo mode, end to end
def test_demo_pipeline_builds_and_really_tests_a_fastapi_project(client, db):
    u = make_user(client)
    _role(db, u, "developer")  # may run commands
    h = u["headers"]
    p = _create(client, h, "A REST API backend for a todo list, with items you can create, update and delete")
    done = _wait(client, h, p["id"])
    assert done["status"] == "completed", done
    assert done["stack"] == "python-fastapi" and done["progress"] == 100
    assert done["verified"].startswith("Verified: tests passed")  # pytest really ran
    paths = {f["path"] for f in client.get(f"/api/autopilot/projects/{p['id']}/files", headers=h).json()}
    assert {"app/main.py", "tests/test_main.py", "requirements.txt", "README.md", "Dockerfile", "DEPLOY.md",
            ".gitignore"} <= paths
    assert done["checkpoints"] and done["checkpoints"][0]["label"].startswith("Autopilot build")
    events = client.get(f"/api/autopilot/projects/{p['id']}/events", headers=h).json()
    text = " ".join(e["message"] for e in events)
    assert "Demo mode" in text and "python -m pytest" in text
    ov = client.get("/api/autopilot/overview", headers=h).json()
    assert ov["counts"]["completed"] >= 1 and ov["model"]["available"] is False and ov["can_exec"] is True
    assert len(ov["agents"]) == 16


def test_user_without_exec_permission_gets_static_checks_only(client):
    u = make_user(client)
    h = u["headers"]
    p = _create(client, h, "A landing page website for a bakery with a contact form")
    done = _wait(client, h, p["id"])
    assert done["status"] == "completed" and done["stack"] == "static-web"
    assert "static checks" in done["verified"] and "autopilot.exec" in done["verified"]
    r = client.post(f"/api/autopilot/projects/{p['id']}/exec", headers=h, json={"command": "python --version"})
    assert r.status_code == 403


def test_preview_is_signed_and_sandboxed(client):
    h = make_user(client)["headers"]
    p = _create(client, h, "Portfolio website for a photographer")
    _wait(client, h, p["id"])
    url = client.get(f"/api/autopilot/projects/{p['id']}/preview-url", headers=h).json()["path"]
    r = client.get(url)  # no auth header: the token is the credential
    assert r.status_code == 200 and "<!doctype html>" in r.text.lower()
    assert "sandbox" in r.headers["content-security-policy"]
    assert "frame-ancestors" in r.headers["content-security-policy"] and "x-frame-options" not in r.headers
    assert client.get("/health").headers["x-frame-options"] == "DENY"  # everything else stays unframable
    css = client.get(url.replace("index.html", "styles.css"))
    assert css.status_code == 200 and "text/css" in css.headers["content-type"]
    forged = re.sub(r"/preview/([^/]+)/(\d+)\.[^/]+/", r"/preview/\1/\2.AAAAAAAAAAAAAAAAAAAAAAAA/", url)
    assert client.get(forged).status_code == 403
    assert client.get(url.replace("index.html", "../../../../etc/passwd")).status_code in (403, 404)


# ----------------------------------------------------------------- scripted model: questions, build, self-heal
class FakeProvider:
    name, model, available = "fake", "fake-coder", True

    def __init__(self):
        self.prompts = []
        self.active = self.peak = 0  # file drafts in flight at once (the builder works in parallel waves)
        self.busy = {"extra.py": 2}  # 429s before the model answers for this file (both router tries fail once)

    async def complete(self, messages, tools=None):
        prompt = messages[-1]["content"]
        self.prompts.append(prompt)
        if prompt.startswith("Analyse this software project"):
            return LLMResult(content='{"name": "Slugger", "summary": "A CLI that makes slugs.", "category": "automation",'
                                     ' "features": ["Make URL slugs"], "questions": [{"q": "Python version?", '
                                     '"why": "syntax"}], "assumptions": []}', usage={"prompt_tokens": 10,
                                                                                     "completion_tokens": 5})
        if prompt.startswith("Plan this project"):
            return LLMResult(content='{"stack": "python-cli", "stack_reason": "A script.", "files": [{"path": "extra.py",'
                                     ' "purpose": "Helpers"}]}')
        if "USER REQUEST:" in prompt:
            return LLMResult(content="### FILE: extra.py\n```python\ndef helper():\n    return 2\n```\nReturns 2 now.")
        if "FAILS VERIFICATION" in prompt:
            return LLMResult(content="### FILE: extra.py\n```python\ndef helper():\n    return 1\n```\nFixed the syntax.")
        m = re.search(r"final content of `([^`]+)`", prompt)
        if m and self.busy.get(m.group(1), 0) > 0:
            self.busy[m.group(1)] -= 1
            raise LLMError('HTTP 429: quota exceeded, "retryDelay": "1s"')
        if m:
            self.active += 1
            self.peak = max(self.peak, self.active)
            await asyncio.sleep(0.05)
            self.active -= 1
        if m and m.group(1) == "extra.py":
            return LLMResult(content="```python\ndef helper(:\n    return 1\n```")  # broken on purpose
        starter = re.search(r"STARTER VERSION OF [^\n]+\n```\n(.*?)```", prompt, re.S)
        return LLMResult(content=f"```\n{starter.group(1) if starter else 'x = 1'}\n```")


@pytest.fixture()
def fake_model(monkeypatch):
    fake = FakeProvider()

    async def listing():
        return {"provider": "openai", "default": "fake-coder",
                "models": [{"id": "fake-coder", "source": "default", "kind": "custom"}]}

    monkeypatch.setattr(ap_router.chat_models, "listing", listing)
    monkeypatch.setattr(ap_router, "get_provider", lambda model=None: fake)
    monkeypatch.setattr(engine, "retry_delay", lambda exc, default=20.0: 0.05)
    return fake


def test_model_run_asks_questions_builds_and_fixes_its_own_error(client, db, fake_model):
    u = make_user(client)
    _role(db, u, "admin")
    h = u["headers"]
    p = _create(client, h, "A command line tool that turns titles into URL slugs")
    paused = _wait(client, h, p["id"])
    assert paused["status"] == "needs_input" and paused["questions"][0]["q"] == "Python version?"
    assert paused["name"] == "Slugger"  # an auto-generated name gives way to the analyst's product name
    client.post(f"/api/autopilot/projects/{p['id']}/answers", headers=h, json={"answers": {"q1": "3.12"}})
    done = _wait(client, h, p["id"], statuses={"completed", "failed"})
    assert done["status"] == "completed", done
    assert done["verified"].startswith("Verified: tests passed")
    fixed = client.get(f"/api/autopilot/projects/{p['id']}/file", headers=h, params={"path": "extra.py"}).json()
    assert "def helper():" in fixed["content"]
    events = " ".join(e["message"] for e in client.get(f"/api/autopilot/projects/{p['id']}/events", headers=h).json())
    assert "Rewrote extra.py" in events and "fake-coder" in events
    assert any("Python version?" in pr and "3.12" in pr for pr in fake_model.prompts)  # answers reach the architect
    assert fake_model.peak >= 2 and "at the same time" in events  # files were drafted in parallel
    assert "trying extra.py again" in events and fake_model.busy["extra.py"] == 0  # a 429 waits and retries
    r = client.get("/api/autopilot/router", headers=h).json()
    assert r["tasks"][0]["model"] == "fake-coder" and r["stats"][0]["calls"] >= 5
    edit = client.post(f"/api/autopilot/projects/{p['id']}/ai-edit", headers=h, json={"message": "Fix the helper"})
    assert edit.status_code == 200 and edit.json()["changed"] == ["extra.py"]


def test_demo_mode_has_no_ai_edit_and_router_refuses_unknown_models(client):
    h = make_user(client)["headers"]
    p = _create(client, h, "A CLI script that renames files", start=False)
    assert client.post(f"/api/autopilot/projects/{p['id']}/ai-edit", headers=h,
                       json={"message": "add a flag"}).status_code == 409
    assert client.put("/api/autopilot/router", headers=h, json={"routes": {"coding": "gpt-imaginary"}}).status_code == 400
    assert client.get("/api/autopilot/router", headers=h).json()["note"]


# ----------------------------------------------------------------- workspace, ownership, import/export, versions
def test_workspace_files_ownership_and_versions(client):
    owner, other = make_user(client), make_user(client)
    h = owner["headers"]
    p = _create(client, h, "Static site for a gym", start=False)
    pid = p["id"]
    assert client.put(f"/api/autopilot/projects/{pid}/file", headers=h,
                      json={"path": "index.html", "content": "<h1>v1</h1>"}).status_code == 200
    for bad in ("../escape.txt", "/etc/x", "node_modules/a.js"):
        assert client.put(f"/api/autopilot/projects/{pid}/file", headers=h,
                          json={"path": bad, "content": "x"}).status_code == 400
    assert client.get(f"/api/autopilot/projects/{pid}", headers=other["headers"]).status_code == 404
    assert client.get(f"/api/autopilot/projects/{pid}/file", headers=other["headers"],
                      params={"path": "index.html"}).status_code == 404
    cp = client.post(f"/api/autopilot/projects/{pid}/checkpoints", headers=h, json={"label": "v1"}).json()
    client.put(f"/api/autopilot/projects/{pid}/file", headers=h, json={"path": "index.html", "content": "<h1>v2</h1>"})
    assert client.post(f"/api/autopilot/projects/{pid}/checkpoints/{cp['id']}/restore", headers=h).status_code == 200
    got = client.get(f"/api/autopilot/projects/{pid}/file", headers=h, params={"path": "index.html"}).json()
    assert got["content"] == "<h1>v1</h1>"
    z = zipfile.ZipFile(io.BytesIO(client.get(f"/api/autopilot/projects/{pid}/export", headers=h).content))
    assert z.namelist() == ["index.html"]
    dup = client.post(f"/api/autopilot/projects/{pid}/duplicate", headers=h).json()
    assert dup["name"].endswith("(copy)")
    assert client.post(f"/api/autopilot/projects/{pid}/archive", headers=h, json={"archived": True}).json()["archived"]
    assert pid in {x["id"] for x in client.get("/api/autopilot/projects?archived=true", headers=h).json()}
    assert client.delete(f"/api/autopilot/projects/{pid}", headers=h).status_code == 204
    assert client.get(f"/api/autopilot/projects/{pid}", headers=h).status_code == 404


def test_import_zip_strips_top_folder_and_blocks_zip_slip(client):
    h = make_user(client)["headers"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("repo-main/package.json", '{"name": "x", "dependencies": {"express": "^4"}}')
        z.writestr("repo-main/server.js", "const express = require('express')\n")
        z.writestr("repo-main/node_modules/big/index.js", "x")
        z.writestr("repo-main/../../evil.txt", "pwned")
    r = client.post("/api/autopilot/projects/import", headers=h,
                    files={"file": ("repo-main.zip", buf.getvalue(), "application/zip")})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["stack"] == "node-express"
    paths = {f["path"] for f in client.get(f"/api/autopilot/projects/{p['id']}/files", headers=h).json()}
    assert paths == {"package.json", "server.js"}
    bad = client.post("/api/autopilot/projects/import", headers=h, files={"file": ("x.zip", b"not a zip", "application/zip")})
    assert bad.status_code == 400


def test_requirements_upload_extracts_text(client):
    h = make_user(client)["headers"]
    r = client.post("/api/autopilot/requirements/extract", headers=h,
                    files={"file": ("brief.md", b"# Shop\nAn online shop with a cart.", "text/markdown")})
    assert r.status_code == 200 and "online shop" in r.json()["text"]
    assert client.post("/api/autopilot/requirements/extract", headers=h,
                       files={"file": ("x.exe", b"MZ", "application/octet-stream")}).status_code == 400


# ----------------------------------------------------------------- runner policy
@pytest.mark.parametrize("cmd", ["rm -rf /", "bash -c ls", "python a.py && rm x", "pip uninstall fastapi",
                                 "pip install --target /tmp x", "npm exec evil", "curl http://x"])
def test_runner_refuses_commands_outside_the_allowlist(cmd):
    with pytest.raises(runner.CommandError):
        runner.build_argv(cmd)


def test_runner_installs_only_into_the_project(tmp_path):
    argv = runner.build_argv("pip install requests")
    assert argv[-1] == "requests"
    assert argv[argv.index("--target") + 1] == ".deps"
    res = runner.run(tmp_path, "python -c \"import os; print(os.environ.get('JWT_SECRET', 'no-secret'))\"")
    assert res["ok"] and res["output"].strip() == "no-secret"  # the server's secrets never reach the program


def test_static_check_finds_syntax_errors_missing_deps_and_broken_links(tmp_path):
    (tmp_path / "a.py").write_text("def f(:\n", encoding="utf-8")
    (tmp_path / "b.py").write_text("import requests\nimport os\n", encoding="utf-8")
    (tmp_path / "index.html").write_text('<link href="missing.css"><script src="app.js"></script>', encoding="utf-8")
    (tmp_path / "app.js").write_text("console.log(1)\n", encoding="utf-8")
    res = runner.static_check(tmp_path)
    msgs = " | ".join(e["message"] for e in res["errors"])
    assert "Syntax error" in msgs and "missing.css" in msgs and "app.js" not in msgs
    assert any("requests" in w["message"] for w in res["warnings"])


def test_interrupted_runs_become_resumable(db):
    u = db.query(User).first()
    p = AutopilotProject(user_id=u.id, name="Interrupted", folder="interrupted-x", status="building", phase="build")
    db.add(p)
    db.commit()
    assert engine.recover_interrupted(db) >= 1
    db.refresh(p)
    assert p.status == "stopped" and p.phase == "build"


@pytest.mark.parametrize("text,name", [
    ("A landing page website for a coffee shop with a menu, opening hours and a contact form",
     "Coffee Shop Landing Page Website"),
    ("A REST API for a library: books, members and loans", "Library REST API"),
    ("Build me a React dashboard to track daily habits", "React Dashboard"),
    ("", "New Project"),
])
def test_auto_names_read_like_product_names(text, name):
    assert engine.nice_name(text) == name


def test_category_features_and_agents_are_guessed_sensibly():
    coffee = "A landing page website for a coffee shop with a menu, opening hours and a contact form"
    assert engine.guess_category(coffee) != "e-commerce"
    assert engine.guess_category("An online store for candles with a cart and checkout") == "e-commerce"
    assert engine.guess_features(coffee) == ["Menu", "Opening hours", "Contact form"]
    assert engine.agent_for("app.js") == "frontend" and engine.agent_for("server.js") == "backend"


@pytest.mark.parametrize(("a", "b", "same"), [
    ("styles.css", "style.css", True),
    ("README.md", "readme.md", True),
    ("app/main.py", "app/mains.py", True),
    ("app/main.py", "main.py", False),
    ("styles.css", "styles.js", False),
    ("app.js", "api.js", False),
])
def test_planned_files_reuse_the_starter_names(a, b, same):
    assert engine.same_file(a, b) is same


def test_static_web_aliases_point_at_the_starter_files():
    for alias, target in engine.STARTER_ALIASES["static-web"].items():
        assert target in engine.templates.TEMPLATES["static-web"], alias
    assert engine.STARTER_ALIASES["react-vite"]["src/index.jsx"] in engine.templates.TEMPLATES["react-vite"]


def test_missing_packages_are_told_apart_from_broken_local_imports(tmp_path):
    (tmp_path / "app").mkdir()
    (tmp_path / "helpers.py").write_text("x = 1\n")
    res = {"errors": ["E   ImportError: email-validator is not installed, run `pip install 'pydantic[email]'`",
                      "ModuleNotFoundError: No module named 'app.crud'",
                      "ModuleNotFoundError: No module named 'helpers'",
                      "ModuleNotFoundError: No module named 'sqlalchemy.orm'"]}
    assert engine.missing_packages(tmp_path, res) == ["email-validator", "sqlalchemy.orm"]
    assert engine.missing_packages(tmp_path, {"errors": ["AssertionError: 1 != 2"]}) == []


def test_retry_delay_follows_the_provider_hint():
    assert engine.retry_delay(LLMError('HTTP 429 ... "retryDelay": "37s"')) == 37
    assert engine.retry_delay(LLMError("LLM: gemini is failing repeatedly; paused for 41s before trying again.")) == 41
    assert engine.retry_delay(LLMError("retryDelay: 900s")) == 60  # capped
    assert engine.retry_delay(LLMError("HTTP 503 overloaded")) == 20


def test_chosen_design_style_is_used_and_unknown_styles_are_refused(client):
    h = make_user(client)["headers"]
    bad = client.post("/api/autopilot/projects", headers=h,
                      json={"requirement": "A bakery website", "start": False, "settings": {"design_style": "Neon"}})
    assert bad.status_code == 400
    p = _create(client, h, "A landing page website for a bakery", settings={"design_style": "Minimalist"})
    done = _wait(client, h, p["id"])
    design = done["plan"]["design"]
    assert design["style"] == "Minimalist" and design["palette"]["background"] == "#ffffff"
    assert done["settings"]["design_style"] == "Minimalist"
    ov = client.get("/api/autopilot/overview", headers=h).json()
    assert "Minimalist" in ov["style_palettes"]


def test_router_analytics_and_insights_come_from_recorded_calls(client, db):
    from app.models import AutopilotModelCall

    u = make_user(client)
    h = u["headers"]
    uid = u["user"]["id"]
    for i in range(6):
        db.add(AutopilotModelCall(user_id=uid, task="coding", model="m-a", ok=i != 0, latency_ms=1000 * (i + 1),
                                  tokens_in=100, tokens_out=50, cost=0.001,
                                  error="" if i else "429 Too Many Requests"))
    db.add(AutopilotModelCall(user_id=uid, task="docs", model="m-b", ok=True, latency_ms=500, tokens_in=10, tokens_out=5))
    db.commit()
    r = client.get("/api/autopilot/router?days=7", headers=h).json()
    a = r["analytics"]
    assert a["days"] == 7 and len(a["series"]) == 7 and sum(d["calls"] for d in a["series"]) == 7
    assert a["totals"]["calls"] == 7 and a["totals"]["errors"] == 1 and a["totals"]["success_rate"] == 85.7
    assert a["totals"]["p95_latency_ms"] == 6000 and a["totals"]["tokens_in"] == 610
    coding = next(t for t in a["by_task"] if t["task"] == "coding")
    assert coding["calls"] == 6 and coding["models"] == {"m-a": 6} and coding["label"] == "Writing code"
    assert a["errors"][0]["error"].startswith("429")
    assert r["insights"][0]["title"] == "Connect a language model"  # demo server: setup comes first
    assert client.get("/api/autopilot/router?days=500", headers=h).status_code == 422


def test_router_insights_flag_failing_pinned_and_slow_models(monkeypatch):
    monkeypatch.setattr(ap_router.settings, "llm_fallback_model", "")  # independent of the developer's backend/.env
    listing = {"models": [{"id": "m-a", "kind": "advanced", "source": "default"}]}
    data = {"per_model": [{"model": "m-a", "calls": 10, "errors": 4}],
            "by_task": [{"label": "Writing code", "calls": 4, "avg_latency_ms": 45_000}],
            "errors": [{"error": "quota exceeded"}]}
    titles = [i["title"] for i in ap_router.insights(listing, {"coding": "m-a"}, data)]
    assert "Add a fallback model" in titles and "Offer more than one model" in titles
    assert "m-a fails often" in titles and "Writing code is slow" in titles and "Rate limits hit recently" in titles
    healthy = ap_router.insights({"models": listing["models"] * 2}, {}, {"per_model": [], "by_task": [], "errors": []})
    assert [i["title"] for i in healthy if i["level"] != "info"] == []
