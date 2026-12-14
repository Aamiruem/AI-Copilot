from types import SimpleNamespace

import httpx
import pytest
from ask_sdk_webservice_support.verifier import VerificationException

from app.api import alexa
from app.models import User


class FakeResponseBuilder:
    def __init__(self):
        self.speech = ""
        self.end_session = False

    def speak(self, speech):
        self.speech = speech
        return self

    def ask(self, _prompt):
        return self

    def set_card(self, _card):
        return self

    def set_should_end_session(self, should_end):
        self.end_session = should_end
        return self

    @property
    def response(self):
        return {"speech": self.speech, "shouldEndSession": self.end_session}


def fake_handler_input(token=None, intent_name="AskIntent", query="hello"):
    intent = SimpleNamespace(
        name=intent_name,
        slots={"query": SimpleNamespace(value=query)} if query else {},
    )
    return SimpleNamespace(
        request_envelope=SimpleNamespace(
            request=SimpleNamespace(intent=intent),
            context=SimpleNamespace(
                system=SimpleNamespace(user=SimpleNamespace(access_token=token))
            ),
        ),
        response_builder=FakeResponseBuilder(),
        attributes_manager=SimpleNamespace(session_attributes={}),
    )


def test_alexa_skill_endpoint_rejects_unsigned_requests(client, monkeypatch):
    monkeypatch.setattr(alexa.settings, "alexa_skill_id", "amzn1.ask.skill.test")
    monkeypatch.setattr(alexa, "google_enabled", lambda: True)

    response = client.post(
        "/api/alexa/skill",
        json={"version": "1.0", "request": {"type": "LaunchRequest"}},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == "Alexa request verification failed."


def test_skill_id_verifier_rejects_a_different_skill(monkeypatch):
    monkeypatch.setattr(alexa.settings, "alexa_skill_id", "expected-skill")
    request = SimpleNamespace(
        context=SimpleNamespace(
            system=SimpleNamespace(application=SimpleNamespace(application_id="other-skill"))
        )
    )

    with pytest.raises(VerificationException):
        alexa.AlexaSkillIdVerifier().verify({}, "{}", request)


def test_google_userinfo_resolves_only_active_linked_users(db, monkeypatch, user):
    account = db.query(User).filter(User.id == user["user"]["id"]).one()
    account.google_sub = "google-subject"
    db.commit()
    request = httpx.Request("GET", alexa.GOOGLE_USERINFO_URL)

    def google_response(_url, **_kwargs):
        return httpx.Response(200, json={"sub": "google-subject"}, request=request)

    monkeypatch.setattr(alexa.httpx, "get", google_response)
    assert alexa._linked_user(db, "valid-token").id == account.id

    account.is_active = False
    db.commit()
    assert alexa._linked_user(db, "valid-token") is None


def test_google_verification_outage_is_not_misreported_as_unlinked(monkeypatch, db):
    request = httpx.Request("GET", alexa.GOOGLE_USERINFO_URL)

    def google_outage(*_args, **_kwargs):
        raise httpx.ConnectError("unavailable", request=request)

    monkeypatch.setattr(alexa.httpx, "get", google_outage)
    context_token = alexa._REQUEST_DB.set(db)
    try:
        response = alexa.LaunchHandler().handle(fake_handler_input(token="token"))
    finally:
        alexa._REQUEST_DB.reset(context_token)

    assert "can't verify your Google account" in response["speech"]
    assert response["shouldEndSession"] is True


def test_echo_does_not_claim_to_perform_computer_actions():
    assert "It has not been performed" in alexa._answer_text({
        "actions": [{"type": "launch_app", "app": "calculator"}],
        "intent": "chat",
        "reply": "Opening calculator.",
    })
    assert alexa._answer_text({
        "actions": [],
        "intent": "chat",
        "reply": "Here is your answer.",
    }) == "Here is your answer."
