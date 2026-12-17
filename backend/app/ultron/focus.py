"""ULTRON's execution modes: how it works on a request, not which apps it opens (that is the Workspace Matrix).

The owner picks a mode, or says "switch to research mode". In Assistant mode ULTRON works out which way of working a
request needs, so "explain RAG from beginner to expert" gets a lesson without switching first. Autonomous mode hands
the goal to the Central Orchestrator, where sensitive steps still wait for approval.
"""
from __future__ import annotations

import re

FOCUS: dict[str, dict[str, str]] = {
    "assistant": {"name": "Assistant", "rules": ""},
    "developer": {
        "name": "Developer",
        "rules": "Act as a senior software architect and full-stack AI engineer. Work in this order and show only what "
        "the request needs: requirements, architecture, project structure, frontend and backend, database and APIs, "
        "sign-in and permissions, tests, deployment, documentation. Give complete, secure, maintainable code for the "
        "part you deliver. For a bug: root cause first, then the corrected code, then how to check it. You have not "
        "run the code, so say it is untested and give the command that tests it. For a whole application, mention "
        "that the Autopilot builder page can plan, build and test it.",
    },
    "research": {
        "name": "Research",
        "rules": "Structure the answer as: short summary, key findings, comparison, limits, recommendation. Mark what is "
        "well established and what is an assumption. You are answering from model knowledge and any supplied sources: "
        "never invent a source, number or quote, and say which points need a live web check.",
    },
    "autonomous": {
        "name": "Autonomous",
        "rules": "Break the goal into an ordered plan with dependencies, say what can run now and what needs approval.",
    },
    "analytics": {
        "name": "Analytics",
        "rules": "Act as a data analyst: the question, the data needed, cleaning, method, result, what it means for the "
        "decision. Give working SQL or Python where it helps and name the right chart. Only report numbers that are "
        "in the supplied data; if no data was supplied, say so and ask for the file or its columns.",
    },
    "voice": {
        "name": "Voice",
        "rules": "The reply is spoken. At most three short, natural sentences. No lists, code, symbols or links; offer "
        "the written details if there is more.",
    },
    "vision": {
        "name": "Vision",
        "rules": "The owner wants an image, screenshot or diagram understood. This message has no image attached, so "
        "don't describe one: ask them to add it with the 'Analyse an image' button.",
    },
    "learning": {
        "name": "Learning",
        "rules": "Act as an expert instructor. For a full lesson use these parts in order: 1 simple definition, 2 how it "
        "works, 3 architecture, 4 real uses, 5 worked example, 6 Python or SQL code if relevant, 7 step-by-step "
        "practice, 8 common mistakes, 9 interview questions with short answers, 10 advanced ideas. If the owner asked "
        "for something short or one part only, give just that.",
    },
    "security": {
        "name": "Security",
        "rules": "Defensive security only: protect systems the owner controls. Give the risk, the evidence, the safest "
        "fix first, how to verify it and how to prevent it. Never help to access, attack or watch systems or people "
        "without authorization, and never ask for passwords or keys.",
    },
    "command": {
        "name": "Command",
        "rules": "Direct orders. One or two sentences, only the result or the exact next step. No introduction, no "
        "options.",
    },
}

# These answers are studied on screen, so the general "short, spoken, no tables" style must not shrink them.
WRITTEN = {"developer", "research", "analytics", "learning", "security"}
ON_SCREEN = ("This answer is read on screen, so the spoken-style limits above do not apply: use markdown headings, "
             "fenced code blocks and tables where they help, and write as much as the work needs, unless the owner "
             "asked for something short.")

SPOKEN = ("\nSPOKEN ANSWER: the owner asked by voice and hears this reply. Talk like a trusted person in the room: "
          "everyday words, contractions, one to three short sentences, the answer first. No lists, headings, symbols, "
          "code or links, and leave out the 'Next step:' line; ask a short follow-up question only when it helps.")
SPOKEN_LONG = ("\nThe owner asked by voice: begin with a summary of one or two natural spoken sentences as its own "
               "paragraph, then give the full written answer.")

_NAMES = "|".join(FOCUS)
# Mode words the Workspace Matrix also uses ("research mode", "security mode") need "switch to"; the others don't.
SWITCH = re.compile(
    rf"^(?:please\s+)?(?:switch|change|go|move|set)\s+(?:yourself\s+)?(?:in)?to\s+(?:the\s+)?(?P<a>{_NAMES})\s+mode\b|"
    r"^(?:enable\s+|activate\s+|start\s+)?(?P<b>assistant|autonomous|analytics|voice|vision|command)\s+mode"
    r"(?:\s+(?:on|karo|on karo))?[\s.!]*$", re.I)
ACTIVATE = re.compile(r"\b(?:activate|initiali[sz]e|boot(?: up)?|start(?: up)?|wake(?: up)?)\s+(?:your|the|ultron)\s*"
                      r"(?:core|systems?)\b|^(?:ultron )?core online\b", re.I)

_INFER = [
    ("vision", r"\b(?:analy[sz]e|read|describe|look at|check|explain)\b.{0,30}\b(?:screenshot|image|photo|picture|"
               r"diagram)\b"),
    ("developer", r"\b(?:build|create|make|write|develop|design|fix|debug|refactor|deploy)\b.{0,60}\b(?:app(?:lication)?|"
                  r"website|api|backend|frontend|chat ?bot|code|script|program|function|component|software|rag|bug)\b|"
                  r"\b(?:code|syntax|runtime|build) error\b|\bstack trace\b"),
    ("analytics", r"\b(?:dataset|csv|excel|spreadsheet|sql quer(?:y|ies)|kpis?|dashboard)\b"),
    ("security", r"\b(?:vulnerabilit\w+|phishing|malware|ransomware|firewall|harden\w*)\b|\bsecure my\b"),
    ("learning", r"^(?:explain|teach|samjhao|sikhao|help me (?:learn|understand))\b|\bbeginner to (?:expert|advanced)\b|"
                 r"\binterview (?:questions?|prep\w*)\b|\bprepare (?:me for )?my interview\b"),
    ("research", r"^(?:research|compare|investigate|find out)\b|\bdeep research\b"),
]
_INFER_RX = [(k, re.compile(p, re.I)) for k, p in _INFER]

# "research X", "build Y": a request for an answer. It must not open a workspace or press a media key because a word
# in it happens to match ("explain how coding works", "create an app with blue lights").
_TASK = re.compile(r"^(?:please\s+)?(?:research|explain|teach|compare|investigate|analy[sz]e|build|create|write|develop|"
                   r"debug|design|summari[sz]e|prepare|fix|give me|tell me|draft|plan|find and fix)\b", re.I)
_WORKSPACE = re.compile(r"\b(?:mode|setup|workspace)\b", re.I)


def is_request(text: str) -> bool:
    return bool(_TASK.match(text)) and not _WORKSPACE.search(text) and len(text.split()) >= 3


def infer(text: str) -> str:
    """The way of working a free-text request needs, or "" when a normal answer is right."""
    return next((k for k, rx in _INFER_RX if rx.search(text)), "")


def prompt(key: str, spoken: bool = False) -> str:
    """Mode rules; `spoken` = the owner asked by voice."""
    say = (SPOKEN_LONG if key in WRITTEN else SPOKEN) if spoken else ""
    f = FOCUS.get(key)
    if not f or not f["rules"]:
        return say
    return f"\n{f['name'].upper()} MODE: {f['rules']}" + (f" {ON_SCREEN}" if key in WRITTEN else "") + say
