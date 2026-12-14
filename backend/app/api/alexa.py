"""Alexa Skills Kit endpoint: signed requests, Google account linking and Autopilot voice answers."""
from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import re
from typing import Any

import httpx
from ask_sdk_core.dispatch_components import AbstractRequestHandler
from ask_sdk_core.skill_builder import SkillBuilder
from ask_sdk_core.utils import is_intent_name, is_request_type
from ask_sdk_model.ui import LinkAccountCard
from ask_sdk_webservice_support.verifier import AbstractVerifier, VerificationException
from ask_sdk_webservice_support.webservice_handler import WebserviceSkillHandler
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..jarvis import brain
from ..llm.providers import LLMError
from ..models import User
from ..security.oauth import google_enabled
from ..tools import ToolContext

router = APIRouter(prefix="/api/alexa", tags=["alexa"])
log = logging.getLogger("copilot.alexa")
_REQUEST_DB: contextvars.ContextVar[Session] = contextvars.ContextVar("alexa_request_db")
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
ASK_TIMEOUT_SECONDS = 4.5


class AlexaSkillIdVerifier(AbstractVerifier):
    """Reject valid Alexa requests that belong to a different skill."""

    def verify(self, headers: dict[str, Any], serialized_request_env: str, deserialized_request_env) -> None:
        context = getattr(deserialized_request_env, "context", None)
        system = getattr(context, "system", None)
        application = getattr(system, "application", None)
        application_id = getattr(application, "application_id", None)
        if not settings.alexa_skill_id or application_id != settings.alexa_skill_id:
            raise VerificationException("Alexa skill application id did not match.")


def _request_db() -> Session:
    try:
        return _REQUEST_DB.get()
    except LookupError as exc:
        raise RuntimeError("Alexa request database context is unavailable.") from exc


def _access_token(handler_input) -> str:
    envelope = handler_input.request_envelope
    context = getattr(envelope, "context", None)
    system = getattr(context, "system", None)
    linked_user = getattr(system, "user", None)
    token = getattr(linked_user, "access_token", None)
    if token:
        return token
    session = getattr(envelope, "session", None)
    session_user = getattr(session, "user", None)
    return getattr(session_user, "access_token", None) or ""


def _linked_user(db: Session, access_token: str) -> User | None:
    if not access_token:
        return None
    response = httpx.get(
        GOOGLE_USERINFO_URL,
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=2.0,
    )
    if response.status_code in (401, 403):
        return None
    if not response.is_success:
        raise httpx.HTTPStatusError(
            f"Google userinfo returned HTTP {response.status_code}.",
            request=response.request,
            response=response,
        )
    try:
        identity = response.json()
    except ValueError as exc:
        raise ValueError("Google userinfo returned invalid JSON.") from exc
    subject = identity.get("sub") if isinstance(identity, dict) else None
    if not isinstance(subject, str) or not subject:
        return None
    user = db.query(User).filter(User.google_sub == subject, User.is_active.is_(True)).first()
    return user


def _link_response(handler_input, message: str):
    return (
        handler_input.response_builder.speak(message)
        .set_card(LinkAccountCard())
        .set_should_end_session(True)
        .response
    )


def _require_linked_user(handler_input) -> User | None:
    token = _access_token(handler_input)
    if not token:
        return None
    return _linked_user(_request_db(), token)


def _get_linked_user(handler_input) -> tuple[User | None, Any | None]:
    try:
        return _require_linked_user(handler_input), None
    except (httpx.RequestError, httpx.HTTPStatusError, ValueError):
        log.warning("Alexa account verification failed; token was not logged.")
        response = (
            handler_input.response_builder
            .speak("I can't verify your Google account right now. Please try again later.")
            .set_should_end_session(True)
            .response
        )
        return None, response


def _clean_speech(text: str) -> str:
    text = re.sub(r"```[\s\S]*?```", "Code omitted.", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"[`*_#>|]", "", text)
    return text.strip()[:2500]


def _history(handler_input) -> list[dict[str, str]]:
    try:
        entries = handler_input.attributes_manager.session_attributes.get("history", [])
    except (AttributeError, TypeError):
        return []
    if not isinstance(entries, list):
        return []
    return [
        {"role": item["role"], "content": item["content"][:2000]}
        for item in entries[-8:]
        if isinstance(item, dict)
        and item.get("role") in {"user", "assistant"}
        and isinstance(item.get("content"), str)
    ]


def _run_alexa_question(db: Session, user: User, text: str, history: list[dict[str, str]]) -> dict:
    async def run() -> dict:
        return await asyncio.wait_for(
            brain.ask(
                db,
                user,
                text[:4000],
                history,
                ToolContext(db=db, user_id=user.id, agent="alexa"),
                assistant_name="alexa",
            ),
            timeout=ASK_TIMEOUT_SECONDS,
        )

    return asyncio.run(run())


def _answer_text(result: dict) -> str:
    actions = result.get("actions") or []
    unsupported = [
        action
        for action in actions
        if action.get("type") != "link"
        and not (result.get("intent") == "remind" and action.get("type") == "timer")
    ]
    if unsupported:
        return (
            "I can prepare that in the Autopilot app, but I can't perform that app or computer action from an Echo. "
            "It has not been performed. Open Autopilot to review and continue."
        )
    reply = result.get("reply")
    if not isinstance(reply, str) or not reply.strip():
        return "I couldn't prepare an answer. Please try again in the Autopilot app."
    return _clean_speech(reply)


class LaunchHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_request_type("LaunchRequest")(handler_input)

    def handle(self, handler_input):
        user, error_response = _get_linked_user(handler_input)
        if error_response is not None:
            return error_response
        if user is None:
            return _link_response(
                handler_input,
                "Link the Google account you use with Autopilot in the Alexa app before I can access your workspace.",
            )
        name = (user.name or "").split(" ")[0] or "there"
        return handler_input.response_builder.speak(
            f"Hello, {name}. I'm Alexa, your Autopilot assistant. What can I help you with?"
        ).ask("What would you like help with?").response


class AskHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_intent_name("AskIntent")(handler_input)

    def handle(self, handler_input):
        user, error_response = _get_linked_user(handler_input)
        if error_response is not None:
            return error_response
        if user is None:
            return _link_response(
                handler_input,
                "Link the Google account you use with Autopilot in the Alexa app to continue.",
            )
        intent = handler_input.request_envelope.request.intent
        slot = (intent.slots or {}).get("query")
        question = (getattr(slot, "value", None) or "").strip()
        if not question:
            return handler_input.response_builder.speak("What would you like help with?").ask(
                "What would you like help with?"
            ).response
        history = _history(handler_input)
        try:
            result = _run_alexa_question(_request_db(), user, question, history)
        except TimeoutError:
            reply = "I couldn't finish in time to confirm that. Check Autopilot before repeating the request."
        except LLMError:
            reply = "The AI service couldn't answer right now. Please try again shortly."
        else:
            reply = _answer_text(result)
            history.extend(({"role": "user", "content": question[:2000]},
                            {"role": "assistant", "content": reply[:2000]}))
            handler_input.attributes_manager.session_attributes["history"] = history[-8:]
        return handler_input.response_builder.speak(reply).ask("What else can I help with?").response


class HelpHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_intent_name("AMAZON.HelpIntent")(handler_input)

    def handle(self, handler_input):
        return handler_input.response_builder.speak(
            "Ask me questions about your Autopilot workspace, tasks, reminders, or research. "
            "For actions on your computer, use the Alexa assistant inside the Autopilot app."
        ).ask("What would you like help with?").response


class StopHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_intent_name("AMAZON.StopIntent")(handler_input) or is_intent_name("AMAZON.CancelIntent")(
            handler_input
        )

    def handle(self, handler_input):
        return handler_input.response_builder.speak("Goodbye.").set_should_end_session(True).response


class FallbackHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_intent_name("AMAZON.FallbackIntent")(handler_input)

    def handle(self, handler_input):
        return handler_input.response_builder.speak(
            "I didn't catch that. Ask about your Autopilot workspace, or use the Alexa assistant in the app "
            "for computer actions."
        ).ask("What would you like help with?").response


class SkillIdErrorHandler(AbstractRequestHandler):
    def can_handle(self, handler_input) -> bool:
        return is_intent_name("AMAZON.NavigateHomeIntent")(handler_input)

    def handle(self, handler_input):
        return handler_input.response_builder.speak("I can't open the Autopilot app from an Echo.").response


_skill_builder = SkillBuilder()
_skill_builder.add_request_handler(LaunchHandler())
_skill_builder.add_request_handler(AskHandler())
_skill_builder.add_request_handler(HelpHandler())
_skill_builder.add_request_handler(StopHandler())
_skill_builder.add_request_handler(FallbackHandler())
_skill_builder.add_request_handler(SkillIdErrorHandler())
_skill_handler = WebserviceSkillHandler(skill=_skill_builder.create(), verifiers=[AlexaSkillIdVerifier()])


def _dispatch(headers: dict[str, str], body: str) -> str:
    db = SessionLocal()
    token = _REQUEST_DB.set(db)
    try:
        return _skill_handler.verify_request_and_dispatch(headers, body)
    finally:
        _REQUEST_DB.reset(token)
        db.close()


@router.post("/skill")
async def alexa_skill(request: Request):
    """Public Alexa Skills Kit endpoint. Signature and skill ID checks are mandatory."""
    if not settings.alexa_skill_id:
        raise HTTPException(503, "Set ALEXA_SKILL_ID to enable the Echo Skill.")
    if not google_enabled():
        raise HTTPException(503, "Configure Google sign-in before enabling Alexa account linking.")
    raw_body = await request.body()
    if len(raw_body) > 32768:
        raise HTTPException(413, "Alexa request is too large.")
    try:
        body = raw_body.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(400, "Alexa request must be UTF-8 JSON.") from exc
    try:
        response_body = await asyncio.to_thread(_dispatch, dict(request.headers), body)
    except VerificationException as exc:
        raise HTTPException(400, "Alexa request verification failed.") from exc
    except (json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(400, "Alexa request was invalid.") from exc
    return Response(content=response_body, media_type="application/json")
