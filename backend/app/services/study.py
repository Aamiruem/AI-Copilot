"""Study tools for AI Chat: flashcards and quizzes from a topic, a knowledge-base document or pasted text.

With a language model (local Ollama first, then the cloud model) the cards are written by the model from the source
text. Without one, an extractive generator still works: definition sentences ("X is ...") become question cards,
other key sentences become fill-in-the-blank cards, and quiz questions are fill-in-the-blank with the other key terms
of the same text as wrong options. Every card and question comes from the source text, so nothing is invented.
"""
from __future__ import annotations

import asyncio
import random
import re
from collections import Counter
from urllib.parse import quote

import httpx

from ..agents.orchestrator import extract_json

UA = {"User-Agent": "Autopilot-Study/1.0"}
MODEL_SECONDS = 25  # then fall back to the extractive generator
STOP = set("""a an the and or but if then than that this these those there their they them it its is are was were be been
being of in on at to for from by with as into about over under after before between through during without within
which who whom whose what when where why how not no yes can could may might will would shall should must do does did
also such other more most many much some any each every all both either neither one two three first second new used
use using known called often usually very only just even well however because while although though since until
upon than his her him she he we you your our us i my me""".split())
DEFN = re.compile(r"^(?P<term>[A-Z][\w\-’' ]{2,60}?)\s+(?:is|are|was|were|refers to|means|describes)\s+(?P<rest>.{20,})$")


class StudyError(Exception):
    pass


# ----------------------------------------------------------------- sources
async def wikipedia_text(topic: str) -> tuple[str, str, str]:
    """(title, plain text, url) of the best-matching Wikipedia article."""
    async with httpx.AsyncClient(timeout=15, headers=UA) as c:
        s = await c.get("https://en.wikipedia.org/w/api.php",
                        params={"action": "opensearch", "search": topic, "limit": 1, "format": "json"})
        hits = s.json()[1] if s.status_code == 200 else []
        if not hits:
            raise StudyError(f"No Wikipedia article found for “{topic}”. Try another topic, or paste text.")
        r = await c.get("https://en.wikipedia.org/w/api.php",
                        params={"action": "query", "prop": "extracts", "explaintext": 1, "redirects": 1,
                                "titles": hits[0], "format": "json", "exsectionformat": "plain"})
    pages = (r.json().get("query") or {}).get("pages") or {} if r.status_code == 200 else {}
    text = next(iter(pages.values()), {}).get("extract", "")
    if not text:
        raise StudyError(f"The Wikipedia article for “{topic}” has no text.")
    cut = re.split(r"\n(?:See also|References|External links|Notes|Further reading)\n", text)[0]
    return hits[0], cut, f"https://en.wikipedia.org/wiki/{quote(hits[0].replace(' ', '_'))}"


# ----------------------------------------------------------------- extractive generator (no model needed)
def sentences(text: str) -> list[str]:
    text = re.sub(r"\s+", " ", re.sub(r"\[\d+\]", "", text))
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"“(])", text)
    return [p.strip() for p in parts if 40 <= len(p.strip()) <= 260 and not p.strip().endswith(":")]


def key_terms(sents: list[str], limit: int = 40) -> list[str]:
    """Frequent capitalised phrases and long words: the vocabulary the cards are about."""
    counts: Counter[str] = Counter()
    for s in sents:
        for m in re.finditer(r"\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\b", s):
            phrase = m.group(1)
            if phrase.lower() not in STOP and m.start() > 0 and len(phrase) >= 4:  # skip sentence-initial caps
                counts[phrase] += 2
        for w in re.findall(r"\b[a-z][a-z\-]{6,}\b", s):
            if w not in STOP:
                counts[w] += 1
    return [t for t, _ in counts.most_common(limit)]


def _clean_term(raw: str) -> str | None:
    """A real term (1-4 words, no filler) from the subject of a definition sentence, else None."""
    words = re.sub(r"^(?:The|A|An|This|These|Those|Its|Their|History|Overview)\s+", "", raw.strip()).split()
    half = len(words) // 2
    if len(words) % 2 == 0 and half and [w.lower() for w in words[:half]] == [w.lower() for w in words[half:]]:
        words = words[:half]  # a section heading glued to its first sentence: "Data mining Data mining is ..."
    if not 1 <= len(words) <= 4 or any(w.lower() in STOP | {"another"} and w.lower() != "of" for w in words):
        return None
    term = " ".join(words)
    return term[0].upper() + term[1:]


def _alike(answer: str, pool: list[str]) -> list[str]:
    """Wrong options that look like the answer (same capitalisation style), so the right one doesn't stand out."""
    same = [t for t in pool if t[:1].isupper() == answer[:1].isupper()]
    return (same if len(same) >= 3 else pool)[:12]


def _cloze(sentence: str, term: str) -> str | None:
    pat = re.compile(rf"\b{re.escape(term)}\b", re.I)
    if not pat.search(sentence):
        return None
    return pat.sub("_____", sentence, count=1)


def extractive(text: str, kind: str, count: int, seed: int = 7) -> list[dict]:
    rng = random.Random(seed)
    sents = sentences(text)
    if len(sents) < 3:
        raise StudyError("Not enough text to make study material from. Add a longer document or another topic.")
    terms = key_terms(sents)
    out: list[dict] = []
    used: set[str] = set()
    # 1) definitions first: "X is ..." -> "What is X?"
    for s in sents:
        if len(out) >= count:
            break
        m = DEFN.match(s)
        real_definition = m and re.match(r"(?:a|an|the|one|any|two|three)\b", m.group("rest"), re.I)
        if real_definition and (term := _clean_term(m.group("term"))) and term.lower() not in used:
            used.add(term.lower())
            if kind == "flashcards":
                out.append({"front": f"What is {term}?", "back": s})
            else:
                wrong = _alike(term, [t for t in terms if t.lower() != term.lower() and t.lower() not in s.lower()])
                if len(wrong) >= 3:
                    opts = rng.sample(wrong, 3) + [term]
                    rng.shuffle(opts)
                    out.append({"question": f"Which term matches: “…{m.group('rest')[:160]}”?", "options": opts,
                                "answer": opts.index(term), "explain": s})
    # 2) fill in the blank with a key term
    for s in sents:
        if len(out) >= count:
            break
        for term in terms:
            if term.lower() in used:
                continue
            blank = _cloze(s, term)
            if not blank:
                continue
            used.add(term.lower())
            if kind == "flashcards":
                out.append({"front": f"Fill in the blank: {blank}", "back": f"{term} — {s}"})
            else:
                wrong = _alike(term, [t for t in terms
                                      if t.lower() != term.lower() and not re.search(rf"\b{re.escape(t)}\b", s, re.I)])
                if len(wrong) < 3:
                    continue
                opts = rng.sample(wrong, 3) + [term]
                rng.shuffle(opts)
                out.append({"question": f"Fill in the blank: {blank}", "options": opts, "answer": opts.index(term),
                            "explain": s})
            break
    if not out:
        raise StudyError("Could not find clear facts to turn into study material in this text.")
    return out[:count]


# ----------------------------------------------------------------- model generator
PROMPT = {
    "flashcards": ('Make {n} study flashcards from the SOURCE text. Reply with JSON only: '
                   '{{"cards": [{{"front": "<question or term>", "back": "<concise answer, 1-2 sentences>"}}]}}. '
                   "Use only facts in the source. Mix definitions, causes and key facts."),
    "quiz": ('Make a {n}-question multiple-choice quiz from the SOURCE text. Reply with JSON only: '
             '{{"questions": [{{"question": "...", "options": ["A", "B", "C", "D"], "answer": <index 0-3>, '
             '"explain": "<why, citing the source>"}}]}}. Exactly four options, one correct, plausible wrong '
             "options, only facts in the source."),
}


def _valid(kind: str, data: dict | None, count: int) -> list[dict]:
    if not isinstance(data, dict):
        return []
    items = data.get("cards" if kind == "flashcards" else "questions") or []
    out = []
    for it in items if isinstance(items, list) else []:
        if kind == "flashcards" and isinstance(it, dict) and str(it.get("front", "")).strip() and str(it.get("back", "")).strip():
            out.append({"front": str(it["front"]).strip()[:300], "back": str(it["back"]).strip()[:600]})
        elif kind == "quiz" and isinstance(it, dict):
            opts = [str(o).strip()[:200] for o in it.get("options") or [] if str(o).strip()]
            ans = it.get("answer")
            if len(opts) == 4 and isinstance(ans, int) and 0 <= ans < 4 and str(it.get("question", "")).strip():
                out.append({"question": str(it["question"]).strip()[:400], "options": opts, "answer": ans,
                            "explain": str(it.get("explain", "")).strip()[:600]})
    return out[:count]


async def generate(kind: str, text: str, count: int, title: str) -> tuple[list[dict], str, str]:
    """(items, engine, model). Tries the local-first model, falls back to the extractive generator."""
    from ..jarvis import engines

    msgs = [{"role": "system", "content": PROMPT[kind].format(n=count)},
            {"role": "user", "content": f"TITLE: {title}\nSOURCE:\n{text[:9000]}"}]
    try:  # a slow model must not keep the student waiting: the built-in generator answers instantly
        ans = await asyncio.wait_for(engines.answer(msgs, "cloud_first", False, ""), MODEL_SECONDS)
    except TimeoutError:
        ans = engines.Answer(text="", engine="none")
    if ans.engine != "none":
        items = _valid(kind, extract_json(ans.text), count)
        if len(items) >= min(3, count):
            return items, ans.engine, ans.model
    return extractive(text, kind, count), "builtin", "extractive (no model)"
