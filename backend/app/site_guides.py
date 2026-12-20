"""Built-in guides for the public blog. They ship with the code, so every installation has useful articles from the
first start; posts written in Website content are listed alongside them, and a post with the same slug replaces
the guide. `cover` names an image the website already has (frontend lib/images.js)."""
from datetime import UTC, datetime

AUTHOR = "Autopilot team"

GUIDES: list[dict] = [
    {
        "slug": "getting-started-with-autopilot",
        "title": "Getting started with Autopilot in ten minutes",
        "summary": "Install Autopilot, create the first account, connect a model and run your first task with the "
                   "orchestrator, step by step.",
        "tags": ["guide", "getting-started"],
        "cover": "commandHub",
        "date": "2026-12-01",
        "body": """Autopilot is one workspace for your AI agents: you describe a problem, an orchestrator plans the work, \
specialist agents carry it out, and anything risky waits for your approval.

## 1. Install

You need **Python 3.11 or newer** and **Node.js 20 or newer**. On Windows, run
`powershell -ExecutionPolicy Bypass -File .\\start-dev.ps1` from the project folder; on macOS or Linux, run
`./start-dev.sh`. The script creates the Python environment, installs everything and starts the API and the web app.

## 2. Create the first account

Open the web app and register. The first account becomes the **Super Admin**, who can invite people, assign roles
and manage models. Turn on two-step verification in your profile.

## 3. Connect a model

Without a model, Autopilot runs in demo mode. Open **AI Models**, paste a free Google Gemini key and save; the
change applies at once, with no restart. You can also run a model on your own computer with Ollama.

## 4. Run your first task

Open **AI Chat** and describe what you need in plain words, for example: *"Compare three laptops under ₹80,000
for data science and give me a table."* The orchestrator may ask a question or two, then shows every step in the
trace panel while the agents work.

## What to try next

- Upload documents to the **Knowledge base** and ask questions with cited answers.
- Pin the pages you use most in the sidebar, and keep the rest under **All apps**.
- Read the guides on approvals and automation before you let agents act on their own.""",
    },
    {
        "slug": "connect-a-free-gemini-key",
        "title": "Connect a free Google Gemini key",
        "summary": "Get a free Gemini API key, add it on the AI Models page and let every agent, voice assistant and "
                   "desktop agent use it.",
        "tags": ["guide", "models"],
        "cover": "agentMetrics",
        "date": "2026-12-03",
        "body": """Google offers a free tier for its Gemini models that is enough for personal use and testing. One key \
powers the whole workspace.

## Get the key

1. Sign in at Google AI Studio with your Google account.
2. Choose **Get API key** and create a key.
3. Copy it. Treat it like a password: never post it in a chat, a screenshot or a public repository.

## Add it to Autopilot

Open **AI Models**, choose Google Gemini, paste the key and save. Autopilot checks the key straight away and shows
the models it can use. The key is stored encrypted and is never sent back to the browser.

## What uses it

- The orchestrator and every specialist agent.
- JARVIS, ULTRON and JIWA, including spoken replies.
- The Jiwa and Freefall desktop agents, which receive the key only while they run.

## If something fails

A message about a used-up free limit means you sent many requests in a short time: wait a minute and try again. A
refused key usually means it was deleted or restricted in Google AI Studio; create a new one and save it again.""",
    },
    {
        "slug": "run-a-private-model-with-ollama",
        "title": "Run a private model on your own computer with Ollama",
        "summary": "Keep conversations on your machine: install Ollama, download a model and point Autopilot at it.",
        "tags": ["guide", "models", "privacy"],
        "cover": "controlPanel",
        "date": "2026-12-05",
        "body": """A local model keeps your prompts and documents on your own computer. Ollama makes this a two-command job.

## Install and download a model

Install Ollama from its website, then download a model that fits your hardware:

- `ollama pull qwen2.5:1.5b` — small and quick, runs on most laptops.
- `ollama pull llama3.1:8b` — better answers, needs about 8 GB of free memory.

## Point Autopilot at it

On **AI Models**, choose Ollama. Autopilot finds the models you downloaded and uses
`http://localhost:11434/v1`. You can also set `LLM_BASE_URL` and `LLM_MODEL` in `backend/.env`.

## Know the trade-offs

Small local models are fast and private but less capable than large cloud models, and most cannot read images. A
good pattern is a local model for everyday chat and a cloud model as the fallback for harder work: Autopilot's
model router can switch between them by task.""",
    },
    {
        "slug": "approvals-keep-you-in-control",
        "title": "Approvals: how Autopilot keeps you in control",
        "summary": "Which actions pause for your approval, what you see before you approve, and where every action is "
                   "recorded.",
        "tags": ["guide", "safety"],
        "cover": "workflowCenter",
        "date": "2026-12-07",
        "body": """Agents can do real work: run code, send email, change files and call other services. Autopilot \
separates reading from acting, and acting from anything risky.

## What waits for you

Running code, deleting files, sending messages or email, publishing posts, spending money and changing system
settings all stop in **Approvals**. You see exactly what will happen — the command, the recipient, the text — before
anything runs.

## Approve or reject

Approving runs exactly the action shown, nothing more. Rejecting discards it, and the agent is told so it can find
another way or ask you a question.

## Everything is recorded

Every sign-in, approval, tool call and change is written to the **Activity log** with who did it and when. Admins
can review it at any time.

## Desktop agents ask too

Jiwa and Freefall control your mouse and keyboard, so they ask before anything that sends, deletes, pays or types a
password. Press Esc twice to stop Freefall at any moment.""",
    },
    {
        "slug": "voice-assistants-in-hindi-and-english",
        "title": "Talk to JARVIS, ULTRON and JIWA in English, Hindi or Hinglish",
        "summary": "Use the voice assistants hands-free: wake words, push to talk, spoken replies and what happens to "
                   "your audio.",
        "tags": ["guide", "voice"],
        "cover": "voiceAssistant",
        "date": "2026-12-09",
        "body": """Autopilot has three voice assistants on one engine: **JARVIS** for everyday help, **ULTRON** as the \
command deck and **JIWA** as your personal AI operating system. All three understand English, Hindi and Hinglish.

## Ways to talk

- **Push to talk:** press the microphone, speak, and it stops when you pause. The microphone is off the rest of the
  time.
- **Wake word:** say "Hey JIWA" (or the assistant's name) followed by your request.
- **Always listening:** for hands-free sessions; switch it off when you are done.

## Ask for several things at once

*"Notepad kholo, phir aaj ke meetings batao"* runs both requests in order and reports each result.

## Spoken replies

Replies are read aloud in a natural voice. Start speaking to interrupt, or turn spoken replies off with the speaker
button.

## Your audio

Voice input uses your browser's speech recognition, which may process audio on the browser maker's servers. Use push
to talk if you want the microphone off between requests.""",
    },
    {
        "slug": "desktop-agents-jiwa-and-freefall",
        "title": "Let Jiwa and Freefall work on your PC",
        "summary": "Two desktop agents that open apps, click and type for you — safely, with a stop button and "
                   "questions before risky steps.",
        "tags": ["guide", "desktop", "agents"],
        "cover": "orchestration",
        "date": "2026-12-12",
        "body": """Some tasks live in desktop apps, not on the web. Autopilot can drive two desktop agents on your Windows PC.

## Jiwa: quick commands by voice

Jiwa understands short commands in Hindi, English or Hinglish — *"Calculator kholo"*, *"Notepad mein likho
hello"* — and carries them out in a fraction of a second once it is running. It starts with Windows and waits in the
tray.

## Freefall: tasks that need eyes

Freefall looks at your screen and works step by step until a task is done, such as filling a form or finding a
setting. Start with **Dry-run** to see the plan without anything being clicked, then switch to **Drive**.

## Safety

- Both ask before sending, deleting, paying or typing passwords.
- Press Esc twice, or press Stop, to end a Freefall task at once.
- They only run on your own PC, never on the server.

## From any device

Open the online site on your phone and the PC bridge passes your command to your computer, as long as it is
switched on and Autopilot is running.""",
    },
    {
        "slug": "knowledge-base-cited-answers",
        "title": "Ask your documents: the knowledge base with cited answers",
        "summary": "Upload PDFs, Word files and spreadsheets, then get answers that point to the exact passages they "
                   "came from.",
        "tags": ["guide", "knowledge"],
        "cover": "knowledgeRag",
        "date": "2026-12-14",
        "body": """The knowledge base turns your files into a searchable library that agents can quote from.

## Add documents

Upload PDF, Word, Excel, CSV, text, Markdown or HTML files, or import a web page by its address. Autopilot splits
them into passages and indexes them; large files take a little longer.

## Ask questions

Open **Ask your knowledge base** and ask in plain words. Every answer lists its sources, so you can open the passage
and check it yourself. Turn on **Web Search** to combine your files with the web, or **Deep Search** for questions
that need several rounds of reading.

## Keep it tidy

Rename documents, re-index one after editing it, or re-index everything after changing the embedding model. Only
you and the people you share with can see your documents.""",
    },
    {
        "slug": "automate-recurring-work",
        "title": "Automate recurring work with workflows",
        "summary": "Chain agent steps, run them on a schedule, pause for approval where it matters and watch every "
                   "run.",
        "tags": ["guide", "automation"],
        "cover": "automationPlatform",
        "date": "2026-12-16",
        "body": """If you ask for the same thing every morning, let a workflow do it.

## Build a workflow

Open **Automation → Workflows** and start from a template or a blank workflow. Each step is an agent with an
instruction, for example *"Collect yesterday's support cases"* and then *"Write a short summary for the team"*.
Steps without a dependency run in parallel.

## Run it when you need it

Run a workflow by hand, every few minutes or once a day at a set time. Add an approval step before anything that
sends or publishes, and the run waits for you.

## Watch and fix

Every run shows each step's result, timing and errors. Retry a failed step or pause the whole workflow from the
same page. Background tasks also appear in the multitasking monitor with their priority and dependencies.""",
    },
    {
        "slug": "always-ready-on-any-device",
        "title": "Always ready, on any device",
        "summary": "How Autopilot starts with Windows, keeps itself up to date and works from your phone through the "
                   "online site.",
        "tags": ["guide", "setup"],
        "cover": "travelDesk",
        "date": "2026-12-19",
        "body": """You should not have to start servers before you can work. Autopilot takes care of that.

## On your PC

The always-on service starts with Windows. It runs the API, the PC bridge and the web app at
`http://127.0.0.1:5173`, restarts anything that stops, and applies code updates in the background. Running
`python run.py` simply tells you it is ready and opens the app; `python run.py --restart` restarts it.

## On your phone, tablet or another computer

Open the online site and sign in with the same account. Chat, knowledge, automation and the assistants all work
there. When your PC is on, the PC bridge lets the online site use the desktop agents on it too.

## Fast from the first click

Pages load the moment you open them and the rest arrive in the background, so the app starts quickly even on a slow
connection. The online server is kept warm, so the first request does not wait for it to wake up.""",
    },
]


def _published(g: dict) -> datetime:
    return datetime.fromisoformat(g["date"]).replace(hour=9, tzinfo=UTC)


def guide_dict(g: dict, full: bool = True) -> dict:
    d = {"id": f"guide-{g['slug']}", "slug": g["slug"], "title": g["title"], "summary": g["summary"],
         "tags": list(g["tags"]), "status": "published", "author": AUTHOR,
         "published_at": _published(g).isoformat(), "updated_at": _published(g).isoformat(),
         "reading_minutes": max(1, round(len(g["body"].split()) / 220)), "cover": g["cover"], "guide": True}
    if full:
        d["body"] = g["body"]
    return d


def matches(g: dict, q: str, tag: str) -> bool:
    q, tag = q.strip().lower(), tag.strip().lower()
    if q and not any(q in g[k].lower() for k in ("title", "summary", "body")):
        return False
    return not tag or any(tag in t for t in g["tags"])


def find(slug: str) -> dict | None:
    return next((g for g in GUIDES if g["slug"] == slug), None)
