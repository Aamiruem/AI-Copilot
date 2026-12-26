"""ULTRON AI Automation: the fifteen agents of the automation brief, each mapped to the part of Autopilot that really
does the work, with its state measured now; plus ready-made jobs for the orchestrator.

State values match ultron.agents: online (ready), limited (works, something it would like is missing; `fix` says
what), offline (cannot work until `fix` is done), halted (the platform's emergency stop is on).
Nothing here sends a message or touches an account; it only reports and points to the page that does.
"""
from __future__ import annotations

import re

from sqlalchemy.orm import Session

from ..config import settings
from ..jarvis import computer, mailbox
from ..models import SocialAccount, User, Workflow
from ..services import control
from . import agents as core_agents

NEEDS_MODEL = core_agents.NEEDS_MODEL

# Jobs the orchestrator can run as written (no blanks to fill). Each says which agents it uses.
RECIPES = [
    {"id": "my-day", "title": "Manage my day", "icon": "sun",
     "prompt": "Manage my day: list my open tasks and reminders, put them in priority order with the most urgent "
               "first, point out anything overdue or waiting on someone else, and end with a short plan for today.",
     "agents": ["scheduling", "text"]},
    {"id": "emails", "title": "Summarise today's emails", "icon": "mail",
     "prompt": "Summarise my recent emails: what is important, what needs a reply from me, any meeting details "
               "and follow-ups. Do not send anything; draft short replies for the ones that need one.",
     "agents": ["email", "text"]},
    {"id": "research", "title": "Research report", "icon": "search",
     "prompt": "Research the latest important developments in AI automation tools for small businesses this "
               "month. Compare the main options, give pros and cons, and cite every source with a link.",
     "agents": ["research", "text"]},
    {"id": "social", "title": "Social post for approval", "icon": "megaphone",
     "prompt": "Write a social media post announcing that my business now offers AI automation services: one "
               "version each for LinkedIn, Instagram and X, with captions and hashtags. Do not publish; I will "
               "review and approve it on the Social page.",
     "agents": ["social", "text"]},
    {"id": "video", "title": "Promo video plan", "icon": "clapperboard",
     "prompt": "Plan a 30-second promotional video for my business: a script with timings, the scenes to show, "
               "the voiceover text, on-screen subtitles, a caption with hashtags and a thumbnail idea.",
     "agents": ["video", "text"]},
    {"id": "support", "title": "Customer reply drafts", "icon": "messages",
     "prompt": "Draft friendly, professional replies in English and Hindi for these common customer questions: "
               "pricing, delivery time, how to place an order, and business hours. Keep each reply under 60 words.",
     "agents": ["support", "text"]},
]


# a job that reads the user's own mail (not one that only writes an email)
INBOX_RX = re.compile(r"\b(inbox|gmail)\b|\bmy (?:recent |latest |new |unread |today'?s )*e-?mails?\b|"
                      r"\b(?:summari[sz]e|read|check|triage|go through)\b[^.\n]{0,40}\be-?mails?\b", re.I)


def needs_inbox(text: str) -> bool:
    return bool(INBOX_RX.search(text or ""))


def hub(db: Session, user: User, client_host: str | None) -> dict:
    core = core_agents.roster(db, user, client_host)
    model, halted = core["model"], core["halted"]
    out: list[dict] = []

    def add(key, name, duty, view, state, detail, fix="", acts=True):
        if halted and acts:
            state, detail = "halted", "The emergency stop is on."
            fix = "Resume operations in the Control Center."
        out.append({"id": key, "name": name, "duty": duty, "view": view, "state": state, "detail": detail,
                    "fix": fix})

    def thinking(ok_detail: str) -> tuple[str, str, str]:
        return ("online", ok_detail, "") if model else ("offline", "No language model connected", NEEDS_MODEL)

    try:
        import edge_tts  # noqa: F401

        neural = True
    except ImportError:
        neural = False
    pc = computer.access(client_host)
    pc_fix = "" if pc["enabled"] else ("Run Autopilot on your PC with computer control on; the online site then "
                                      "uses the PC bridge.")
    search = settings.search_provider != "none"
    mail = mailbox.access(user.email)
    socials = db.query(SocialAccount).filter(SocialAccount.user_id == user.id,
                                             SocialAccount.status == "connected").count()
    flows = db.query(Workflow).filter(Workflow.user_id == user.id, Workflow.enabled.is_(True)).count()
    jobs_state = next((w["state"] for w in control.workers() if w["name"] == "jobs"), "unknown")
    wa_live = bool(settings.whatsapp_token and settings.whatsapp_phone_number_id)
    try:
        from ..creator.media import ffmpeg_exe

        ffmpeg = bool(ffmpeg_exe())
    except Exception:  # noqa: BLE001 - optional dependency check
        ffmpeg = False

    add("voice", "Voice Agent", "Wake word, Hindi and English commands, spoken replies", "ultron",
        "online" if neural else "limited",
        "Neural voice (male and female, English and Hindi)" if neural else "Browser voice only",
        "" if neural else "Install edge-tts on the server for the neural voice.", acts=False)
    add("computer", "Computer Agent", "Opens apps, sites and folders; finds and organises files", "jiwa",
        "online" if pc["enabled"] else "limited",
        "PC control is on for this computer" if pc["enabled"] else "Websites only from here", pc_fix)
    add("whatsapp", "WhatsApp Agent", "Answers customers, collects leads, hands over to you", "crm",
        "online" if wa_live else "limited",
        "WhatsApp Cloud API connected" if wa_live else "Sandbox: practise in the CRM inbox; nothing is sent",
        "" if wa_live else "Add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID (official Cloud API) on the server.")
    add("social", "Social Media Agent", "Posts, captions, calendar, approvals before publishing", "social",
        *(("online", f"{socials} account{'s' if socials != 1 else ''} connected", "") if socials else
          ("limited", "Drafts and calendar work; publishing needs an account",
           "Connect an account on Social accounts with the platform's own token.")))
    if not model:
        video = ("offline", "No language model connected", NEEDS_MODEL)
    elif ffmpeg:
        video = ("online", "Creator Studio with FFmpeg editing", "")
    else:
        video = ("limited", "Scripts and plans; editing needs FFmpeg", "Install FFmpeg on the server for editing.")
    add("video", "Video Creation Agent", "Script, scenes, voiceover, subtitles, export", "creator", *video)
    add("audio", "Audio Agent", "Speech to text, voiceovers, audio clean-up", "life-voice",
        "online" if neural else "limited",
        "Transcription in the browser; neural voiceovers" if neural else "Transcription in the browser",
        "" if neural else "Install edge-tts for neural voiceovers.", acts=False)
    add("text", "Text & Document Agent", "Emails, reports, proposals, summaries, translation", "workspace",
        *thinking(f"Writing with {model}"))
    add("email", "Email Agent", "Reads and summarises mail, drafts replies for your approval", "altron",
        *(("online", "Mailbox connected", "") if mail["enabled"] else
          ("offline", "Mailbox not connected", "Connect Gmail on ALTRON with a Gmail app password.")))
    if not model:
        research = ("offline", "No language model connected", NEEDS_MODEL)
    elif search:
        research = ("online", f"Web search: {settings.search_provider}", "")
    else:
        research = ("limited", "Answers from the model only, no live web", "Set a web search provider on the server.")
    add("research", "Web Research Agent", "Searches, compares and cites sources", "agents", *research)
    add("coding", "Coding Agent", "Plans, writes, tests and fixes software", "autopilot", *thinking("Autopilot ready"))
    add("data", "Data Analytics Agent", "Cleans data, SQL, charts and ML models", "ml",
        *thinking("ML Studio ready"))
    add("files", "File Management Agent", "Finds, organises and undoes file moves", "jiwa",
        "online" if pc["enabled"] else "limited",
        "File search and organise with undo" if pc["enabled"] else "Needs Autopilot on your PC", pc_fix)
    add("scheduling", "Scheduling Agent", "Reminders, daily and weekly automations", "jobs",
        "online" if jobs_state == "running" else "limited",
        f"{flows} automation{'s' if flows != 1 else ''} active" if jobs_state == "running"
        else f"Task queue: {jobs_state}", "" if jobs_state == "running" else "Restart the backend.")
    add("support", "Customer Support Agent", "FAQ answers, issues, follow-ups, hand-over", "support",
        *thinking("Support desk ready"))
    add("security", "Security Agent", "Watches sign-ins and the network; defence only", "cyber", "online",
        "Emergency stop, approvals and audit log on", acts=False)

    ready = sum(a["state"] == "online" for a in out)
    return {"agents": out, "ready": ready, "total": len(out), "model": model, "halted": halted, "recipes": RECIPES}
