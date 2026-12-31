"""Orders in everyday words. Two parts, so that "please open the YouTube" opens YouTube instead of being talked about:

1. plain()  "could you please open the YouTube for me", "youtube kholo", "यूट्यूब खोलो" -> "open youtube". No AI.
2. DO line  an order that no pattern knows goes to the model, which may answer with one line "DO: <command>". The real
            skill then runs that command. The model itself can do nothing, and its instructions say so: it must never
            claim that something was opened, played or sent."""

import re

_POLITE = re.compile(
    r"^(?:(?:hey|hi|hello|ok|okay|so|well|now|just|quickly|bhai|yaar|arre|zara|jaldi se|jaldi)[\s,]+"
    r"|jarvis[\s,!.:-]+|(?:please|kindly|pls|plz)[\s,]+"
    r"|(?:can|could|would|will) (?:you|u) (?:please |kindly |just |quickly )*"
    r"|i (?:want|need|would like)(?: you)? to |i'?d like(?: you)? to |i wanna |let'?s |go ahead and )", re.I)
_TAIL = re.compile(
    r"[\s,]+(?:please|pls|plz|for me|right now|now|quickly|jarvis|jaldi(?: se)?|na|yaar|bhai|thanks|thank you"
    r"|(?:in|on) (?:a |the |my )?(?:new tab|browser|pc|computer|laptop|system))$", re.I)
_ACT = re.compile(
    r"^(?:open|launch|start|play|set|remind|search|google|show|find|list|make|create|generate|prepare|organi[sz]e|"
    r"tidy|clean|weather|news|latest)\b", re.I)
_OPEN_HI = re.compile(
    r"^(.+?)(?: ko)? (?:khol(?:o|na|iye| do| dijiye| dena)?|(?:open|start|launch|chalu) (?:karo|kar do|kardo|kijiye|karna)"
    r"|खोलो|खोल दो|खोलिए|खोलना|(?:ओपन|चालू|स्टार्ट) (?:करो|कर दो|कीजिए))$", re.I)
_PLAY_HI = re.compile(
    r"^(.+?)(?: ko)? (?:baja(?:o|na|iye| do| dijiye)|chala(?:o|na|iye| do| dijiye)|suna(?:o|iye| do)"
    r"|play (?:karo|kar do|kardo|kijiye)|बजाओ|बजा दो|बजाइए|चलाओ|चला दो|सुनाओ|सुना दो|प्ले करो)$", re.I)
_FIND_HI = re.compile(
    r"^(.+?)(?: ko)? (?:search (?:karo|kar do|kardo)|dh(?:u|oo)ndh?o|सर्च करो|ढूंढो|ढूँढो|खोजो)$", re.I)
_NAMES_HI = {
    "यूट्यूब": "youtube", "यूटयूब": "youtube", "गूगल": "google", "जीमेल": "gmail", "व्हाट्सएप": "whatsapp",
    "व्हाट्सऐप": "whatsapp", "फेसबुक": "facebook", "इंस्टाग्राम": "instagram", "क्रोम": "chrome",
    "कैलकुलेटर": "calculator", "नोटपैड": "notepad", "गाना": "music", "गाने": "music", "म्यूजिक": "music",
    "संगीत": "music", "मौसम": "weather", "समाचार": "news", "खबर": "news", "खबरें": "news",
}
_SPOKEN = {"mausam": "weather", "samachar": "news", "khabar": "news", "khabrein": "news", "news": "news", "weather": "weather"}


def _known(target: str) -> str:
    """The name of a page, site or app Autopilot can open, or "". "the youtube website" -> "youtube"."""
    from .actions import APPS, PAGES, SITES

    names = APPS.keys() | PAGES.keys() | SITES.keys()
    t = re.sub(r"^(?:up |the |my |a )+", "", target.strip())
    for name in (t, re.sub(r" (?:website|web ?site|site|web|home ?page|page|app|application|dot com)$", "", t), t.replace(" ", "")):
        if name in names:
            return name
    return ""


def plain(text: str) -> str:
    """The same order in the short form the instant skills know, or "" when the text is not an order like that."""
    t = re.sub(r"[?!.।]+$", "", " ".join(text.split()))
    if not t or len(t) > 300:
        return ""
    for _ in range(4):
        shorter = _TAIL.sub("", _POLITE.sub("", t, count=1)).strip(" ,.!")
        if shorter == t or not shorter:
            break
        t = shorter
    if m := _OPEN_HI.match(t):
        name = _NAMES_HI.get(m[1], m[1])
        return f"open {_known(name.lower()) or name}"
    if m := _FIND_HI.match(t):
        return f"search for {m[1]}"
    if m := _PLAY_HI.match(t):
        name = _NAMES_HI.get(m[1], m[1]).lower()
        if name in _SPOKEN or name in _SPOKEN.values():
            return _SPOKEN.get(name, name)
        return f"open {_known(name)}" if _known(name) else ("" if "joke" in name else f"play {name}")
    if m := re.match(r"(?:open|launch|start)(?: up)? (.+)$", t, re.I):
        if name := _known(m[1].lower()):
            return f"open {name}"
    if re.match(r"play (?:(?:a|the) )?(?:game|chess|quiz|riddle|with)\b", t, re.I):
        return ""  # a game with JARVIS, not a video
    return t if _ACT.match(t) and t.lower() != text.strip().lower() else ""


def lone_open(text: str) -> str:
    """"open Spotify player": the name of a program to look for on this PC, or "" ("open a bank account" is not one)."""
    t = plain(text) or re.sub(r"[?!.]+$", "", text.strip())
    m = re.fullmatch(r"(?:open|launch) (?:the )?([\w.+&'-]+(?: [\w.+&'-]+){0,2})", t, re.I)
    if not m or re.match(r"(?:an?|my|your|his|her|our|their|this|that|it|them|up|in|to|with|for|source)\b", m[1], re.I):
        return ""
    return m[1]


# what the page itself can do on this PC (frontend lib/hands.js and deckVoice.js understand these words)
_PAGE = ("volume up", "volume down", "mute the sound", "pause the music", "resume the music", "next song", "previous song",
         "take a screenshot", "show my screen", "explain this screen", "minimize window", "maximize window", "close window",
         "switch window", "scroll up", "scroll down", "lock the computer", "open your eyes", "close your eyes",
         "check this for problems", "start watching", "stop watching", "take a photo", "listen for sounds",
         "go to sleep", "speak slower", "speak faster", "speak louder", "speak softer")
_SKILL = re.compile(
    r"^(?:open|play|search for|weather in|latest news|news about|set a timer for|remind me to|make a presentation about) ?\S*", re.I)
_DO = re.compile(r"^[\s`*\"]*DO:\s*(.+?)[\s`*\".]*$", re.I | re.S)


def guide(hands: bool) -> str:
    """The part of the system prompt that lets the model hand an order to a real skill."""
    more = f"; {'; '.join(_PAGE)}" if hands else ""
    return (
        "\nDoing things: your words do nothing by themselves. If the user's latest message asks you to do something that one of "
        "the commands below does, in any wording or language, answer with exactly one line and nothing else: DO: <command>\n"
        "Commands: open <website, app or page>; play <song, artist or video>; search for <words>; weather in <city>; "
        "latest news about <topic>; set a timer for <n> minutes; remind me to <what> in <n> minutes; "
        f"make a presentation about <topic>{more}.\n"
        "Only for an order given now: a question, a story or how-to advice gets a normal answer. If no command fits, say "
        "plainly that you cannot do that yourself and what the user can do. Never write that you are opening, playing, "
        "sending or doing something."
    )


def parse(reply: str) -> str:
    """The command in a "DO: ..." answer, or ""."""
    m = _DO.match(reply.strip().splitlines()[0]) if reply.strip() else None
    if not m:
        return ""
    # "open https://www.netflix.com" is the site we know by name
    site = re.fullmatch(r"open (?:https?://)?(?:www\.)?([\w-]+)\.(?:com|org|in)/?", m[1].strip(), re.I)
    return f"open {_known(site[1].lower())}" if site and _known(site[1].lower()) else m[1].strip()[:300]


def kind(command: str, said: str, hands: bool) -> str:
    """"skill" for the instant skills, "page" for something the page does on this PC, "" when it is not allowed."""
    low = command.lower()
    if hands and low in _PAGE:
        return "page"
    if not _SKILL.match(low):
        return ""
    # a web address must come from the user, never from a document or a picture the model was shown
    site = re.match(r"open (?:the )?(\S+\.\S+)$", low)
    return "" if site and site[1] not in said.lower() else "skill"


class Hold:
    """Streams an answer on, but keeps back the first letters until it is clear that it is not a "DO:" line."""

    def __init__(self, on_delta, on_reset):
        self._send, self._clear, self._kept, self._open = on_delta, on_reset, "", False

    async def delta(self, text: str) -> None:
        if self._open:
            return await self._send(text)
        self._kept += text
        if not "DO:".startswith(self._kept.lstrip(" \n`*\"")[:3].upper()):
            await self.flush()

    async def flush(self) -> None:
        kept, self._kept, self._open = self._kept, "", True
        if kept:
            await self._send(kept)

    async def reset(self) -> None:
        self._kept, self._open = "", False
        if self._clear is not None:
            await self._clear()
