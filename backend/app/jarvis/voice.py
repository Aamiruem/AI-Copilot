"""JARVIS neural voice: natural male text-to-speech through Microsoft's online neural voices (the `edge-tts`
package — the same voices as Edge's Read Aloud). Returns MP3 that the browser plays through its Web Audio chain
(clarity EQ -> loudness normalization -> volume/boost -> limiter), which is what makes the voice loud and clear;
the browser's own speechSynthesis can neither be amplified past 100% nor processed.

Privacy: the text being spoken is sent to that online service. Users who do not want that pick the on-device
"browser" engine in the Voice tab. Nothing here records the microphone."""

import asyncio
import hashlib
import re
import threading
from collections import OrderedDict
from pathlib import Path

import httpx

from ..config import DATA_DIR
from . import gemini_voice

try:  # optional dependency: without it JARVIS falls back to the browser voice
    import edge_tts
except ImportError:  # pragma: no cover - depends on the installation
    edge_tts = None

# Personalities (male and female): voice + prosody. rate in %, pitch in Hz (relative to the voice's natural delivery).
PERSONAS: dict[str, dict] = {
    # "gemini" = the voice Gemini speaks with; "voice" is the neural one that takes over when Gemini cannot
    "gemini": {"label": "Gemini lifelike (male)", "voice": "en-US-BrianMultilingualNeural", "rate": 0, "pitch": 0,
               "gemini": "Charon", "about": "The most human voice. Speaks English, Hindi and Hinglish; uses the "
               "connected Gemini key, with Human as the stand-in."},
    "gemini_female": {"label": "Gemini lifelike (female)", "voice": "en-US-AriaNeural", "rate": 0, "pitch": 0,
                      "gemini": "Sulafat", "about": "Warm female Gemini voice in English, Hindi and Hinglish."},
    "human": {"label": "Human", "voice": "en-US-BrianMultilingualNeural", "rate": 0, "pitch": 0,
              "about": "Casual, sincere American voice that sounds like a person, not an announcer."},
    "professional": {"label": "JARVIS Professional", "voice": "en-GB-RyanNeural", "rate": 0, "pitch": -2,
                     "about": "Sophisticated British delivery, measured and precise."},
    # original robotic voice: deep, slow and even; the browser adds ULTRON's metallic effect (warp) on top
    "ultron": {"label": "ULTRON (original metallic)", "voice": "en-US-ChristopherNeural", "rate": -8, "pitch": -12,
               "about": "Deep, slow, machine-cold voice. ULTRON pages add the metallic effect on top."},
    "deep": {"label": "JARVIS Deep", "voice": "en-US-ChristopherNeural", "rate": -6, "pitch": -14,
             "about": "Deep, powerful male voice with weight in every word."},
    "natural": {"label": "JARVIS Natural", "voice": "en-IN-PrabhatNeural", "rate": 0, "pitch": 0,
                "about": "Friendly Indian-English voice, reads Hinglish naturally."},
    "command": {"label": "JARVIS Command", "voice": "en-US-GuyNeural", "rate": 4, "pitch": -6,
                "about": "Authoritative and confident — briefings and alerts."},
    "calm": {"label": "JARVIS Calm", "voice": "en-GB-ThomasNeural", "rate": -10, "pitch": -4,
             "about": "Relaxed and reassuring, a slower pace."},
    "friendly": {"label": "Friendly assistant", "voice": "en-IN-NeerjaNeural", "rate": 2, "pitch": 0,
                 "about": "Warm, conversational Indian-English female voice."},
    "energetic": {"label": "Energetic creator", "voice": "en-US-AndrewNeural", "rate": 10, "pitch": 2,
                  "about": "Upbeat and punchy, made for Shorts and Reels."},
    "executive": {"label": "Corporate executive", "voice": "en-GB-SoniaNeural", "rate": -2, "pitch": -2,
                  "about": "Poised British female voice for reports and briefings."},
    "instructor": {"label": "Educational instructor", "voice": "en-IN-PrabhatNeural", "rate": -6, "pitch": 0,
                   "about": "Clear and patient, paced for learning."},
    "news": {"label": "News presenter", "voice": "en-US-AriaNeural", "rate": 4, "pitch": 0,
             "about": "Crisp, confident headline delivery."},
}
# language choice -> voice that replaces the persona's (prosody stays). "auto" keeps the persona voice for
# English and switches to the Hindi voice when the text is in Devanagari.
LANG_VOICES = {"en-IN": "en-IN-PrabhatNeural", "hi-IN": "hi-IN-MadhurNeural"}
HINDI_VOICE = "hi-IN-MadhurNeural"
LANGUAGES = [
    ("auto", "Auto (English / Hindi)"),
    ("en-IN", "English — Indian accent"),
    ("en-GB", "English — British"),
    ("en-US", "English — American"),
    ("hi-IN", "Hindi"),
]
_DEVANAGARI = re.compile(r"[ऀ-ॿ]")
_cache: OrderedDict[str, bytes] = OrderedDict()
_CACHE_BYTES = 40 * 1024 * 1024


class VoiceError(Exception):
    pass


def available() -> bool:
    return edge_tts is not None


def is_hindi(text: str) -> bool:
    chars = [c for c in text if c.isalpha()]
    return bool(chars) and sum(bool(_DEVANAGARI.match(c)) for c in chars) / len(chars) > 0.3


_HINGLISH = re.compile(r"\b(?:hai|hain|nahi|nahin|kya|kyun|kaise|aap|aapka|aapke|aapki|mujhe|mera|meri|karo|karna|karke|"
                       r"kar|raha|rahe|rahi|abhi|aur|lekin|bhi|kuch|sab|theek|accha|haan|chahiye|wala|liye|"
                       r"tha|thi|hoga|hogi|ho|ka|ki|ke|ko|se|mein|main|yeh|woh|ab|pehle)\b", re.I)


def is_hinglish(text: str) -> bool:
    """Hindi written in Latin letters: an Indian voice reads it properly, an American one does not."""
    words = re.findall(r"[A-Za-z']+", text)
    return len(words) >= 3 and len(_HINGLISH.findall(text)) / len(words) >= 0.25


def pick_voice(persona: str, lang: str, text: str) -> str:
    p = PERSONAS.get(persona, PERSONAS["professional"])
    if lang == "auto":
        if is_hindi(text):
            return HINDI_VOICE
        return LANG_VOICES["en-IN"] if is_hinglish(text) and not p["voice"].startswith("en-IN") else p["voice"]
    if lang in LANG_VOICES:
        return LANG_VOICES[lang]
    if lang in ("en-GB", "en-US") and not p["voice"].startswith(lang):
        return "en-GB-RyanNeural" if lang == "en-GB" else "en-US-ChristopherNeural"
    return p["voice"]


def media_type(audio: bytes) -> str:
    return "audio/wav" if audio[:4] == b"RIFF" else "audio/mpeg"


def clean_for_speech(text: str) -> str:
    """Markdown and URLs read badly aloud: drop code blocks, links' targets, symbols and bare URLs."""
    t = re.sub(r"```[\s\S]*?```", " (code omitted) ", text)
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)
    t = re.sub(r"https?://\S+", " link ", t)
    t = re.sub(r"[`*_#>|~]", "", t)
    return re.sub(r"\s+", " ", t).strip()[:1500]


def _cache_put(key: str, data: bytes) -> None:
    _cache[key] = data
    _cache.move_to_end(key)
    while sum(len(v) for v in _cache.values()) > _CACHE_BYTES:
        _cache.popitem(last=False)


async def synthesize(text: str, persona: str = "professional", lang: str = "auto", rate: int = 0, pitch: int = 0) -> bytes:
    """Audio (MP3, or WAV from Gemini) for `text`. rate/pitch are the user's adjustments on top of the persona's prosody."""
    p = PERSONAS.get(persona, PERSONAS["professional"])
    if p.get("gemini") and (spoken := clean_for_speech(text)):
        gkey = hashlib.sha256(f"{persona}|{rate}|{spoken}".encode()).hexdigest()
        if gkey in _cache:
            _cache.move_to_end(gkey)
            return _cache[gkey]
        if data := await gemini_voice.synthesize(spoken, p["gemini"], rate):
            _cache_put(gkey, data)
            return data
    if edge_tts is None:
        raise VoiceError("Neural voice is not installed on the server (pip install edge-tts). Using the browser voice.")
    text = clean_for_speech(text)
    if not text:
        raise VoiceError("Nothing to say.")
    voice = pick_voice(persona, lang, text)
    r = max(-50, min(50, p["rate"] + rate))
    hz = max(-30, min(30, p["pitch"] + pitch))
    key = hashlib.sha256(f"{voice}|{r}|{hz}|{text}".encode()).hexdigest()
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    async def run() -> bytes:
        com = edge_tts.Communicate(text, voice, rate=f"{r:+d}%", pitch=f"{hz:+d}Hz")
        out = bytearray()
        async for chunk in com.stream():
            if chunk["type"] == "audio":
                out += chunk["data"]
        return bytes(out)

    audio, last = b"", None
    for attempt in range(2):  # the online service drops a connection now and then: one quick retry
        try:
            audio = await asyncio.wait_for(run(), timeout=15)
            break
        except Exception as exc:  # noqa: BLE001 - network / service errors: the client falls back to the browser voice
            last = exc
            if attempt == 0:
                await asyncio.sleep(0.3)
    if not audio and last is not None:
        if isinstance(last, TimeoutError):
            raise VoiceError("The neural voice service timed out.") from last
        raise VoiceError(f"Neural voice unavailable ({type(last).__name__}).") from last
    if not audio:
        raise VoiceError("The neural voice service returned no audio.")
    _cache_put(key, audio)
    return audio


# ------------------------------------------------------------------ Voice ID
class SpeakerModelError(Exception):
    pass


# WeSpeaker ResNet34, trained on VoxCeleb, by the WeSpeaker authors (CC BY 4.0), used unmodified
SPEAKER_URL = ("https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/"
               "voxceleb_resnet34_LM.onnx")
SPEAKER_SHA = "7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068"
_speaker_lock = threading.Lock()


def speaker_model() -> Path:
    """The model file on this server, downloaded once and used only when its checksum is the published one."""
    path = DATA_DIR / "models" / "voxceleb_resnet34_LM.onnx"
    with _speaker_lock:
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == SPEAKER_SHA:
            return path
        try:
            r = httpx.get(SPEAKER_URL, follow_redirects=True, timeout=120)
            r.raise_for_status()
        except httpx.HTTPError as exc:
            raise SpeakerModelError("The voice model could not be downloaded. Check the internet and try again.") from exc
        if hashlib.sha256(r.content).hexdigest() != SPEAKER_SHA:
            raise SpeakerModelError("The voice model that arrived is not the published one, so I did not use it.")
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".part")
        tmp.write_bytes(r.content)
        tmp.replace(path)
        return path
