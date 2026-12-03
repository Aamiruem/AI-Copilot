"""Twilio Programmable Voice: outbound/inbound calls, speech recognition (<Gather input="speech">), neural
text-to-speech (<Say> with Google / Amazon Polly neural voices for Indian English and Hindi), transfer (<Dial>)
and signed status callbacks. Every webhook is verified with X-Twilio-Signature before it is trusted.

Call status shown in the UI comes ONLY from Twilio's status callbacks: a call is "connected" when Twilio reports
`in-progress`, never earlier.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from xml.sax.saxutils import escape

import httpx

from ..config import settings

TWILIO_API = "https://api.twilio.com/2010-04-01"
TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests inject a MockTransport
LANG_CODE = {"en": "en-IN", "hi": "hi-IN"}

# Twilio CallStatus -> our status (only these transitions are allowed to set "connected")
STATUS_MAP = {"queued": "initiating", "initiated": "initiating", "ringing": "ringing", "in-progress": "connected",
              "completed": "completed", "busy": "failed", "no-answer": "failed", "failed": "failed",
              "canceled": "cancelled"}


class TelephonyError(RuntimeError):
    pass


def configured() -> bool:
    return bool(settings.twilio_account_sid and settings.twilio_auth_token and voice_number()
                and settings.public_api_url.startswith("https://"))


def voice_number() -> str:
    return settings.twilio_voice_number or settings.twilio_from_number


def status_detail() -> dict:
    missing = [name for name, ok in (("TWILIO_ACCOUNT_SID", settings.twilio_account_sid),
                                     ("TWILIO_AUTH_TOKEN", settings.twilio_auth_token),
                                     ("TWILIO_VOICE_NUMBER", voice_number()),
                                     ("PUBLIC_API_URL (https)", settings.public_api_url.startswith("https://")))
               if not ok]
    return {"provider": "twilio", "configured": not missing, "missing": missing, "number": voice_number(),
            "voices": {"en": settings.voice_en, "hi": settings.voice_hi}}


def _url(path: str, call_id: str) -> str:
    return f"{settings.public_api_url.rstrip('/')}{path}?call_id={call_id}"


def signature(url: str, params: dict[str, str]) -> str:
    payload = url + "".join(f"{k}{params[k]}" for k in sorted(params))
    return base64.b64encode(hmac.new(settings.twilio_auth_token.encode(), payload.encode(),
                                     hashlib.sha1).digest()).decode()


def verify(path_with_query: str, params: dict[str, str], header: str) -> bool:
    if not settings.twilio_auth_token or not settings.public_api_url:
        return False
    url = settings.public_api_url.rstrip("/") + path_with_query
    return hmac.compare_digest(signature(url, params), header or "")


# ------------------------------------------------------------------------- TwiML
def lang_code(lang: str) -> str:
    """Twilio speech/TTS language for one of playbooks.LANGUAGES (en-IN when unknown)."""
    from .playbooks import LANGUAGES

    return LANG_CODE.get(lang) or LANGUAGES.get(lang, LANGUAGES["en"])[1]


def _voice(lang: str, gender: str = "female") -> str:
    """The <Say> voice for a language. Google voices: -A is female, -B male (en-IN/hi-IN Neural2 and the Indian
    Standard voices), so a male assistant swaps the suffix; other voice names are used as configured."""
    from .playbooks import LANGUAGES

    if lang == "hi":
        name = settings.voice_hi
    elif lang in LANGUAGES and LANGUAGES[lang][2]:
        name = LANGUAGES[lang][2]
    else:
        name = settings.voice_en
    if gender == "male" and name.startswith("Google.") and name.endswith("-A"):
        name = name[:-2] + "-B"
    return name


def _say(text: str, lang: str, opts: dict | None = None) -> str:
    """<Say> with the assistant's voice; speaking rate through SSML <prosody> (supported by Google/Polly voices)."""
    opts = opts or {}
    body = escape(text)
    rate = int(opts.get("rate") or 100)
    if rate != 100:
        body = f'<prosody rate="{max(70, min(130, rate))}%">{body}</prosody>'
    return (f'<Say voice="{escape(_voice(lang, opts.get("gender", "female")))}" language="{lang_code(lang)}">'
            f'{body}</Say>')


HEAD = '<?xml version="1.0" encoding="UTF-8"?><Response>'


def twiml_gather(call_id: str, text: str, lang: str, opts: dict | None = None) -> str:
    """Speak, then listen for speech. actionOnEmptyResult makes Twilio call back on silence too."""
    action = escape(_url("/api/voice/twilio/gather", call_id))
    return (HEAD +
            f'<Gather input="speech" action="{action}" method="POST" language="{lang_code(lang)}" '
            f'speechTimeout="auto" speechModel="phone_call" actionOnEmptyResult="true" '
            f'hints="refund,payment,order,delivery,OTP,login,human,stop calling,site visit,price,availability,'
            f'book,appointment,tomorrow,lakh,crore,BHK">{_say(text, lang, opts)}</Gather>'
            "</Response>")


def twiml_hangup(text: str, lang: str, opts: dict | None = None) -> str:
    return f'{HEAD}{_say(text, lang, opts)}<Hangup/></Response>'


def twiml_transfer(text: str, lang: str, numbers: str | list[str], call_id: str = "",
                   opts: dict | None = None) -> str:
    """Connect the caller to people. Several numbers ring together (the first to answer gets the call); each one
    first hears a short whisper with the caller's context (warm transfer). If nobody answers, /dial-done takes a
    voicemail instead of dropping the caller."""
    numbers = [numbers] if isinstance(numbers, str) else numbers
    numbers = [n for n in numbers if n][:5]
    say = _say(text, lang, opts) if text else ""
    if not numbers:
        return f"{HEAD}{say}<Hangup/></Response>"
    if not call_id:
        return f'{HEAD}{say}<Dial timeout="30">{escape(numbers[0])}</Dial></Response>'
    action = escape(_url("/api/voice/twilio/dial-done", call_id))
    whisper = escape(_url("/api/voice/twilio/whisper", call_id))
    targets = "".join(f'<Number url="{whisper}" method="POST">{escape(n)}</Number>' for n in numbers)
    return f'{HEAD}{say}<Dial timeout="25" action="{action}" method="POST">{targets}</Dial></Response>'


def twiml_say(text: str, lang: str = "en", opts: dict | None = None) -> str:
    """Plain speech (the whisper an agent hears before being connected)."""
    return f"{HEAD}{_say(text, lang, opts)}</Response>"


def twiml_voicemail(call_id: str, text: str, lang: str, opts: dict | None = None) -> str:
    action = escape(_url("/api/voice/twilio/voicemail-done", call_id))
    callback = escape(_url("/api/voice/twilio/recording", call_id))
    return (f'{HEAD}{_say(text, lang, opts)}<Record maxLength="120" playBeep="true" timeout="6" '
            f'action="{action}" method="POST" recordingStatusCallback="{callback}" '
            f'recordingStatusCallbackMethod="POST"/></Response>')


def twiml_reject() -> str:
    return f'{HEAD}<Reject reason="rejected"/></Response>'


def twiml_hold(call_id: str, text: str, lang: str, opts: dict | None = None) -> str:
    """Keep the caller on the line while a supervisor has paused the AI; re-checks every few seconds."""
    again = escape(_url("/api/voice/twilio/hold", call_id))
    say = _say(text, lang, opts) if text else ""
    return f'{HEAD}{say}<Pause length="8"/><Redirect method="POST">{again}</Redirect></Response>'


# ------------------------------------------------------------------ outbound call
async def place_call(call_id: str, to: str) -> str:
    """Ask Twilio to dial `to`. Returns the Call SID. Raises TelephonyError with Twilio's own message."""
    if not configured():
        raise TelephonyError("Phone calling is not configured (see Support settings for what is missing).")
    # a dict with a list value sends StatusCallbackEvent once per event (Twilio's repeated-parameter format)
    data = {"To": to, "From": voice_number(), "Url": _url("/api/voice/twilio/answer", call_id), "Method": "POST",
            "StatusCallback": _url("/api/voice/twilio/status", call_id), "StatusCallbackMethod": "POST",
            "Timeout": "30", "StatusCallbackEvent": ["initiated", "ringing", "answered", "completed"]}
    try:
        async with httpx.AsyncClient(timeout=20, transport=TRANSPORT) as client:
            resp = await client.post(f"{TWILIO_API}/Accounts/{settings.twilio_account_sid}/Calls.json", data=data,
                                     auth=(settings.twilio_account_sid, settings.twilio_auth_token))
    except httpx.HTTPError as exc:
        raise TelephonyError(f"Twilio unreachable ({type(exc).__name__}).") from exc
    body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    if resp.status_code >= 400:
        raise TelephonyError(f"Twilio error {body.get('code', resp.status_code)}: {body.get('message', resp.text[:200])}")
    return str(body.get("sid", ""))


async def _api(method: str, path: str, data: dict | None = None) -> httpx.Response:
    """One authenticated Twilio REST request; errors become TelephonyError with Twilio's own message."""
    if not configured():
        raise TelephonyError("Phone calling is not configured (see Support settings for what is missing).")
    try:
        async with httpx.AsyncClient(timeout=20, transport=TRANSPORT) as client:
            resp = await client.request(method, f"{TWILIO_API}/Accounts/{settings.twilio_account_sid}{path}",
                                        data=data, auth=(settings.twilio_account_sid, settings.twilio_auth_token))
    except httpx.HTTPError as exc:
        raise TelephonyError(f"Twilio unreachable ({type(exc).__name__}).") from exc
    if resp.status_code >= 400:
        body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
        raise TelephonyError(f"Twilio error {body.get('code', resp.status_code)}: "
                             f"{body.get('message', resp.text[:200])}")
    return resp


async def redirect_call(provider_sid: str, twiml: str) -> None:
    """Replace what a live call is doing (transfer now, put on hold, resume) - Twilio's call update API."""
    await _api("POST", f"/Calls/{provider_sid}.json", {"Twiml": twiml})


async def start_recording(provider_sid: str, call_id: str) -> str:
    """Record a live call (both sides). Returns the Recording SID; completion arrives at /recording."""
    resp = await _api("POST", f"/Calls/{provider_sid}/Recordings.json",
                      {"RecordingStatusCallback": _url("/api/voice/twilio/recording", call_id),
                       "RecordingStatusCallbackMethod": "POST", "RecordingChannels": "dual"})
    return str(resp.json().get("sid", ""))


async def stop_recording(provider_sid: str) -> None:
    await _api("POST", f"/Calls/{provider_sid}/Recordings/Twilio.CURRENT.json", {"Status": "stopped"})


async def delete_recording(recording_sid: str) -> None:
    try:
        await _api("DELETE", f"/Recordings/{recording_sid}.json")
    except TelephonyError as exc:
        if "404" not in str(exc):  # already gone at the provider: fine
            raise


async def fetch_recording(recording_sid: str) -> bytes:
    """The MP3 audio, fetched server-side so the provider URL and credentials never reach the browser."""
    resp = await _api("GET", f"/Recordings/{recording_sid}.mp3")
    return resp.content


async def hangup(provider_sid: str) -> None:
    if not (provider_sid and configured()):
        return
    async with httpx.AsyncClient(timeout=20, transport=TRANSPORT) as client:
        await client.post(f"{TWILIO_API}/Accounts/{settings.twilio_account_sid}/Calls/{provider_sid}.json",
                          data={"Status": "completed"}, auth=(settings.twilio_account_sid, settings.twilio_auth_token))


# ------------------------------------------------------------------------ SMS
def sms_configured() -> bool:
    return bool(settings.twilio_account_sid and settings.twilio_auth_token and settings.twilio_from_number)


async def send_sms(to: str, body: str) -> str:
    """Send one SMS through Twilio Messaging. Returns the Message SID. Raises TelephonyError."""
    if not sms_configured():
        raise TelephonyError("SMS is not configured (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER).")
    try:
        async with httpx.AsyncClient(timeout=20, transport=TRANSPORT) as client:
            resp = await client.post(f"{TWILIO_API}/Accounts/{settings.twilio_account_sid}/Messages.json",
                                     data={"To": to, "From": settings.twilio_from_number, "Body": body[:1500]},
                                     auth=(settings.twilio_account_sid, settings.twilio_auth_token))
    except httpx.HTTPError as exc:
        raise TelephonyError(f"Twilio unreachable ({type(exc).__name__}).") from exc
    data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
    if resp.status_code >= 400:
        raise TelephonyError(f"Twilio error {data.get('code', resp.status_code)}: {data.get('message', resp.text[:200])}")
    return str(data.get("sid", ""))
