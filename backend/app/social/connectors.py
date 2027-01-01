"""Official-API connectors: check an account, publish, read a post back (verification) and fetch its metrics.

Every network failure is classified so the publisher knows what is safe:
- auth        token invalid or expired: reconnect (or refresh) before anything else
- permission  the token lacks a permission for this call
- rate_limit  try again after `retry_after` seconds
- transient   the request did not reach the platform (connection failed): safe to retry
- ambiguous   the request may have been processed (timeout/5xx on create): never retried automatically,
              because a retry could publish the post twice; the post is verified or checked by a person instead
- invalid     the platform rejected the content or request (fix it, then retry by hand)
- unsupported the platform's API does not offer this
"""
from __future__ import annotations

import asyncio
import base64
import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import httpx

from ..config import settings

transport: httpx.AsyncBaseTransport | None = None  # tests swap in httpx.MockTransport
TIMEOUT = httpx.Timeout(30.0, connect=10.0)


class ConnectorError(Exception):
    def __init__(self, message: str, kind: str = "invalid", retry_after: int | None = None, status: int = 0):
        super().__init__(message)
        self.kind = kind
        self.retry_after = retry_after
        self.status = status


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT, transport=transport, follow_redirects=False)


def _message(resp: httpx.Response) -> str:
    try:
        data = resp.json()
    except ValueError:
        return (resp.text or resp.reason_phrase or "")[:300]
    if isinstance(data, dict):
        err = data.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or err)[:300]
        if isinstance(err, str):
            return (data.get("message") or data.get("error_description") or err)[:300]
        for key in ("detail", "message", "title", "description"):
            if data.get(key):
                return str(data[key])[:300]
        if data.get("errors"):
            first = data["errors"][0]
            return str(first.get("message") or first.get("detail") or first)[:300]
    return str(data)[:300]


def _retry_after(resp: httpx.Response) -> int:
    raw = resp.headers.get("retry-after")
    if raw and raw.isdigit():
        return int(raw)
    reset = resp.headers.get("x-rate-limit-reset")
    if reset and reset.isdigit():
        return max(30, int(reset) - int(datetime.now(UTC).timestamp()))
    return 900


async def _call(method: str, url: str, *, create: bool = False, ok: tuple[int, ...] = (200, 201, 202, 204),
                **kwargs) -> httpx.Response:
    """One HTTP call with the failure classification above. `create` marks the call that publishes."""
    try:
        async with _client() as client:
            resp = await client.request(method, url, **kwargs)
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        raise ConnectorError(f"Could not connect to the platform ({type(exc).__name__}).", "transient") from exc
    except httpx.TimeoutException as exc:
        if create:
            raise ConnectorError("The platform did not answer in time. The post may or may not have been "
                                 "created, so it will not be retried automatically.", "ambiguous") from exc
        raise ConnectorError("The platform did not answer in time.", "transient") from exc
    except httpx.HTTPError as exc:
        kind = "ambiguous" if create else "transient"
        raise ConnectorError(f"Network error: {type(exc).__name__}.", kind) from exc
    if resp.status_code in ok:
        return resp
    msg = _message(resp)
    code = resp.status_code
    try:
        body = resp.json()
    except ValueError:
        body = None
    if code == 400 and isinstance(body, dict) and isinstance(body.get("error"), dict):
        err = _graph_error(body)
        if err and err.kind != "invalid":
            raise err
    if code == 401:
        raise ConnectorError(f"Access token rejected: {msg}", "auth", status=code)
    if code == 403:
        raise ConnectorError(f"Permission denied: {msg}", "permission", status=code)
    if code == 429:
        raise ConnectorError(f"Rate limit reached: {msg}", "rate_limit", _retry_after(resp), status=code)
    if code >= 500:
        raise ConnectorError(f"Platform error {code}: {msg}", "ambiguous" if create else "transient", status=code)
    if code == 404:
        raise ConnectorError(f"Not found: {msg}", "not_found", status=code)
    raise ConnectorError(f"Rejected by the platform ({code}): {msg}", "invalid", status=code)


def _graph_error(resp_json: dict) -> ConnectorError | None:
    """Meta Graph APIs report some failures in the body with HTTP 200/400."""
    err = resp_json.get("error") if isinstance(resp_json, dict) else None
    if not err:
        return None
    code = err.get("code")
    msg = err.get("message", "Graph API error")
    if code == 190:
        return ConnectorError(f"Access token expired or invalid: {msg}", "auth")
    if code in (4, 17, 32, 613) or err.get("error_subcode") == 2207042:
        return ConnectorError(f"Rate limit reached: {msg}", "rate_limit", 3600)
    if code in (10, 200, 3):
        return ConnectorError(f"Permission missing: {msg}", "permission")
    return ConnectorError(msg, "invalid")


async def _graph(method: str, url: str, *, create: bool = False, **kwargs) -> dict:
    resp = await _call(method, url, create=create, ok=(200, 201), **kwargs)
    data = resp.json()
    err = _graph_error(data)
    if err:
        raise err
    return data


# ===================================================================== X
X_API = "https://api.x.com/2"


def _bearer(creds: dict) -> dict:
    return {"Authorization": f"Bearer {creds.get('access_token', '')}"}


async def x_profile(creds: dict) -> dict:
    data = (await _call("GET", f"{X_API}/users/me", headers=_bearer(creds))).json().get("data") or {}
    if not data.get("id"):
        raise ConnectorError("X did not return the account.", "invalid")
    return {"handle": "@" + data.get("username", ""), "label": data.get("name", ""), "external_id": data["id"],
            "profile_url": f"https://x.com/{data.get('username', '')}"}


async def x_refresh(creds: dict) -> dict:
    if not (creds.get("refresh_token") and settings.x_client_id):
        raise ConnectorError("The X token expired. Reconnect the account (or set X_CLIENT_ID and a refresh token "
                             "for automatic renewal).", "auth")
    auth = (settings.x_client_id, settings.x_client_secret) if settings.x_client_secret else None
    data = (await _call("POST", f"{X_API}/oauth2/token", auth=auth, data={
        "grant_type": "refresh_token", "refresh_token": creds["refresh_token"], "client_id": settings.x_client_id,
    })).json()
    return {**creds, "access_token": data["access_token"], "refresh_token": data.get("refresh_token", creds["refresh_token"]),
            "expires_at": (datetime.now(UTC) + timedelta(seconds=int(data.get("expires_in", 7200)))).isoformat()}


async def x_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]], **_: Any) -> dict:
    media_ids = []
    for data, mime in images[:4]:
        up = (await _call("POST", f"{X_API}/media/upload", headers=_bearer(creds),
                          files={"media": ("image.png", data, mime)}, data={"media_category": "tweet_image"})).json()
        mid = (up.get("data") or {}).get("id") or up.get("media_id_string")
        if not mid:
            raise ConnectorError("X accepted the image upload but returned no media ID.", "invalid")
        media_ids.append(mid)
    body: dict[str, Any] = {"text": text}
    if media_ids:
        body["media"] = {"media_ids": media_ids}
    data = (await _call("POST", f"{X_API}/tweets", headers=_bearer(creds), json=body, create=True)).json()
    pid = (data.get("data") or {}).get("id")
    if not pid:
        raise ConnectorError(f"X did not return a post ID: {str(data)[:200]}", "ambiguous")
    handle = (account.get("handle") or "").lstrip("@") or "i"
    return {"post_id": pid, "url": f"https://x.com/{handle}/status/{pid}"}


async def x_fetch(creds: dict, account: dict, post_id: str) -> dict:
    resp = await _call("GET", f"{X_API}/tweets/{post_id}", headers=_bearer(creds), ok=(200,),
                       params={"tweet.fields": "text,public_metrics,attachments,note_tweet"})
    body = resp.json()
    data = body.get("data")
    if not data:
        return {"found": False}
    text = (data.get("note_tweet") or {}).get("text") or data.get("text", "")
    handle = (account.get("handle") or "").lstrip("@") or "i"
    pm = data.get("public_metrics") or {}
    return {"found": True, "text": text, "url": f"https://x.com/{handle}/status/{post_id}",
            "media_count": len((data.get("attachments") or {}).get("media_keys") or []),
            "metrics": {"likes": pm.get("like_count"), "reposts": pm.get("retweet_count"),
                        "comments": pm.get("reply_count"), "quotes": pm.get("quote_count"),
                        "saves": pm.get("bookmark_count"), "impressions": pm.get("impression_count")}}


# ===================================================================== LinkedIn
LI_API = "https://api.linkedin.com"


def linkedin_version() -> str:
    if settings.linkedin_api_version:
        return settings.linkedin_api_version
    d = datetime.now(UTC).replace(day=1) - timedelta(days=45)
    return d.strftime("%Y%m")


def _li_headers(creds: dict) -> dict:
    return {**_bearer(creds), "LinkedIn-Version": linkedin_version(), "X-Restli-Protocol-Version": "2.0.0"}


_LI_RESERVED = re.compile(r"([\\|{}@\[\]()<>*_~])")


def linkedin_text(text: str) -> str:
    """LinkedIn's 'little text' format: reserved characters must be escaped or the post is cut short;
    hashtags become hashtag templates so they stay clickable."""
    out = []
    for part in re.split(r"(#[\wऀ-ॿ]+)", text):
        if part.startswith("#") and len(part) > 1:
            out.append("{hashtag|\\#|" + part[1:] + "}")
        else:
            out.append(_LI_RESERVED.sub(r"\\\1", part).replace("#", "\\#"))
    return "".join(out)


async def linkedin_profile(creds: dict) -> dict:
    info = (await _call("GET", f"{LI_API}/v2/userinfo", headers=_bearer(creds))).json()
    org = (creds.get("organization_id") or "").strip()
    if org:
        return {"handle": f"organization {org}", "label": info.get("name", "") + " (company page)",
                "external_id": f"urn:li:organization:{org}", "profile_url": f"https://www.linkedin.com/company/{org}/"}
    if not info.get("sub"):
        raise ConnectorError("LinkedIn did not return the member ID (the token needs the openid and profile "
                             "scopes).", "permission")
    return {"handle": info.get("email") or info.get("name", ""), "label": info.get("name", ""),
            "external_id": f"urn:li:person:{info['sub']}", "profile_url": ""}


async def _li_upload(creds: dict, owner: str, data: bytes, kind: str) -> str:
    init = (await _call("POST", f"{LI_API}/rest/{kind}s?action=initializeUpload", headers=_li_headers(creds),
                        json={"initializeUploadRequest": {"owner": owner}})).json().get("value") or {}
    if not init.get("uploadUrl"):
        raise ConnectorError(f"LinkedIn did not return an upload URL for the {kind}.", "invalid")
    await _call("PUT", init["uploadUrl"], headers=_bearer(creds), content=data, ok=(200, 201))
    return init[kind]


async def linkedin_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]],
                           pdf: bytes | None = None, title: str = "", alt_text: str = "", **_: Any) -> dict:
    author = account.get("external_id") or ""
    body: dict[str, Any] = {
        "author": author, "commentary": linkedin_text(text), "visibility": "PUBLIC",
        "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
        "lifecycleState": "PUBLISHED", "isReshareDisabledByAuthor": False,
    }
    if pdf:
        doc = await _li_upload(creds, author, pdf, "document")
        body["content"] = {"media": {"id": doc, "title": (title or "Carousel")[:100]}}
    elif images:
        image = await _li_upload(creds, author, images[0][0], "image")
        body["content"] = {"media": {"id": image, "altText": alt_text[:4086]}}
    resp = await _call("POST", f"{LI_API}/rest/posts", headers=_li_headers(creds), json=body, create=True)
    urn = resp.headers.get("x-restli-id") or resp.headers.get("x-linkedin-id")
    if not urn:
        raise ConnectorError("LinkedIn accepted the post but returned no post ID.", "ambiguous")
    return {"post_id": urn, "url": f"https://www.linkedin.com/feed/update/{urn}/"}


async def linkedin_fetch(creds: dict, account: dict, post_id: str) -> dict:
    try:
        data = (await _call("GET", f"{LI_API}/rest/posts/{quote(post_id, safe='')}", headers=_li_headers(creds),
                            ok=(200,))).json()
    except ConnectorError as exc:
        if exc.kind == "not_found":
            return {"found": False}
        raise
    return {"found": True, "text": data.get("commentary", ""), "url": f"https://www.linkedin.com/feed/update/{post_id}/",
            "media_count": 1 if data.get("content") else 0, "metrics": {}}


# ===================================================================== Facebook Page / Instagram
def graph_base(host: str = "graph.facebook.com") -> str:
    return f"https://{host}/{settings.meta_graph_version}"


async def facebook_profile(creds: dict) -> dict:
    page = creds.get("page_id", "").strip()
    data = await _graph("GET", f"{graph_base()}/{page}", params={"fields": "id,name,link",
                                                                 "access_token": creds.get("access_token", "")})
    return {"handle": data.get("name", ""), "label": data.get("name", ""), "external_id": data.get("id", page),
            "profile_url": data.get("link") or f"https://www.facebook.com/{page}"}


async def facebook_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]], link: str = "",
                           **_: Any) -> dict:
    page, token = account.get("external_id"), creds.get("access_token", "")
    base = graph_base()
    if len(images) == 1:
        data = await _graph("POST", f"{base}/{page}/photos", create=True,
                            data={"message": text, "published": "true", "access_token": token},
                            files={"source": ("image.png", images[0][0], images[0][1])})
        pid = data.get("post_id") or data.get("id")
    elif images:
        ids = []
        for img, mime in images[:10]:
            up = await _graph("POST", f"{base}/{page}/photos", data={"published": "false", "access_token": token},
                              files={"source": ("image.png", img, mime)})
            ids.append(up["id"])
        form = {"message": text, "access_token": token}
        form.update({f"attached_media[{i}]": f'{{"media_fbid":"{mid}"}}' for i, mid in enumerate(ids)})
        pid = (await _graph("POST", f"{base}/{page}/feed", data=form, create=True)).get("id")
    else:
        form = {"message": text, "access_token": token}
        if link:
            form["link"] = link
        pid = (await _graph("POST", f"{base}/{page}/feed", data=form, create=True)).get("id")
    if not pid:
        raise ConnectorError("Facebook did not return a post ID.", "ambiguous")
    return {"post_id": pid, "url": f"https://www.facebook.com/{pid}"}


async def facebook_fetch(creds: dict, account: dict, post_id: str) -> dict:
    try:
        data = await _graph("GET", f"{graph_base()}/{post_id}", params={
            "fields": "id,message,permalink_url,created_time,shares,reactions.summary(total_count).limit(0),"
                      "comments.summary(total_count).limit(0)",
            "access_token": creds.get("access_token", "")})
    except ConnectorError as exc:
        if exc.kind in {"not_found", "invalid"}:
            return {"found": False, "detail": str(exc)}
        raise
    return {"found": True, "text": data.get("message", ""), "url": data.get("permalink_url") or "",
            "metrics": {"likes": ((data.get("reactions") or {}).get("summary") or {}).get("total_count"),
                        "comments": ((data.get("comments") or {}).get("summary") or {}).get("total_count"),
                        "shares": (data.get("shares") or {}).get("count", 0)}}


def _ig_host(creds: dict) -> str:
    # Tokens from "Instagram API with Instagram Login" start with IG; they use graph.instagram.com
    return "graph.instagram.com" if creds.get("access_token", "").startswith("IG") else "graph.facebook.com"


async def instagram_profile(creds: dict) -> dict:
    uid = creds.get("ig_user_id", "").strip()
    data = await _graph("GET", f"{graph_base(_ig_host(creds))}/{uid}", params={
        "fields": "id,username,name", "access_token": creds.get("access_token", "")})
    return {"handle": "@" + data.get("username", ""), "label": data.get("name") or data.get("username", ""),
            "external_id": data.get("id", uid), "profile_url": f"https://www.instagram.com/{data.get('username', '')}/"}


async def _wait_container(base: str, cid: str, token: str, field: str = "status_code") -> None:
    for _ in range(20):
        data = await _graph("GET", f"{base}/{cid}", params={"fields": field, "access_token": token})
        status = data.get(field) or data.get("status")
        if status in {"FINISHED", "PUBLISHED"}:
            return
        if status in {"ERROR", "EXPIRED"}:
            raise ConnectorError(f"The platform could not process the media ({status}). Check the image URL is "
                                 "public and the image is a JPEG/PNG under 8 MB.", "invalid")
        await asyncio.sleep(1.5)
    raise ConnectorError("The platform is still processing the media. Try publishing again in a minute.", "transient")


async def instagram_publish(creds: dict, account: dict, text: str, image_urls: list[str], alt_text: str = "",
                            **_: Any) -> dict:
    if not image_urls:
        raise ConnectorError("Instagram posts need an image.", "invalid")
    base, token, uid = graph_base(_ig_host(creds)), creds.get("access_token", ""), account.get("external_id")
    if len(image_urls) == 1:
        params = {"image_url": image_urls[0], "caption": text, "access_token": token}
        if alt_text:
            params["alt_text"] = alt_text[:1000]
        cid = (await _graph("POST", f"{base}/{uid}/media", data=params))["id"]
    else:
        children = []
        for url in image_urls[:10]:
            child = await _graph("POST", f"{base}/{uid}/media", data={"image_url": url, "is_carousel_item": "true",
                                                                       "access_token": token})
            children.append(child["id"])
        for child in children:
            await _wait_container(base, child, token)
        cid = (await _graph("POST", f"{base}/{uid}/media", data={
            "media_type": "CAROUSEL", "children": ",".join(children), "caption": text, "access_token": token}))["id"]
    await _wait_container(base, cid, token)
    mid = (await _graph("POST", f"{base}/{uid}/media_publish", data={"creation_id": cid, "access_token": token},
                        create=True)).get("id")
    if not mid:
        raise ConnectorError("Instagram did not return a media ID.", "ambiguous")
    return {"post_id": mid, "url": ""}


async def instagram_fetch(creds: dict, account: dict, post_id: str) -> dict:
    base, token = graph_base(_ig_host(creds)), creds.get("access_token", "")
    try:
        data = await _graph("GET", f"{base}/{post_id}", params={
            "fields": "id,caption,permalink,media_type,timestamp,like_count,comments_count", "access_token": token})
    except ConnectorError as exc:
        if exc.kind in {"not_found", "invalid"}:
            return {"found": False, "detail": str(exc)}
        raise
    metrics = {"likes": data.get("like_count"), "comments": data.get("comments_count")}
    try:
        ins = await _graph("GET", f"{base}/{post_id}/insights", params={"metric": "reach,saved,shares,views",
                                                                         "access_token": token})
        for row in ins.get("data", []):
            value = (row.get("values") or [{}])[0].get("value", (row.get("total_value") or {}).get("value"))
            metrics[{"reach": "reach", "saved": "saves", "shares": "shares", "views": "views"}[row["name"]]] = value
    except (ConnectorError, KeyError):
        pass  # insights need instagram_manage_insights; likes/comments are still real numbers
    return {"found": True, "text": data.get("caption", ""), "url": data.get("permalink", ""), "metrics": metrics,
            "media_count": 1}


# ===================================================================== Threads
TH_API = "https://graph.threads.net/v1.0"


async def threads_profile(creds: dict) -> dict:
    data = await _graph("GET", f"{TH_API}/me", params={"fields": "id,username,name",
                                                        "access_token": creds.get("access_token", "")})
    return {"handle": "@" + data.get("username", ""), "label": data.get("name") or data.get("username", ""),
            "external_id": creds.get("threads_user_id") or data.get("id", ""),
            "profile_url": f"https://www.threads.net/@{data.get('username', '')}"}


async def threads_publish(creds: dict, account: dict, text: str, image_urls: list[str], **_: Any) -> dict:
    token, uid = creds.get("access_token", ""), account.get("external_id")
    params = {"text": text, "access_token": token, "media_type": "TEXT"}
    if image_urls:
        params.update({"media_type": "IMAGE", "image_url": image_urls[0]})
    cid = (await _graph("POST", f"{TH_API}/{uid}/threads", data=params))["id"]
    await _wait_container(TH_API, cid, token, field="status")
    pid = (await _graph("POST", f"{TH_API}/{uid}/threads_publish", data={"creation_id": cid, "access_token": token},
                        create=True)).get("id")
    if not pid:
        raise ConnectorError("Threads did not return a post ID.", "ambiguous")
    return {"post_id": pid, "url": ""}


async def threads_fetch(creds: dict, account: dict, post_id: str) -> dict:
    token = creds.get("access_token", "")
    try:
        data = await _graph("GET", f"{TH_API}/{post_id}", params={"fields": "id,text,permalink,timestamp",
                                                                   "access_token": token})
    except ConnectorError as exc:
        if exc.kind in {"not_found", "invalid"}:
            return {"found": False, "detail": str(exc)}
        raise
    metrics: dict[str, Any] = {}
    try:
        ins = await _graph("GET", f"{TH_API}/{post_id}/insights", params={
            "metric": "views,likes,replies,reposts,quotes", "access_token": token})
        names = {"views": "views", "likes": "likes", "replies": "comments", "reposts": "reposts", "quotes": "quotes"}
        for row in ins.get("data", []):
            value = (row.get("values") or [{}])[0].get("value", (row.get("total_value") or {}).get("value"))
            metrics[names.get(row["name"], row["name"])] = value
    except (ConnectorError, KeyError):
        pass
    return {"found": True, "text": data.get("text", ""), "url": data.get("permalink", ""), "metrics": metrics}


# ===================================================================== Pinterest
PIN_API = "https://api.pinterest.com/v5"


async def pinterest_profile(creds: dict) -> dict:
    data = (await _call("GET", f"{PIN_API}/user_account", headers=_bearer(creds))).json()
    return {"handle": data.get("username", ""), "label": data.get("business_name") or data.get("username", ""),
            "external_id": creds.get("board_id", ""), "profile_url": f"https://www.pinterest.com/{data.get('username', '')}/"}


async def pinterest_refresh(creds: dict) -> dict:
    if not (creds.get("refresh_token") and settings.pinterest_client_id and settings.pinterest_client_secret):
        raise ConnectorError("The Pinterest token expired. Reconnect the account (or set PINTEREST_CLIENT_ID/SECRET "
                             "and a refresh token for automatic renewal).", "auth")
    data = (await _call("POST", f"{PIN_API}/oauth/token",
                        auth=(settings.pinterest_client_id, settings.pinterest_client_secret),
                        data={"grant_type": "refresh_token", "refresh_token": creds["refresh_token"]})).json()
    return {**creds, "access_token": data["access_token"],
            "refresh_token": data.get("refresh_token", creds["refresh_token"]),
            "expires_at": (datetime.now(UTC) + timedelta(seconds=int(data.get("expires_in", 2592000)))).isoformat()}


async def pinterest_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]], link: str = "",
                            alt_text: str = "", extra: dict | None = None, **_: Any) -> dict:
    if not images:
        raise ConnectorError("Pinterest pins need an image.", "invalid")
    data, mime = images[0]
    body = {"board_id": account.get("external_id"), "description": text[:500],
            "title": ((extra or {}).get("pin_title") or "")[:100], "alt_text": alt_text[:500],
            "media_source": {"source_type": "image_base64", "content_type": mime,
                             "data": base64.b64encode(data).decode()}}
    if link:
        body["link"] = link
    pin = (await _call("POST", f"{PIN_API}/pins", headers=_bearer(creds), json=body, create=True)).json()
    if not pin.get("id"):
        raise ConnectorError("Pinterest did not return a pin ID.", "ambiguous")
    return {"post_id": pin["id"], "url": f"https://www.pinterest.com/pin/{pin['id']}/"}


async def pinterest_fetch(creds: dict, account: dict, post_id: str) -> dict:
    try:
        pin = (await _call("GET", f"{PIN_API}/pins/{post_id}", headers=_bearer(creds), ok=(200,))).json()
    except ConnectorError as exc:
        if exc.kind == "not_found":
            return {"found": False}
        raise
    metrics: dict[str, Any] = {}
    try:
        today = datetime.now(UTC).date()
        an = (await _call("GET", f"{PIN_API}/pins/{post_id}/analytics", headers=_bearer(creds), ok=(200,), params={
            "start_date": (today - timedelta(days=89)).isoformat(), "end_date": today.isoformat(),
            "metric_types": "IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK"})).json()
        summary = (an.get("all") or {}).get("summary_metrics") or (an.get("all") or {}).get("lifetime_metrics") or {}
        metrics = {"impressions": summary.get("IMPRESSION"), "saves": summary.get("SAVE"),
                   "clicks": summary.get("PIN_CLICK"), "link_clicks": summary.get("OUTBOUND_CLICK")}
    except ConnectorError:
        pass
    return {"found": True, "text": pin.get("description", ""), "url": f"https://www.pinterest.com/pin/{post_id}/",
            "media_count": 1, "metrics": metrics}


# ===================================================================== Bluesky
BSKY = "https://bsky.social/xrpc"
BSKY_PUBLIC = "https://public.api.bsky.app/xrpc"


async def _bsky_session(creds: dict) -> dict:
    return (await _call("POST", f"{BSKY}/com.atproto.server.createSession", json={
        "identifier": creds.get("identifier", "").lstrip("@"), "password": creds.get("app_password", "")})).json()


async def bluesky_profile(creds: dict) -> dict:
    s = await _bsky_session(creds)
    return {"handle": "@" + s.get("handle", ""), "label": s.get("handle", ""), "external_id": s.get("did", ""),
            "profile_url": f"https://bsky.app/profile/{s.get('handle', '')}"}


def bluesky_facets(text: str) -> list[dict]:
    """Links and hashtags as rich-text facets (byte offsets in UTF-8), so they are clickable."""
    facets = []
    raw = text.encode()
    for m in re.finditer(r"https?://[^\s)>\]]+", text):
        start = len(text[:m.start()].encode())
        facets.append({"index": {"byteStart": start, "byteEnd": start + len(m.group(0).encode())},
                       "features": [{"$type": "app.bsky.richtext.facet#link", "uri": m.group(0)}]})
    for m in re.finditer(r"(?<![\w#])#([\wऀ-ॿ]+)", text):
        start = len(text[:m.start()].encode())
        facets.append({"index": {"byteStart": start, "byteEnd": start + len(m.group(0).encode())},
                       "features": [{"$type": "app.bsky.richtext.facet#tag", "tag": m.group(1)}]})
    return [f for f in facets if f["index"]["byteEnd"] <= len(raw)]


async def bluesky_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]], alt_text: str = "",
                          sizes: list[tuple[int, int]] | None = None, **_: Any) -> dict:
    s = await _bsky_session(creds)
    auth = {"Authorization": f"Bearer {s['accessJwt']}"}
    record: dict[str, Any] = {"$type": "app.bsky.feed.post", "text": text,
                              "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"), "langs": ["en"]}
    facets = bluesky_facets(text)
    if facets:
        record["facets"] = facets
    if images:
        embeds = []
        for i, (data, mime) in enumerate(images[:4]):
            blob = (await _call("POST", f"{BSKY}/com.atproto.repo.uploadBlob", headers={**auth, "Content-Type": mime},
                                content=data)).json()["blob"]
            item: dict[str, Any] = {"alt": alt_text[:2000], "image": blob}
            if sizes and i < len(sizes):
                item["aspectRatio"] = {"width": sizes[i][0], "height": sizes[i][1]}
            embeds.append(item)
        record["embed"] = {"$type": "app.bsky.embed.images", "images": embeds}
    out = (await _call("POST", f"{BSKY}/com.atproto.repo.createRecord", headers=auth, create=True, json={
        "repo": s["did"], "collection": "app.bsky.feed.post", "record": record})).json()
    uri = out.get("uri", "")
    if not uri:
        raise ConnectorError("Bluesky did not return the post URI.", "ambiguous")
    rkey = uri.rsplit("/", 1)[-1]
    return {"post_id": uri, "url": f"https://bsky.app/profile/{s.get('handle', '')}/post/{rkey}"}


async def bluesky_fetch(creds: dict, account: dict, post_id: str) -> dict:
    data = (await _call("GET", f"{BSKY_PUBLIC}/app.bsky.feed.getPosts", params={"uris": post_id}, ok=(200,))).json()
    posts = data.get("posts") or []
    if not posts:
        return {"found": False}
    p = posts[0]
    handle = (p.get("author") or {}).get("handle", "")
    return {"found": True, "text": (p.get("record") or {}).get("text", ""),
            "url": f"https://bsky.app/profile/{handle}/post/{post_id.rsplit('/', 1)[-1]}",
            "media_count": 1 if str((p.get("embed") or {}).get("$type", "")).startswith("app.bsky.embed.video")
            else len(((p.get("embed") or {}).get("images")) or []),
            "metrics": {"likes": p.get("likeCount"), "reposts": p.get("repostCount"), "comments": p.get("replyCount"),
                        "quotes": p.get("quoteCount")}}


# ===================================================================== Telegram (Bot API, channels)
TG = "https://api.telegram.org"
TG_TOKEN_RE = re.compile(r"^\d{5,15}:[A-Za-z0-9_-]{30,64}$")


def _tg_base(creds: dict) -> str:
    token = (creds.get("bot_token") or "").strip()
    if not TG_TOKEN_RE.fullmatch(token):  # also keeps anything odd out of the URL path
        raise ConnectorError("That is not a bot token. @BotFather shows it as numbers, a colon and letters, "
                             "like 123456789:AAH...", "auth")
    return f"{TG}/bot{token}"


def telegram_chat(value: str) -> str:
    """@name, t.me/name or a numeric chat ID (-100... for channels) -> what the Bot API takes."""
    v = (value or "").strip()
    m = re.search(r"(?:https?://)?t\.me/([A-Za-z0-9_]{4,64})", v)
    if m:
        return "@" + m.group(1)
    if re.fullmatch(r"-?\d{5,20}", v):
        return v
    name = v.lstrip("@")
    if not re.fullmatch(r"[A-Za-z0-9_]{4,64}", name):
        raise ConnectorError("Use the channel username (like @mychannel) or its numeric chat ID.", "invalid")
    return "@" + name


def _tg_result(resp: httpx.Response) -> Any:
    data = resp.json()
    if not data.get("ok"):
        raise ConnectorError(f"Telegram refused: {data.get('description') or 'unknown error'}", "invalid")
    return data.get("result")


async def telegram_profile(creds: dict) -> dict:
    base = _tg_base(creds)
    chat = telegram_chat(creds.get("chat_id", ""))
    me = _tg_result(await _call("GET", f"{base}/getMe", ok=(200,)))
    info = _tg_result(await _call("GET", f"{base}/getChat", params={"chat_id": chat}, ok=(200,)))
    member = _tg_result(await _call("GET", f"{base}/getChatMember", params={"chat_id": chat, "user_id": me["id"]},
                                    ok=(200,)))
    status = member.get("status")
    if status not in {"administrator", "creator"}:
        raise ConnectorError(f"Add @{me.get('username', 'your bot')} to the channel as an administrator first.",
                             "permission")
    if info.get("type") == "channel" and status == "administrator" and not member.get("can_post_messages", True):
        raise ConnectorError(f"Give @{me.get('username', 'your bot')} the 'Post messages' right in the channel.",
                             "permission")
    username = info.get("username") or ""
    return {"handle": f"@{username}" if username else (info.get("title") or chat), "label": info.get("title") or chat,
            "external_id": str(info.get("id") or chat), "profile_url": f"https://t.me/{username}" if username else ""}


async def telegram_publish(creds: dict, account: dict, text: str, images: list[tuple[bytes, str]], **_: Any) -> dict:
    """Text -> sendMessage; one picture -> sendPhoto; several -> sendMediaGroup (up to 10). A caption is limited to
    1024 characters, so a longer text follows as its own message. The reply is the stored message (the proof)."""
    base = _tg_base(creds)
    chat = account.get("external_id") or telegram_chat(creds.get("chat_id", ""))
    text = text[:4096]
    caption = text if len(text) <= 1024 else ""
    pics = images[:10]
    if not pics:
        msg = _tg_result(await _call("POST", f"{base}/sendMessage", create=True,
                                     json={"chat_id": chat, "text": text}))
    elif len(pics) == 1:
        data, mime = pics[0]
        msg = _tg_result(await _call("POST", f"{base}/sendPhoto", create=True, data={"chat_id": chat,
                                     "caption": caption}, files={"photo": ("image." + mime.split("/")[-1], data, mime)}))
    else:
        media = [{"type": "photo", "media": f"attach://p{i}"} for i in range(len(pics))]
        if caption:
            media[0]["caption"] = caption
        files = {f"p{i}": (f"slide{i}.{mime.split('/')[-1]}", data, mime) for i, (data, mime) in enumerate(pics)}
        msg = _tg_result(await _call("POST", f"{base}/sendMediaGroup", create=True,
                                     data={"chat_id": chat, "media": json.dumps(media)}, files=files))[0]
    first_id = msg.get("message_id")
    if pics and not caption:
        try:
            msg = _tg_result(await _call("POST", f"{base}/sendMessage", create=True,
                                         json={"chat_id": chat, "text": text, "reply_to_message_id": first_id}))
        except ConnectorError as exc:  # the picture is already in the channel: never post it twice
            raise ConnectorError(f"The picture was posted but its text was not: {exc}", "ambiguous") from exc
    if not msg.get("message_id"):
        raise ConnectorError("Telegram did not return the message ID.", "ambiguous")
    chat_info = msg.get("chat") or {}
    username = chat_info.get("username") or ""
    mid = msg["message_id"]
    return {"post_id": f"{chat_info.get('id', chat)}:{mid}",
            "url": f"https://t.me/{username}/{mid}" if username else "",
            "echo": {"text": msg.get("text") or msg.get("caption") or "", "media_count": len(pics)}}


async def telegram_fetch(creds: dict, account: dict, post_id: str) -> dict:
    raise ConnectorError("The Telegram Bot API cannot read channel posts back; the message Telegram returned when "
                         "it was sent is the proof.", "unsupported")


# ===================================================================== registry
# --------------------------------------------------- what Meta and Pinterest tokens belong to
def _choose(items: list[dict], wanted: str, what: str) -> dict:
    """The item whose ID was asked for, or the only one there is. Otherwise say which IDs can be entered."""
    found = next((i for i in items if str(i["id"]) == wanted), None) if wanted else items[0] if len(items) == 1 else None
    if found:
        return found
    names = ", ".join(f"{i.get('name') or 'unnamed'} ({i['id']})" for i in items[:8])
    raise ConnectorError(f"This token cannot use {what} {wanted}. It can use: {names}." if wanted
                         else f"This token can use more than one {what}. Enter the ID of one: {names}.", "invalid")


async def _token_page(token: str) -> dict | None:
    """The Facebook Page this token belongs to, or None for a person's token."""
    try:
        me = await _graph("GET", f"{graph_base()}/me", params={
            "fields": "id,name,category,instagram_business_account{id,username}", "access_token": token})
    except ConnectorError as exc:
        if exc.kind in {"invalid", "permission"}:
            return None  # a person has no "category" field
        raise
    return me if me.get("category") else None


async def _token_pages(token: str) -> list[dict]:
    pages = (await _graph("GET", f"{graph_base()}/me/accounts", params={
        "fields": "id,name,access_token,instagram_business_account{id,username}", "limit": "100",
        "access_token": token})).get("data") or []
    if not pages:
        raise ConnectorError("This token cannot see any Facebook Page. Generate it again with pages_show_list added, "
                             "and select your Page when Facebook asks.", "permission")
    return pages


async def facebook_prepare(creds: dict) -> dict:
    """Accept a person's token as well as a Page token: posting needs the Page's own token, so look it up."""
    token, wanted = creds.get("access_token", ""), creds.get("page_id", "")
    page = await _token_page(token)
    if page:
        page = _choose([page], wanted, "Page")
    else:
        page = _choose(await _token_pages(token), wanted, "Page")
        if not page.get("access_token"):
            raise ConnectorError("Facebook gave no posting token for this Page. Generate the token again with "
                                 "pages_manage_posts and pages_read_engagement.", "permission")
    return {**creds, "page_id": str(page["id"]), "access_token": page.get("access_token") or token}


async def instagram_prepare(creds: dict) -> dict:
    """Find the Instagram account ID when it was left empty."""
    if creds.get("ig_user_id"):
        return creds
    token = creds.get("access_token", "")
    if _ig_host(creds) == "graph.instagram.com":
        me = await _graph("GET", f"{graph_base('graph.instagram.com')}/me",
                          params={"fields": "user_id,username", "access_token": token})
        uid = me.get("user_id") or me.get("id")
    else:
        page = await _token_page(token)
        pages = [page] if page else await _token_pages(token)
        linked = [p["instagram_business_account"] for p in pages if p.get("instagram_business_account")]
        if not linked:
            raise ConnectorError("No Instagram professional account is linked to your Facebook Page. Switch Instagram "
                                 "to a Business or Creator account and link it to the Page first.", "permission")
        uid = _choose([{"id": i["id"], "name": "@" + i.get("username", "")} for i in linked], "",
                      "Instagram account")["id"]
    if not uid:
        raise ConnectorError("Instagram did not return the account ID.", "invalid")
    return {**creds, "ig_user_id": str(uid)}


async def pinterest_prepare(creds: dict) -> dict:
    """Use the only board when the board ID was left empty."""
    if creds.get("board_id"):
        return creds
    boards = (await _call("GET", f"{PIN_API}/boards", headers=_bearer(creds),
                          params={"page_size": "100"})).json().get("items") or []
    if not boards:
        raise ConnectorError("This Pinterest account has no board yet. Create one first.", "invalid")
    return {**creds, "board_id": str(_choose(boards, "", "board")["id"])}


CONNECTORS: dict[str, dict[str, Any]] = {
    "x": {"profile": x_profile, "publish": x_publish, "fetch": x_fetch, "refresh": x_refresh, "media": "bytes"},
    "linkedin": {"profile": linkedin_profile, "publish": linkedin_publish, "fetch": linkedin_fetch, "media": "bytes"},
    "facebook": {"prepare": facebook_prepare, "profile": facebook_profile, "publish": facebook_publish,
                 "fetch": facebook_fetch, "media": "bytes"},
    "instagram": {"prepare": instagram_prepare, "profile": instagram_profile, "publish": instagram_publish,
                  "fetch": instagram_fetch, "media": "url"},
    "threads": {"profile": threads_profile, "publish": threads_publish, "fetch": threads_fetch, "media": "url"},
    "pinterest": {"prepare": pinterest_prepare, "profile": pinterest_profile, "publish": pinterest_publish,
                  "fetch": pinterest_fetch, "refresh": pinterest_refresh, "media": "bytes"},
    "bluesky": {"profile": bluesky_profile, "publish": bluesky_publish, "fetch": bluesky_fetch, "media": "jpeg"},
    "telegram": {"profile": telegram_profile, "publish": telegram_publish, "fetch": telegram_fetch, "media": "bytes"},
}
