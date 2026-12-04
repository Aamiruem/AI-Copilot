"""Working starter projects for each stack.

Used in two ways: as the whole project when no language model is connected (demo mode, said so in the timeline),
and as the fallback for any single file a model fails to produce. Every template passes its own stack's checks.
Tokens: __NAME__, __SLUG__, __DESC__, __FEATURES_HTML__, __FEATURES_JS__, __FEATURES_MD__, __FEATURES_PY__.
"""
from __future__ import annotations

import html
import json
import re


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:40] or "project"


STATIC_WEB = {
    "index.html": """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>__NAME__</title>
  <meta name="description" content="__DESC__" />
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <header class="top">
    <a class="brand" href="#">__NAME__</a>
    <button class="menu" aria-label="Open menu" aria-expanded="false">&#9776;</button>
    <nav>
      <a href="#features">Features</a>
      <a href="#contact">Contact</a>
      <button class="theme" type="button" aria-label="Switch colour theme">&#9680;</button>
    </nav>
  </header>
  <main>
    <section class="hero">
      <h1>__NAME__</h1>
      <p>__DESC__</p>
      <a class="cta" href="#contact">Get started</a>
    </section>
    <section id="features" class="features">
      <h2>Features</h2>
      <div class="grid">
__FEATURES_HTML__
      </div>
    </section>
    <section id="contact" class="contact">
      <h2>Contact us</h2>
      <form novalidate>
        <label>Name <input name="name" required minlength="2" /></label>
        <label>Email <input name="email" type="email" required /></label>
        <label>Message <textarea name="message" required minlength="10"></textarea></label>
        <button type="submit">Send</button>
        <p class="status" role="status"></p>
      </form>
    </section>
  </main>
  <footer>&copy; <span class="year"></span> __NAME__</footer>
  <script src="app.js"></script>
</body>
</html>
""",
    "styles.css": """:root {
  --bg: #0b1020;
  --panel: #131a2e;
  --text: #e8ecf6;
  --muted: #9aa5c0;
  --accent: #6d5dfc;
  --accent-2: #22d3ee;
  color-scheme: dark;
}
:root.light {
  --bg: #f6f7fb;
  --panel: #ffffff;
  --text: #141a2b;
  --muted: #5b6480;
  color-scheme: light;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: Inter, system-ui, -apple-system, 'Segoe UI', sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.6;
}
.top {
  position: sticky; top: 0; z-index: 10;
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 6vw; background: color-mix(in srgb, var(--bg) 85%, transparent);
  backdrop-filter: blur(10px);
}
.brand { font-weight: 800; color: var(--text); text-decoration: none; font-size: 20px; }
nav { display: flex; gap: 18px; align-items: center; }
nav a { color: var(--muted); text-decoration: none; }
nav a:hover { color: var(--text); }
.menu, .theme { background: none; border: 1px solid var(--muted); color: var(--text); border-radius: 8px; padding: 4px 10px; cursor: pointer; }
.menu { display: none; }
.hero { padding: 90px 6vw 70px; text-align: center; background: radial-gradient(700px 300px at 50% 0%, color-mix(in srgb, var(--accent) 35%, transparent), transparent); }
.hero h1 { font-size: clamp(32px, 6vw, 56px); margin: 0 0 12px; }
.hero p { color: var(--muted); max-width: 640px; margin: 0 auto 26px; font-size: 18px; }
.cta, button[type='submit'] {
  display: inline-block; border: 0; border-radius: 10px; padding: 12px 22px; font-weight: 700; cursor: pointer;
  color: #fff; background: linear-gradient(120deg, var(--accent), var(--accent-2)); text-decoration: none;
}
section { padding: 60px 6vw; }
h2 { font-size: 28px; margin: 0 0 22px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 18px; }
.card { background: var(--panel); border-radius: 14px; padding: 22px; border: 1px solid color-mix(in srgb, var(--muted) 25%, transparent); transition: transform .2s; }
.card:hover { transform: translateY(-4px); }
.card h3 { margin: 0 0 8px; }
.card p { margin: 0; color: var(--muted); }
form { display: grid; gap: 14px; max-width: 520px; }
label { display: grid; gap: 6px; color: var(--muted); }
input, textarea { font: inherit; padding: 10px 12px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--muted) 40%, transparent); background: var(--panel); color: var(--text); }
textarea { min-height: 120px; }
.invalid { border-color: #f87171; }
.status { min-height: 1.4em; margin: 0; color: var(--accent-2); }
footer { padding: 30px 6vw; color: var(--muted); text-align: center; }
@media (max-width: 720px) {
  .menu { display: block; }
  nav { display: none; position: absolute; top: 60px; right: 6vw; flex-direction: column; background: var(--panel); padding: 14px; border-radius: 12px; }
  nav.open { display: flex; }
}
""",
    "app.js": """// __NAME__: menu, theme, contact form validation.
const root = document.documentElement
const saved = localStorage.getItem('theme')
if (saved === 'light') root.classList.add('light')

document.querySelector('.theme')?.addEventListener('click', () => {
  root.classList.toggle('light')
  localStorage.setItem('theme', root.classList.contains('light') ? 'light' : 'dark')
})

const menu = document.querySelector('.menu')
const nav = document.querySelector('nav')
menu?.addEventListener('click', () => {
  const open = nav.classList.toggle('open')
  menu.setAttribute('aria-expanded', String(open))
})

document.querySelector('.year').textContent = String(new Date().getFullYear())

const form = document.querySelector('form')
form?.addEventListener('submit', (event) => {
  event.preventDefault()
  let ok = true
  for (const field of form.querySelectorAll('input, textarea')) {
    const valid = field.checkValidity()
    field.classList.toggle('invalid', !valid)
    ok = ok && valid
  }
  const status = form.querySelector('.status')
  status.textContent = ok ? 'Thanks! Your message is ready to send.' : 'Please fix the highlighted fields.'
  if (ok) form.reset()
})
""",
    "README.md": "# __NAME__\n\n__DESC__\n\n## Features\n\n__FEATURES_MD__\n\n## Run\n\nOpen `index.html` in a browser, "
                 "or serve the folder: `python -m http.server 8080`.\n",
}

REACT_VITE = {
    "package.json": """{
  "name": "__SLUG__",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.4",
    "vite": "^5.4.11"
  }
}
""",
    "index.html": """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>__NAME__</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
""",
    "vite.config.js": """import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({ plugins: [react()], base: './' })
""",
    "src/main.jsx": """import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './App.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
""",
    "src/App.jsx": """import { useState } from 'react'

const FEATURES = __FEATURES_JS__

export default function App() {
  const [light, setLight] = useState(false)
  const [done, setDone] = useState({})
  const count = Object.values(done).filter(Boolean).length
  return (
    <div className={light ? 'app light' : 'app'}>
      <header>
        <strong>__NAME__</strong>
        <button onClick={() => setLight((v) => !v)}>{light ? 'Dark' : 'Light'} mode</button>
      </header>
      <section className="hero">
        <h1>__NAME__</h1>
        <p>__DESC__</p>
        <p className="meter">
          {count} of {FEATURES.length} features reviewed
        </p>
      </section>
      <section className="grid">
        {FEATURES.map((f) => (
          <article key={f.title} className={done[f.title] ? 'card done' : 'card'}>
            <h3>{f.title}</h3>
            <p>{f.text}</p>
            <button onClick={() => setDone((d) => ({ ...d, [f.title]: !d[f.title] }))}>
              {done[f.title] ? 'Reviewed' : 'Mark reviewed'}
            </button>
          </article>
        ))}
      </section>
    </div>
  )
}
""",
    "src/App.css": """:root { font-family: Inter, system-ui, sans-serif; }
body { margin: 0; }
.app { min-height: 100vh; background: #0b1020; color: #e8ecf6; }
.app.light { background: #f6f7fb; color: #141a2b; }
header { display: flex; justify-content: space-between; align-items: center; padding: 16px 6vw; }
button { border: 0; border-radius: 10px; padding: 8px 14px; cursor: pointer; color: #fff; background: linear-gradient(120deg, #6d5dfc, #22d3ee); font-weight: 600; }
.hero { text-align: center; padding: 70px 6vw 40px; }
.hero h1 { font-size: clamp(30px, 6vw, 52px); margin: 0 0 10px; }
.hero p { opacity: 0.8; max-width: 640px; margin: 0 auto 10px; }
.meter { font-weight: 600; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 18px; padding: 20px 6vw 60px; }
.card { border-radius: 14px; padding: 20px; background: rgba(127, 140, 180, 0.12); transition: transform 0.2s; }
.card:hover { transform: translateY(-3px); }
.card.done { outline: 2px solid #22d3ee; }
""",
    "README.md": "# __NAME__\n\n__DESC__\n\n## Features\n\n__FEATURES_MD__\n\n## Run\n\n```bash\nnpm install\nnpm run dev\n"
                 "```\n\nBuild for production with `npm run build` (output in `dist/`).\n",
}

PYTHON_FASTAPI = {
    "app/__init__.py": "",
    "app/main.py": '''"""__NAME__: REST API."""
from itertools import count

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="__NAME__", description="__DESC__", version="0.1.0")

FEATURES = __FEATURES_PY__


class ItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    done: bool = False


class Item(ItemIn):
    id: int


_items: dict[int, Item] = {}
_ids = count(1)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "__NAME__"}


@app.get("/features")
def features() -> list[str]:
    return FEATURES


@app.get("/items")
def list_items() -> list[Item]:
    return list(_items.values())


@app.post("/items", status_code=201)
def create_item(body: ItemIn) -> Item:
    item = Item(id=next(_ids), **body.model_dump())
    _items[item.id] = item
    return item


@app.get("/items/{item_id}")
def get_item(item_id: int) -> Item:
    if item_id not in _items:
        raise HTTPException(404, "Item not found")
    return _items[item_id]


@app.put("/items/{item_id}")
def update_item(item_id: int, body: ItemIn) -> Item:
    if item_id not in _items:
        raise HTTPException(404, "Item not found")
    _items[item_id] = Item(id=item_id, **body.model_dump())
    return _items[item_id]


@app.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: int) -> None:
    if _items.pop(item_id, None) is None:
        raise HTTPException(404, "Item not found")
''',
    "tests/__init__.py": "",
    "tests/test_main.py": '''from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/health").json()["status"] == "ok"


def test_item_lifecycle():
    created = client.post("/items", json={"name": "First"})
    assert created.status_code == 201
    item_id = created.json()["id"]
    assert client.get(f"/items/{item_id}").json()["name"] == "First"
    assert client.put(f"/items/{item_id}", json={"name": "Renamed", "done": True}).json()["done"] is True
    assert client.delete(f"/items/{item_id}").status_code == 204
    assert client.get(f"/items/{item_id}").status_code == 404


def test_validation():
    assert client.post("/items", json={"name": ""}).status_code == 422
''',
    "requirements.txt": "fastapi>=0.110\nuvicorn[standard]>=0.29\nhttpx>=0.27\npytest>=8\n",
    "README.md": "# __NAME__\n\n__DESC__\n\n## Features\n\n__FEATURES_MD__\n\n## Run\n\n```bash\npip install -r requirements.txt\n"
                 "uvicorn app.main:app --reload\n```\n\nAPI docs: http://127.0.0.1:8000/docs\n\n## Test\n\n"
                 "```bash\npython -m pytest -q\n```\n",
}

PYTHON_CLI = {
    "core.py": '''"""__NAME__: core logic (kept free of I/O so it is easy to test)."""

FEATURES = __FEATURES_PY__


def summary() -> str:
    return "__NAME__ - " + str(len(FEATURES)) + " features"


def slug(text: str) -> str:
    out = "".join(c.lower() if c.isalnum() else "-" for c in text.strip())
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")
''',
    "main.py": '''"""__NAME__ command line."""
import argparse

from core import FEATURES, slug, summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="__DESC__")
    parser.add_argument("--features", action="store_true", help="list the features")
    parser.add_argument("--slug", metavar="TEXT", help="turn TEXT into a URL slug")
    args = parser.parse_args(argv)
    if args.features:
        for f in FEATURES:
            print("-", f)
    elif args.slug:
        print(slug(args.slug))
    else:
        print(summary())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
''',
    "tests/test_core.py": '''import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core import FEATURES, slug, summary  # noqa: E402
from main import main  # noqa: E402


def test_summary_counts_features():
    assert str(len(FEATURES)) in summary()


def test_slug():
    assert slug("  Hello, World!  ") == "hello-world"


def test_cli_runs(capsys):
    assert main(["--slug", "A B"]) == 0
    assert capsys.readouterr().out.strip() == "a-b"
''',
    "requirements.txt": "pytest>=8\n",
    "README.md": "# __NAME__\n\n__DESC__\n\n## Features\n\n__FEATURES_MD__\n\n## Run\n\n```bash\npython main.py --help\n```"
                 "\n\n## Test\n\n```bash\npython -m pytest -q\n```\n",
}

NODE_EXPRESS = {
    "package.json": """{
  "name": "__SLUG__",
  "version": "0.1.0",
  "private": true,
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "test": "node --test"
  },
  "dependencies": {
    "express": "^4.21.2"
  }
}
""",
    "server.js": """// __NAME__: REST API
const express = require('express')

const app = express()
app.use(express.json())

const items = new Map()
let nextId = 1

app.get('/health', (_req, res) => res.json({ status: 'ok', service: '__NAME__' }))
app.get('/items', (_req, res) => res.json([...items.values()]))
app.post('/items', (req, res) => {
  const name = String(req.body?.name || '').trim()
  if (!name) return res.status(422).json({ error: 'name is required' })
  const item = { id: nextId++, name, done: Boolean(req.body.done) }
  items.set(item.id, item)
  res.status(201).json(item)
})
app.delete('/items/:id', (req, res) => {
  const ok = items.delete(Number(req.params.id))
  res.status(ok ? 204 : 404).end()
})

if (require.main === module) {
  const port = process.env.PORT || 3000
  app.listen(port, () => console.log(`__NAME__ listening on ${port}`))
}

module.exports = app
""",
    "test/server.test.js": """const test = require('node:test')
const assert = require('node:assert')
const app = require('../server')

test('health and item lifecycle', async () => {
  const server = app.listen(0)
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    assert.equal((await (await fetch(`${base}/health`)).json()).status, 'ok')
    const created = await fetch(`${base}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'First' }),
    })
    assert.equal(created.status, 201)
    const { id } = await created.json()
    assert.equal((await fetch(`${base}/items/${id}`, { method: 'DELETE' })).status, 204)
  } finally {
    server.close()
  }
})
""",
    "README.md": "# __NAME__\n\n__DESC__\n\n## Features\n\n__FEATURES_MD__\n\n## Run\n\n```bash\nnpm install\nnpm start\n```\n\n"
                 "## Test\n\n```bash\nnpm test\n```\n",
}

TEMPLATES = {"static-web": STATIC_WEB, "react-vite": REACT_VITE, "python-fastapi": PYTHON_FASTAPI,
             "python-cli": PYTHON_CLI, "node-express": NODE_EXPRESS}


def _tokens(name: str, description: str, features: list[str]) -> dict[str, str]:
    feats = [f.strip() for f in features if f.strip()][:8] or ["Fast and responsive", "Easy to use", "Secure by default"]
    safe_desc = description.replace("\n", " ").strip()[:300] or f"{name}, built with AI Autopilot."
    cards = "\n".join(f'        <article class="card"><h3>{html.escape(f[:60])}</h3>'
                      f'<p>{html.escape(f)}</p></article>' for f in feats)
    js = json.dumps([{"title": f[:60], "text": f} for f in feats], indent=2, ensure_ascii=False)
    return {
        "__NAME__": name,
        "__SLUG__": slugify(name),
        "__DESC__": safe_desc,
        "__FEATURES_HTML__": cards,
        "__FEATURES_JS__": js,
        "__FEATURES_MD__": "\n".join(f"- {f}" for f in feats),
        "__FEATURES_PY__": json.dumps(feats, ensure_ascii=False),
    }


def _fill(text: str, tokens: dict[str, str], path: str) -> str:
    for key, value in tokens.items():
        if key in ("__NAME__", "__DESC__"):
            if path.endswith((".html", ".jsx")):
                value = html.escape(value, quote=True)
                if path.endswith(".jsx"):
                    value = value.replace("{", "&#123;").replace("}", "&#125;")
            elif path.endswith((".py", ".js", ".json")):
                value = json.dumps(value, ensure_ascii=False)[1:-1]  # safe inside a "..." / '...' literal
        text = text.replace(key, value)
    return text


def render(stack: str, name: str, description: str, features: list[str]) -> dict[str, str]:
    tokens = _tokens(name, description, features)
    return {path: _fill(body, tokens, path) for path, body in TEMPLATES[stack].items()}
