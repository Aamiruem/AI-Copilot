"""Sign in with Google (OpenID Connect, authorization-code flow with PKCE).

Flow (all on the API's own origin, so it works when the web app and API live on different domains):
  1. GET  /api/auth/oauth/google/start?return_to=<web app URL>
         -> an encrypted, 10-minute, HttpOnly cookie holds {state, nonce, PKCE verifier, return_to};
            the browser is redirected to Google.
  2. GET  /api/auth/oauth/google/callback?code&state
         -> state must match the cookie (CSRF / login-CSRF protection); the code is exchanged server-to-server
            (client secret + PKCE verifier); the ID token's iss, aud, exp, nonce and email_verified are checked.
         -> the browser goes back to return_to with a one-time, 60-second ticket in the URL *fragment*
            (fragments are never sent to servers or written to their logs).
  3. POST /api/auth/oauth/exchange {ticket} -> a normal session (or an MFA challenge).

The ID token is received directly from Google's token endpoint over TLS, which OIDC Core 1.0 §3.1.3.7 (6)
accepts in place of verifying its signature. return_to must be one of CORS_ORIGINS (no open redirects).
"""
import base64
import hashlib
import json
import secrets
import time
from urllib.parse import urlencode, urlsplit

import httpx
import jwt
from cryptography.fernet import Fernet, InvalidToken

from ..config import settings

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
COOKIE = "aamir_oauth"
COOKIE_PATH = "/api/auth/oauth"
STATE_TTL = 600
TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests inject an httpx.MockTransport


class OAuthError(Exception):
    pass


def google_enabled() -> bool:
    return bool(settings.google_client_id and settings.google_client_secret and settings.auth_configured)


def redirect_uri() -> str:
    base = (settings.oauth_redirect_base or settings.public_api_url or "http://127.0.0.1:8000").rstrip("/")
    return f"{base}/api/auth/oauth/google/callback"


def _fernet() -> Fernet:
    key = hashlib.sha256(b"aamir-ai/oauth-state/v1:" + settings.jwt_secret.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def allowed_return(url: str) -> bool:
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.netloc:
        return False
    return f"{parts.scheme}://{parts.netloc}" in settings.cors_origin_list


def begin(return_to: str) -> tuple[str, str]:
    """Return (Google authorization URL, sealed cookie value)."""
    if not allowed_return(return_to):
        raise OAuthError("This sign-in page is not allowed to use Google sign-in (add its origin to CORS_ORIGINS).")
    state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    sealed = _fernet().encrypt(json.dumps({"state": state, "nonce": nonce, "verifier": verifier,
                                           "return_to": return_to}).encode()).decode()
    query = urlencode({"client_id": settings.google_client_id, "redirect_uri": redirect_uri(), "response_type": "code",
                       "scope": "openid email profile", "state": state, "nonce": nonce, "code_challenge": challenge,
                       "code_challenge_method": "S256", "prompt": "select_account"})
    return f"{AUTHORIZE_URL}?{query}", sealed


def read_cookie(sealed: str | None) -> dict:
    if not sealed:
        raise OAuthError("The sign-in session expired or cookies are blocked. Please try again.")
    try:
        return json.loads(_fernet().decrypt(sealed.encode(), ttl=STATE_TTL))
    except (InvalidToken, ValueError) as exc:
        raise OAuthError("The sign-in session expired. Please try again.") from exc


async def finish(code: str, state: str, saved: dict) -> dict:
    """Validate state, exchange the code and return verified identity claims {sub, email, name}."""
    if not state or not secrets.compare_digest(state, saved.get("state", "")):
        raise OAuthError("Sign-in could not be verified (state mismatch). Please try again.")
    try:
        async with httpx.AsyncClient(timeout=15, transport=TRANSPORT) as client:
            resp = await client.post(TOKEN_URL, data={
                "code": code, "client_id": settings.google_client_id, "client_secret": settings.google_client_secret,
                "redirect_uri": redirect_uri(), "grant_type": "authorization_code", "code_verifier": saved["verifier"]})
    except httpx.HTTPError as exc:
        raise OAuthError("Google could not be reached. Please try again.") from exc
    if resp.status_code != 200:
        raise OAuthError(f"Google rejected the sign-in (HTTP {resp.status_code}).")
    id_token = (resp.json() or {}).get("id_token")
    if not id_token:
        raise OAuthError("Google did not return an identity token.")
    try:
        claims = jwt.decode(id_token, options={"verify_signature": False})  # direct TLS channel, see module doc
    except jwt.PyJWTError as exc:
        raise OAuthError("Google returned an unreadable identity token.") from exc
    aud = claims.get("aud")
    audiences = aud if isinstance(aud, list) else [aud]  # exact match only (a string `in` would be a substring test)
    if claims.get("iss") not in ISSUERS or settings.google_client_id not in audiences:
        raise OAuthError("The identity token was not issued for this application.")
    if float(claims.get("exp", 0)) < time.time():
        raise OAuthError("The identity token has expired. Please try again.")
    if not secrets.compare_digest(str(claims.get("nonce", "")), saved.get("nonce", "")):
        raise OAuthError("Sign-in could not be verified (nonce mismatch). Please try again.")
    if not claims.get("email") or claims.get("email_verified") not in (True, "true"):
        raise OAuthError("Your Google account has no verified email address.")
    return {"sub": str(claims["sub"]), "email": str(claims["email"]).strip().lower(),
            "name": str(claims.get("name") or "")[:120]}
