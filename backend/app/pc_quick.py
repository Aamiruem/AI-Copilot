"""Everyday PC commands Autopilot does itself in milliseconds, with no AI and no other program: volume, brightness,
media keys, show desktop, screenshots, copy, paste, save and undo, the size of the window in front, the usual folders,
how the PC is doing, Windows Settings pages, every installed app (pc_apps.py), well-known sites, searches, the time and
locking the PC. In English and Hinglish.

The WHOLE sentence must be one of these commands. "volume 40" is one; "write about volume 40" is not, and goes on to
Jiwa or the AI. The caller has already checked that this PC may be controlled. Nothing here can delete a file, send,
buy or close anything (cut and paste are what the person asked for, and undo takes them back); a search goes to a fixed
address with the words encoded into it.
"""
from __future__ import annotations

import os
import re
import sys
import time
from datetime import datetime
from urllib.parse import quote_plus

from . import pc_apps
from .jarvis import pcinfo
from .services import control
from .ultron import system

GO = r"(?:please\s+)?"
END = r"(?:\s+(?:please|karo|kar do|kardo|kar dijiye))?"
OPEN = r"(?:open|launch|start|show|go to)\s+(?:the\s+|my\s+)?"
KHOLO = r"\s+(?:ko\s+)?(?:kholo|khol do|open karo|open kar do|dikhao)"

SETTINGS = {
    "network-wifi": ("Wi-Fi", r"wi-?\s?fi"), "bluetooth": ("Bluetooth", r"bluetooth"),
    "display": ("Display", r"display|screen|brightness"), "sound": ("Sound", r"sound|audio|volume"),
    "windowsupdate": ("Windows Update", r"windows update|update"), "appsfeatures": ("Apps", r"apps?|installed apps"),
    "batterysaver": ("Battery", r"battery"), "storagesense": ("Storage", r"storage|disk"),
    "network-status": ("Network", r"network|internet"), "privacy": ("Privacy", r"privacy"),
    "notifications": ("Notifications", r"notifications?"), "personalization": ("Personalisation", r"wallpaper|theme|personali[sz]ation"),
    "mousetouchpad": ("Mouse", r"mouse|touchpad"), "dateandtime": ("Date and time", r"date and time|date|time"),
    "privacy-microphone": ("Microphone", r"mic|microphone"), "privacy-webcam": ("Camera", r"camera|webcam"),
}
SITES = {
    "youtube": "https://www.youtube.com/", "google": "https://www.google.com/", "gmail": "https://mail.google.com/",
    "google maps": "https://maps.google.com/", "maps": "https://maps.google.com/", "google drive": "https://drive.google.com/",
    "google calendar": "https://calendar.google.com/", "github": "https://github.com/", "linkedin": "https://www.linkedin.com/",
    "instagram": "https://www.instagram.com/", "facebook": "https://www.facebook.com/", "twitter": "https://x.com/",
    "x": "https://x.com/", "whatsapp web": "https://web.whatsapp.com/", "chatgpt": "https://chatgpt.com/",
    "gemini": "https://gemini.google.com/", "claude": "https://claude.ai/", "netflix": "https://www.netflix.com/",
    "amazon": "https://www.amazon.in/", "flipkart": "https://www.flipkart.com/", "kaggle": "https://www.kaggle.com/",
    "stack overflow": "https://stackoverflow.com/", "wikipedia": "https://www.wikipedia.org/",
}
SEARCH = {"youtube": "https://www.youtube.com/results?search_query=", "google": "https://www.google.com/search?q="}


def _rx(body: str) -> re.Pattern:
    return re.compile(rf"{GO}(?:{body}){END}", re.I)


_sites = "|".join(sorted(map(re.escape, SITES), key=len, reverse=True))
VOLUME = _rx(r"(?:set\s+)?(?:the\s+)?(?:pc\s+|system\s+)?(?:volume|awaaz)\s*(?:to|at|par|=)?\s*(\d{1,3})\s*(?:%|percent)?")
VOLUME_FULL = _rx(r"(?:full|max(?:imum)?) volume|volume (?:full|max(?:imum)?)")
VOLUME_STEP = _rx(r"(?:turn (?:the )?)?volume (up|down)|(?:turn (?:the )?volume )(up|down)|(increase|decrease) (?:the )?volume"
                  r"|(?:volume|awaaz) (badhao|kam)")
MUTE = _rx(r"(un)?mute(?: (?:the )?(?:pc|sound|volume))?|awaaz band")
BRIGHT = _rx(r"(?:set\s+)?(?:the\s+)?(?:screen\s+)?brightness\s*(?:to|at|par|=)?\s*(\d{1,3})\s*(?:%|percent)?")
MEDIA = {
    "media_next": _rx(r"next (?:song|track|gaana)|skip (?:this )?(?:song|track)|agla gaana(?: chalao)?"),
    "media_prev": _rx(r"previous (?:song|track)|last (?:song|track)|pichhla gaana(?: chalao)?"),
    "media_play_pause": _rx(r"(?:pause|resume|play)(?: (?:the )?(?:music|song|video))|gaana (?:roko|chalao)"),
}
LOCK = _rx(r"lock (?:the |my |this )?(?:pc|computer|screen|laptop)|(?:pc|computer|laptop) lock")
CLOCK = _rx(r"what(?:'s| is)? (?:the )?time(?: is it)?(?: now)?|(?:kitne baje|kitna time|time kya)(?: hai| hua| hua hai)?|time batao")
DAY = _rx(r"(?:what(?:'s| is)?|tell me) (?:the |today'?s )?(?:date|day)(?: is it)?(?: today)?|aaj (?:kya|kaun ?sa) (?:din|date)(?: hai)?")
SITE = _rx(rf"{OPEN}({_sites})(?: website| site)?|({_sites}){KHOLO}")
FIND = _rx(rf"(?:{OPEN}(?:google )?(?:chrome|edge|browser|google) and )?(?:search|google|look up)\s+(?:for\s+)?(.+?)"
           r"(?:\s+on\s+(youtube|google))?")
FIND_ON = _rx(rf"(?:{OPEN})?(youtube|google) (?:and|par|pe) (?:search|play)?\s*(?:for\s+)?(.+?)(?: search| chalao| dhundo)?")
PLAY = _rx(r"play\s+(.+?)\s+on\s+youtube|youtube (?:par|pe) (.+?) (?:chalao|bajao)")

WIN_KEY = 0x5B
DESKTOP = _rx(r"(?:show|go to) (?:the |my )?desktop|desktop dikhao|minimi[sz]e (?:all|everything)(?: windows)?|sab minimi[sz]e")
SHOT = _rx(r"(?:take |capture )?(?:a |the )?screen ?shot(?: (?:lo|le lo|of (?:the |my )?(?:screen|pc)))?")
TASK_VIEW = _rx(r"(?:show |open )?(?:task view|all (?:open )?windows)")
CTRL, ALT, SHIFT = 0x11, 0x12, 0x10
_this = r"(?: (?:it|this|that|the (?:file|document|text)|this (?:file|document)))?"
# what is said -> keys pressed together in the window in front, the answer, the step
KEYS = (
    (_rx(rf"copy{_this}|copy (?:the )?selection"), (CTRL, 0x43), "Copied.", "Copy"),
    (_rx(rf"paste{_this}(?: here)?|(?:yahan )?paste"), (CTRL, 0x56), "Pasted.", "Paste"),
    (_rx(rf"cut{_this}"), (CTRL, 0x58), "Cut.", "Cut"),
    (_rx(rf"undo{_this}|wapas karo"), (CTRL, 0x5A), "Undone.", "Undo"),
    (_rx(rf"redo{_this}"), (CTRL, 0x59), "Done again.", "Redo"),
    (_rx(rf"save{_this}"), (CTRL, 0x53), "I pressed Save.", "Save"),
    (_rx(r"(?:switch|next|change|previous|last) (?:the )?(?:window|app)|window badlo|dusr[ia] window"), (ALT, 0x09),
     "Switched to the other window.", "Switch window"),
    (_rx(r"(?:go )?full ?screen(?: mode)?|exit full ?screen"), (0x7A,), "Full screen switched.", "Full screen"),
    (_rx(r"(?:snap|move) (?:this |the )?(?:window )?(?:to the )?left(?: side)?"), (WIN_KEY, 0x25),
     "The window is on the left.", "Window to the left"),
    (_rx(r"(?:snap|move) (?:this |the )?(?:window )?(?:to the )?right(?: side)?"), (WIN_KEY, 0x27),
     "The window is on the right.", "Window to the right"),
    (_rx(r"(?:open |show )?(?:the )?clipboard(?: history)?"), (WIN_KEY, 0x56), "Here is your clipboard.", "Clipboard"),
    (_rx(r"(?:open |show )?(?:the )?start menu"), (WIN_KEY,), "Here is the Start menu.", "Start menu"),
)
_window = r"(?: (?:it|this|the|this window|the window|window|current window))?"
SIZES = (
    (_rx(rf"maximi[sz]e{_window}|(?:window )?bad[ai] karo"), 3, "Maximised.", "Maximise the window"),
    (_rx(rf"minimi[sz]e{_window}|(?:window )?chhot[ai] karo"), 6, "Minimised.", "Minimise the window"),
    (_rx(r"restore(?: (?:it|this|the|this window|the window|window))?"), 9, "Restored.", "Restore the window"),
)
FOLDERS = {"downloads": "Downloads", "documents": "Personal", "pictures": "My Pictures", "music": "My Music",
           "videos": "My Video", "recycle bin": "RecycleBinFolder"}
_folders = "|".join(FOLDERS)
FOLDER = _rx(rf"{OPEN}({_folders})(?: folder)?|({_folders})(?: folder)?{KHOLO}")
# only questions about THIS PC: "what is memory" is for the AI, "how much memory is free" is not
_part = r"battery|ram|memory|storage|disk|cpu|processor|pc|computer|laptop|system"
STATUS = _rx(rf"(?:(?:what(?:'s| is)|check|show|tell me|how is)\s+)?(?:(?:my|the|pc)\s+)?({_part})(?:\s+space)?\s+"
             r"(?:status|level|left|usage|percentage|kitn[ia] (?:hai|bachi hai|bacha hai))"
             r"|how (?:is|'s) my (pc|computer|laptop|battery)(?: doing)?|check (?:my |the )?(pc|computer|laptop|battery)"
             r"|how much (battery|ram|memory|storage|disk)(?: space)?(?: is| do i have)?(?: (?:left|free|available|used))")


APP = _rx(r"(?:open|launch|start|run)(?: up)?\s+(?:the\s+|my\s+)?(.+?)|(.+?)\s+(?:ko\s+)?(?:kholo|khol do|chalu karo|start karo)")


def _open(url: str) -> None:
    os.startfile(url)  # type: ignore[attr-defined]  # noqa: S606 - fixed https, ms-settings and shell: addresses only


def _find(site: str, words: str) -> tuple[str, str]:
    _open(SEARCH[site] + quote_plus(words[:200]))
    return f"Searching {site.capitalize()} for {words}.", f"Search {site.capitalize()}: {words}"


def _apps(t: str) -> tuple[str, str] | None:
    """Open the app, or every app and site, that `t` names. All of them must be known, else nothing is opened."""
    m = APP.fullmatch(t)
    if not m:
        return None
    said = m[1] or m[2]
    whole = pc_apps.find(said)
    parts = [said] if whole else [p for p in re.split(r"\s*,\s*(?:and\s+|aur\s+)?|\s+(?:and|aur|plus)\s+", said) if p]
    if len(parts) > 6:
        return None
    todo = []
    for part in parts:
        site = SITES.get(part.lower())
        hit = whole or ([] if site else pc_apps.find(part))
        if len(hit) > 1:
            options = ", ".join(a["name"] for a in hit)
            return f"Which one do you mean: {options}?", ""
        if not hit and not site:
            return None
        todo.append((hit[0]["name"], hit[0]) if hit else (part.title(), site))
    for _name, what in todo:
        _open(what) if isinstance(what, str) else pc_apps.start(what)
    listed = " and ".join(filter(None, [", ".join(n for n, _ in todo[:-1]), todo[-1][0]]))
    return f"Opening {listed}.", f"Open {listed}"


def _do(t: str) -> tuple[str, str] | None:
    """(what to say, the step) of a command that was carried out, or None when `t` is not one of them."""
    if m := VOLUME.fullmatch(t):
        return system.set_volume(int(m[1])), "Set the volume"
    if VOLUME_FULL.fullmatch(t):
        return system.set_volume(100), "Set the volume"
    if m := VOLUME_STEP.fullmatch(t):
        up = next(g for g in m.groups() if g).lower() in ("up", "increase", "badhao")
        return system.volume_step(up, 5), "Change the volume"
    if MUTE.fullmatch(t):
        return system.media("volume_mute"), "Mute or unmute"
    if m := BRIGHT.fullmatch(t):
        return system.set_brightness(int(m[1])), "Set the brightness"
    for action, rx in MEDIA.items():
        if rx.fullmatch(t):
            return system.media(action), "Media key"
    if DESKTOP.fullmatch(t):
        system.combo(WIN_KEY, 0x44)  # Windows + D
        return "Here is your desktop.", "Show the desktop"
    if SHOT.fullmatch(t):
        system.combo(WIN_KEY, 0x2C)  # Windows + Print Screen: Windows saves the picture itself
        return "Screenshot taken. It is in Pictures, in the Screenshots folder.", "Take a screenshot"
    if TASK_VIEW.fullmatch(t):
        system.combo(WIN_KEY, 0x09)
        return "These are your open windows.", "Show all windows"
    for rx, keys, said, step in KEYS:
        if rx.fullmatch(t):
            system.combo(*keys)
            return said, step
    for rx, how, said, step in SIZES:
        if rx.fullmatch(t):
            system.size_window(how)
            return said, step
    if m := FOLDER.fullmatch(t):
        name = (m[1] or m[2]).lower()
        _open(f"shell:{FOLDERS[name]}")
        return f"{name.capitalize()} is open.", f"Open {name}"
    if m := STATUS.fullmatch(t):
        part = next(g for g in m.groups() if g).lower()
        ask = {"battery": "battery", "ram": "ram usage", "memory": "memory usage", "storage": "how much storage",
               "disk": "how much storage"}.get(part, "system status")
        if a := pcinfo.answer(ask):
            return a["reply"], "Read this PC's status"
    if LOCK.fullmatch(t):
        return system.lock(), "Lock the PC"
    now = datetime.now()
    if CLOCK.fullmatch(t):
        return f"It is {now.strftime('%I:%M %p').lstrip('0')}.", "Read the clock"
    if DAY.fullmatch(t):
        return f"Today is {now.strftime('%A')}, {now.day} {now.strftime('%B %Y')}.", "Read the date"
    for page, (name, words) in SETTINGS.items():
        if re.fullmatch(rf"{GO}(?:{OPEN}(?:{words}) settings?|(?:{words}) settings?(?:{KHOLO})?){END}", t, re.I):
            _open(f"ms-settings:{page}")
            return f"{name} settings are open.", f"Open {name} settings"
    if re.search(r"\bapp\b", t, re.I) and (done := _apps(t)):  # "open the whatsapp app", not its website
        return done
    if m := SITE.fullmatch(t):
        name = (m[1] or m[2]).lower()
        _open(SITES[name])
        return f"{name.title() if name != 'x' else 'X'} is open.", f"Open {name}"
    if m := PLAY.fullmatch(t):
        return _find("youtube", m[1] or m[2])
    if m := FIND.fullmatch(t):
        return _find((m[2] or "google").lower(), m[1])
    if m := FIND_ON.fullmatch(t):
        return _find(m[1].lower(), m[2])
    return _apps(t)


def run(text: str) -> dict | None:
    """Do `text` when it is exactly one of these commands and say how it ended; None when it is not."""
    if sys.platform != "win32" or control.is_halted():
        return None
    started = time.perf_counter()
    try:
        done = _do(re.sub(r"\s+", " ", (text or "").replace("’", "'")).strip(" .!?,।"))
    except (system.SystemError_, OSError) as exc:
        return {"reply": f"That did not work on your PC: {exc}", "status": "failed", "steps": [text]}
    if not done:
        return None
    if not done[1]:  # a question back: nothing was opened
        return {"reply": done[0], "status": "pending", "steps": [text]}
    return {"reply": done[0], "status": "ok", "steps": [done[1]], "ms": round((time.perf_counter() - started) * 1000)}
