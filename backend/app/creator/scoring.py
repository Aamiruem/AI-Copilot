"""The opportunity score: eight criteria, 0-100 each (higher is better for the creator).

Every criterion carries a basis:
- measured: computed from a real signal fetched for this topic (the note says which one)
- estimate: a transparent rule applied to the topic text or your channel profile (the note says which rule)
- unknown:  no data; the criterion is left out and the weights of the others are renormalized
`confidence` is the share of the total weight that was measured. A score ranks ideas against each other; it is
not a prediction of views.
"""
from __future__ import annotations

import math
import re

WEIGHTS = {
    "audience_demand": 0.18,
    "search_interest": 0.16,
    "competition": 0.14,
    "growth_potential": 0.14,
    "audience_relevance": 0.12,
    "channel_relevance": 0.10,
    "originality": 0.08,
    "production_difficulty": 0.08,
}
LABELS = {
    "audience_demand": "Audience demand",
    "search_interest": "Search interest",
    "competition": "Competition",
    "growth_potential": "Growth potential",
    "audience_relevance": "Audience relevance",
    "channel_relevance": "Channel relevance",
    "originality": "Originality",
    "production_difficulty": "Ease of production",
}
STOP = {"a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "with", "how", "what", "why", "is", "are",
        "vs", "best", "my", "your", "you", "i", "do", "does", "can", "from", "by", "at", "it", "this", "that"}
# (pattern, ease 0-100, why) - first match wins
FORMATS = [
    (r"\b(full course|documentary|history of|complete guide|masterclass|build (a|an|your)|project)\b", 40,
     "long research or build format"),
    (r"\b(review|unboxing|hands[- ]on|vs|versus|comparison|compared)\b", 50, "needs the products or a test setup"),
    (r"\b(news|update|launch|released?|leak|today)\b", 70, "quick to make but time-sensitive"),
    (r"\b(tips|tricks|mistakes|explained|basics|beginners?|what is|how to|tutorial|guide|ideas|facts)\b", 80,
     "explainer or tutorial: script, screen or talking head"),
]


def words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9+#]+", (text or "").lower()) if w not in STOP and len(w) > 1}


def _c(score: float | None, basis: str, note: str) -> dict:
    return {"score": None if score is None else max(0, min(100, round(score))), "basis": basis, "note": note}


def _views(n: float) -> str:
    return f"{n / 1000:.1f}k" if n >= 1000 else str(round(n))


def criteria(topic: str, sig: dict, profile: dict, past_topics: list[str]) -> dict[str, dict]:
    t = words(topic)
    out: dict[str, dict] = {}
    # search interest: how many YouTube searches start with this phrase
    # YouTube orders its suggestions by popularity: the rank under the seed phrase, plus how many longer searches
    # extend the topic (long-tail topics naturally have few)
    depth, seed = sig.get("depth"), sig.get("seed")
    if depth is None and not seed:
        out["search_interest"] = _c(None, "unknown", "YouTube search suggestions were unavailable.")
    else:
        parts, total, weight = [], 0.0, 0.0
        if seed:
            rank = max(20, 100 - (seed["rank"] - 1) * 8)
            if seed.get("of", 10) < 5:  # a seed with only a few suggestions is itself rarely searched
                rank *= 0.6
            total += 0.7 * rank
            weight += 0.7
            parts.append(f"#{seed['rank']} of {seed.get('of', '?')} YouTube suggestions for “{seed['seed']}”")
        if depth is not None:
            total += 0.3 * min(1.0, depth / 10) * 100
            weight += 0.3
            parts.append(f"{depth} longer search{' extends' if depth == 1 else 'es extend'} it")
        note = "; ".join(parts)
        out["search_interest"] = _c(total / weight, "measured", note[:1].upper() + note[1:] + ".")
    # audience demand + growth: Wikipedia interest in the subject
    wi, art = sig.get("interest"), sig.get("wiki")
    if wi and art:
        avg = wi["avg_daily"]
        scope = "your niche overall; no article matched this exact topic" if art.get("niche_level") else \
            "interest in the subject, not this exact video"
        out["audience_demand"] = _c(math.log10(avg + 1) / math.log10(50_000) * 100, "measured",
                                    f"Wikipedia “{art['title']}”: ~{_views(avg)} views/day over 30 days ({scope}).")
        g = wi.get("growth")
        if g is None:
            out["growth_potential"] = _c(None, "unknown", "Not enough history to compare two 30-day periods.")
        else:
            trend = "rising" if g > 0.05 else "falling" if g < -0.05 else "steady"
            out["growth_potential"] = _c(50 + g * 100, "measured",
                                         f"Wikipedia interest {trend}: {g:+.0%} vs the previous 30 days.")
    else:
        why = (f"Wikipedia was unavailable ({sig['wiki_error']}): not measured." if sig.get("wiki_error") else
               "No matching Wikipedia article was found." if not art else "Wikipedia page views were unavailable.")
        out["audience_demand"] = _c(None, "unknown", why)
        out["growth_potential"] = _c(None, "unknown", why)
    # competition + originality: what YouTube already has (needs the API key)
    yt = sig.get("yt")
    if yt:
        n = yt["recent_uploads"]
        out["competition"] = _c(100 - math.log10(n + 1) / 6 * 100, "measured",
                                f"YouTube reports ~{n:,} videos on this in the last 30 days"
                                + (f"; median top-result views {_views(yt['median_views'])}." if yt.get("median_views")
                                   else "."))
        same = sum(1 for v in yt["top"] if t and t <= words(v["title"]))
        out["originality"] = _c(100 - same * 10, "measured",
                                f"{same} of the top {len(yt['top'])} recent videos use all of these keywords.")
    else:
        out["competition"] = _c(None, "unknown", "Add YOUTUBE_API_KEY to count recent videos on this topic.")
        covered = [p for p in past_topics if t and len(t & words(p)) >= max(1, len(t) - 1)]
        out["originality"] = _c(35 if covered else 65, "estimate",
                                f"You already covered a close topic: “{covered[0]}”." if covered else
                                "Not in your past packages (YouTube's existing videos were not checked).")
    # relevance to the channel and its audience (keyword overlap with the profile you entered)
    niche = words(profile.get("niche", "")) | {w for p in profile.get("pillars", []) for w in words(p)}
    if niche:
        hit = len(t & niche)
        out["channel_relevance"] = _c(40 + 60 * min(1.0, hit / max(1, min(3, len(t)))), "estimate",
                                      f"{hit} keyword(s) shared with your niche and pillars.")
    else:
        out["channel_relevance"] = _c(None, "unknown", "Set your niche in Creator settings.")
    aud = words(profile.get("audience", ""))
    if aud:
        hit = len(t & aud)
        out["audience_relevance"] = _c(50 + 25 * min(2, hit), "estimate",
                                       f"{hit} keyword(s) shared with your audience description.")
    else:
        out["audience_relevance"] = _c(None, "unknown", "Describe your audience in Creator settings.")
    low = topic.lower()
    ease, why = 60, "general topic: standard talking-head or screen format"
    for pattern, e, w in FORMATS:
        if re.search(pattern, low):
            ease, why = e, w
            break
    out["production_difficulty"] = _c(ease, "estimate", f"Rule on the wording: {why}.")
    return out


def overall(crit: dict[str, dict]) -> dict:
    known = {k: c for k, c in crit.items() if c["score"] is not None}
    wsum = sum(WEIGHTS[k] for k in known)
    score = round(sum(WEIGHTS[k] * c["score"] for k, c in known.items()) / wsum) if wsum else 0
    measured = sum(WEIGHTS[k] for k, c in crit.items() if c["basis"] == "measured")
    conf = round(measured / sum(WEIGHTS.values()), 2)
    return {"score": score, "confidence": conf,
            "confidence_label": "high" if conf >= 0.6 else "medium" if conf >= 0.35 else "low"}


def suggest_format(topic: str, crit: dict[str, dict]) -> str:
    low = topic.lower()
    growth = crit.get("growth_potential", {}).get("score")
    if re.search(FORMATS[2][0], low) or (growth is not None and growth >= 75):
        return "Short within 48 hours, then a long video if it keeps rising"
    if re.search(FORMATS[0][0], low):
        return "Long video (15-25 min) with chapters, cut 2-3 Shorts from it"
    return "Long video (8-12 min) + 1 Short + 1 Reel"


def score(topic: str, sig: dict, profile: dict, past_topics: list[str]) -> dict:
    crit = criteria(topic, sig, profile, past_topics)
    return {**overall(crit), "criteria": crit, "format": suggest_format(topic, crit)}
