"""Publishing a video through each platform's official API. Failures are classified as in connectors.py.

Uploading and processing come first and are safe to repeat; only the last call, the one that creates the post, is
marked `create`, so an unknown outcome there is never retried automatically.
Every function takes (creds, account, text, video) with video = {path, bytes, seconds, width, height, url, cover}.
"""
from __future__ import annotations

import asyncio
import base64
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from . import connectors as c
from .connectors import ConnectorError

UPLOAD_TIMEOUT = httpx.Timeout(60.0, read=900.0, write=900.0)
POLL_SECONDS = 5.0
POLL_TRIES = 72  # six minutes of processing


async def _chunks(path: Path, start: int = 0, length: int | None = None) -> AsyncIterator[bytes]:
    left = length if length is not None else path.stat().st_size - start
    with path.open("rb") as f:
        f.seek(start)
        while left > 0 and (block := f.read(min(1024 * 1024, left))):
            left -= len(block)
            yield block


async def _poll(check: Callable[[], Awaitable[str]], name: str) -> None:
    """Wait until `check` returns 'done'; 'wait' keeps polling, any other text is the platform's reason for failing."""
    for _ in range(POLL_TRIES):
        state = await check()
        if state == "done":
            return
        if state != "wait":
            raise ConnectorError(f"{name} could not process the video: {state}", "invalid")
        await asyncio.sleep(POLL_SECONDS)
    raise ConnectorError(f"{name} is still processing the video. It will be tried again.", "transient")


# ===================================================================== YouTube
YT = "https://www.googleapis.com"


def _yt_ready(creds: dict) -> dict:
    if not creds.get("access_token"):
        raise ConnectorError("No YouTube access token yet.", "auth")  # makes the caller mint one and try again
    return c._bearer(creds)


async def youtube_refresh(creds: dict) -> dict:
    try:
        data = (await c._call("POST", "https://oauth2.googleapis.com/token", data={
            "grant_type": "refresh_token", "refresh_token": creds.get("refresh_token", ""),
            "client_id": creds.get("client_id", ""), "client_secret": creds.get("client_secret", "")})).json()
    except ConnectorError as exc:
        if exc.kind != "invalid":
            raise
        raise ConnectorError(f"Google refused the refresh token: {exc}. Tokens of an app in 'Testing' stop working "
                             "after 7 days: set the app to 'In production' and make a new one.", "auth") from exc
    return {**creds, "access_token": data["access_token"]}


async def youtube_profile(creds: dict) -> dict:
    if not creds.get("access_token"):
        creds = await youtube_refresh(creds)
    data = (await c._call("GET", f"{YT}/youtube/v3/channels", headers=c._bearer(creds),
                          params={"part": "snippet", "mine": "true"})).json()
    if not data.get("items"):
        raise ConnectorError("This Google account has no YouTube channel.", "invalid")
    ch = data["items"][0]
    sn = ch.get("snippet") or {}
    return {"handle": sn.get("customUrl") or sn.get("title", ""), "label": sn.get("title", ""),
            "external_id": ch["id"], "profile_url": f"https://www.youtube.com/channel/{ch['id']}"}


async def youtube_images(creds: dict, account: dict, text: str, **_: Any) -> dict:
    raise ConnectorError("YouTube takes videos only: attach a video.", "invalid")


async def youtube_video(creds: dict, account: dict, text: str, video: dict, extra: dict | None = None,
                        title: str = "", **_: Any) -> dict:
    extra = extra or {}
    headers = _yt_ready(creds)
    privacy = extra.get("privacy") if extra.get("privacy") in {"public", "unlisted", "private"} else "public"
    body = {"snippet": {"title": (extra.get("video_title") or title or "Video")[:100], "description": text[:5000],
                        "tags": [str(t) for t in extra.get("tags") or []][:30]},
            "status": {"privacyStatus": privacy, "selfDeclaredMadeForKids": bool(extra.get("made_for_kids"))}}
    start = await c._call("POST", f"{YT}/upload/youtube/v3/videos", json=body,
                          params={"uploadType": "resumable", "part": "snippet,status"},
                          headers={**headers, "X-Upload-Content-Type": "video/mp4",
                                   "X-Upload-Content-Length": str(video["bytes"])})
    url = start.headers.get("location")
    if not url:
        raise ConnectorError("YouTube did not open an upload session.", "transient")
    data = (await c._call("PUT", url, create=True, content=_chunks(video["path"]), timeout=UPLOAD_TIMEOUT,
                          headers={**headers, "Content-Type": "video/mp4",
                                   "Content-Length": str(video["bytes"])})).json()
    if not data.get("id"):
        raise ConnectorError("YouTube did not return a video ID.", "ambiguous")
    return {"post_id": data["id"], "url": f"https://www.youtube.com/watch?v={data['id']}"}


async def youtube_fetch(creds: dict, account: dict, post_id: str) -> dict:
    data = (await c._call("GET", f"{YT}/youtube/v3/videos", headers=_yt_ready(creds),
                          params={"part": "snippet,status,statistics", "id": post_id})).json()
    if not data.get("items"):
        return {"found": False}
    v = data["items"][0]
    status, stats = v.get("status") or {}, v.get("statistics") or {}
    if status.get("uploadStatus") in {"failed", "rejected", "deleted"}:
        why = status.get("failureReason") or status.get("rejectionReason") or status["uploadStatus"]
        return {"found": True, "text": (v.get("snippet") or {}).get("description", ""),
                "problems": [f"YouTube reports the video as {status['uploadStatus']} ({why})"]}
    num = {k: int(stats[s]) for k, s in (("views", "viewCount"), ("likes", "likeCount"),
                                         ("comments", "commentCount")) if stats.get(s) is not None}
    return {"found": True, "text": (v.get("snippet") or {}).get("description", ""), "media_count": 1, "metrics": num,
            "url": f"https://www.youtube.com/watch?v={post_id}", "privacy": status.get("privacyStatus", "")}


# ===================================================================== Meta: Instagram Reels, Facebook, Threads
async def _container_ready(base: str, cid: str, token: str, field: str, name: str) -> None:
    async def check() -> str:
        extra = ",error_message" if field == "status" else ",status"
        data = await c._graph("GET", f"{base}/{cid}", params={"fields": field + extra, "access_token": token})
        state = data.get(field)
        if state in {"FINISHED", "PUBLISHED"}:
            return "done"
        if state in {"ERROR", "EXPIRED"}:
            return str(data.get("error_message") or data.get("status") or state)
        return "wait"

    await _poll(check, name)


async def instagram_video(creds: dict, account: dict, text: str, video: dict, **_: Any) -> dict:
    base, token, uid = c.graph_base(c._ig_host(creds)), creds.get("access_token", ""), account.get("external_id")
    cid = (await c._graph("POST", f"{base}/{uid}/media", data={
        "media_type": "REELS", "video_url": video["url"], "caption": text, "share_to_feed": "true",
        "access_token": token}))["id"]
    await _container_ready(base, cid, token, "status_code", "Instagram")
    mid = (await c._graph("POST", f"{base}/{uid}/media_publish", create=True,
                          data={"creation_id": cid, "access_token": token})).get("id")
    if not mid:
        raise ConnectorError("Instagram did not return a media ID.", "ambiguous")
    return {"post_id": mid, "url": ""}


async def threads_video(creds: dict, account: dict, text: str, video: dict, **_: Any) -> dict:
    token, uid = creds.get("access_token", ""), account.get("external_id")
    cid = (await c._graph("POST", f"{c.TH_API}/{uid}/threads", data={
        "media_type": "VIDEO", "video_url": video["url"], "text": text, "access_token": token}))["id"]
    await _container_ready(c.TH_API, cid, token, "status", "Threads")
    pid = (await c._graph("POST", f"{c.TH_API}/{uid}/threads_publish", create=True,
                          data={"creation_id": cid, "access_token": token})).get("id")
    if not pid:
        raise ConnectorError("Threads did not return a post ID.", "ambiguous")
    return {"post_id": pid, "url": ""}


async def facebook_video(creds: dict, account: dict, text: str, video: dict, title: str = "", **_: Any) -> dict:
    page = account.get("external_id")
    with video["path"].open("rb") as f:
        data = await c._graph("POST", f"{c.graph_base('graph-video.facebook.com')}/{page}/videos", create=True,
                              data={"description": text, "title": title[:255],
                                    "access_token": creds.get("access_token", "")},
                              files={"source": ("video.mp4", f, "video/mp4")}, timeout=UPLOAD_TIMEOUT)
    if not data.get("id"):
        raise ConnectorError("Facebook did not return a video ID.", "ambiguous")
    return {"post_id": data["id"], "url": f"https://www.facebook.com/{page}/videos/{data['id']}/"}


async def facebook_video_fetch(creds: dict, account: dict, post_id: str) -> dict:
    try:
        d = await c._graph("GET", f"{c.graph_base()}/{post_id}", params={
            "fields": "id,description,permalink_url,likes.summary(true).limit(0),comments.summary(true).limit(0)",
            "access_token": creds.get("access_token", "")})
    except ConnectorError as exc:
        if exc.kind in {"not_found", "invalid"}:
            return {"found": False, "detail": str(exc)}
        raise
    link = d.get("permalink_url") or ""
    return {"found": True, "text": d.get("description", ""), "media_count": 1,
            "url": f"https://www.facebook.com{link}" if link.startswith("/") else link,
            "metrics": {k: ((d.get(k) or {}).get("summary") or {}).get("total_count") for k in ("likes", "comments")}}


# ===================================================================== LinkedIn
async def linkedin_video(creds: dict, account: dict, text: str, video: dict, title: str = "", **_: Any) -> dict:
    owner, headers = account.get("external_id") or "", c._li_headers(creds)
    init = (await c._call("POST", f"{c.LI_API}/rest/videos?action=initializeUpload", headers=headers, json={
        "initializeUploadRequest": {"owner": owner, "fileSizeBytes": video["bytes"], "uploadCaptions": False,
                                    "uploadThumbnail": False}})).json().get("value") or {}
    if not init.get("uploadInstructions"):
        raise ConnectorError("LinkedIn did not return an upload URL for the video.", "invalid")
    parts = []
    for part in init["uploadInstructions"]:
        size = part["lastByte"] - part["firstByte"] + 1
        resp = await c._call("PUT", part["uploadUrl"], timeout=UPLOAD_TIMEOUT,
                             content=_chunks(video["path"], part["firstByte"], size),
                             headers={"Content-Type": "application/octet-stream", "Content-Length": str(size)})
        parts.append(resp.headers.get("etag", "").strip('"'))
    urn = init["video"]
    await c._call("POST", f"{c.LI_API}/rest/videos?action=finalizeUpload", headers=headers, json={
        "finalizeUploadRequest": {"video": urn, "uploadToken": init.get("uploadToken", ""),
                                  "uploadedPartIds": parts}})

    async def check() -> str:
        try:
            d = (await c._call("GET", f"{c.LI_API}/rest/videos/{quote(urn, safe='')}", headers=headers)).json()
        except ConnectorError as exc:
            if exc.kind == "permission":  # this token may post but not read: LinkedIn finishes processing by itself
                return "done"
            raise
        return {"AVAILABLE": "done", "PROCESSING_FAILED": d.get("processingFailureReason") or "processing failed"}.get(
            d.get("status"), "wait")

    await _poll(check, "LinkedIn")
    resp = await c._call("POST", f"{c.LI_API}/rest/posts", headers=headers, create=True, json={
        "author": owner, "commentary": c.linkedin_text(text), "visibility": "PUBLIC",
        "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
        "content": {"media": {"id": urn, "title": (title or "Video")[:100]}},
        "lifecycleState": "PUBLISHED", "isReshareDisabledByAuthor": False})
    post = resp.headers.get("x-restli-id") or resp.headers.get("x-linkedin-id")
    if not post:
        raise ConnectorError("LinkedIn accepted the post but returned no post ID.", "ambiguous")
    return {"post_id": post, "url": f"https://www.linkedin.com/feed/update/{post}/"}


# ===================================================================== X
X_CHUNK = 4 * 1024 * 1024


async def x_video(creds: dict, account: dict, text: str, video: dict, **_: Any) -> dict:
    headers, base = c._bearer(creds), f"{c.X_API}/media/upload"
    init = (await c._call("POST", f"{base}/initialize", headers=headers, json={
        "media_type": "video/mp4", "total_bytes": video["bytes"], "media_category": "tweet_video"})).json()
    mid = (init.get("data") or {}).get("id")
    if not mid:
        raise ConnectorError("X did not open a video upload.", "invalid")
    with video["path"].open("rb") as f:
        i = 0
        while block := f.read(X_CHUNK):
            await c._call("POST", f"{base}/{mid}/append", headers=headers, data={"segment_index": str(i)},
                          files={"media": ("chunk.mp4", block, "application/octet-stream")}, timeout=UPLOAD_TIMEOUT)
            i += 1
    done = (await c._call("POST", f"{base}/{mid}/finalize", headers=headers)).json()
    if (done.get("data") or {}).get("processing_info"):
        async def check() -> str:
            d = (await c._call("GET", base, headers=headers,
                               params={"command": "STATUS", "media_id": mid})).json().get("data") or {}
            info = d.get("processing_info") or {"state": "succeeded"}
            if info.get("state") == "succeeded":
                return "done"
            if info.get("state") == "failed":
                return str((info.get("error") or {}).get("message") or "processing failed")
            return "wait"

        await _poll(check, "X")
    data = (await c._call("POST", f"{c.X_API}/tweets", headers=headers, create=True,
                          json={"text": text, "media": {"media_ids": [mid]}})).json()
    pid = (data.get("data") or {}).get("id")
    if not pid:
        raise ConnectorError(f"X did not return a post ID: {str(data)[:200]}", "ambiguous")
    return {"post_id": pid, "url": f"https://x.com/{(account.get('handle') or '').lstrip('@') or 'i'}/status/{pid}"}


# ===================================================================== Telegram, Bluesky, Pinterest
async def telegram_video(creds: dict, account: dict, text: str, video: dict, **_: Any) -> dict:
    if len(text) > 1024:
        raise ConnectorError(f"Telegram video captions can be at most 1024 characters; this one has {len(text)}.",
                             "invalid")
    chat = account.get("external_id") or c.telegram_chat(creds.get("chat_id", ""))
    with video["path"].open("rb") as f:
        msg = c._tg_result(await c._call("POST", f"{c._tg_base(creds)}/sendVideo", create=True, timeout=UPLOAD_TIMEOUT,
                                         data={"chat_id": chat, "caption": text, "supports_streaming": "true",
                                               "width": str(video["width"]), "height": str(video["height"]),
                                               "duration": str(round(video["seconds"]))},
                                         files={"video": ("video.mp4", f, "video/mp4")}))
    if not msg.get("message_id"):
        raise ConnectorError("Telegram did not return the message ID.", "ambiguous")
    info = msg.get("chat") or {}
    name, mid = info.get("username") or "", msg["message_id"]
    return {"post_id": f"{info.get('id', chat)}:{mid}", "url": f"https://t.me/{name}/{mid}" if name else "",
            "echo": {"text": msg.get("caption") or "", "media_count": int(any(
                msg.get(kind) for kind in ("video", "animation", "document")))}}  # a silent video comes back as "animation"


async def bluesky_video(creds: dict, account: dict, text: str, video: dict, alt_text: str = "", **_: Any) -> dict:
    s = await c._bsky_session(creds)
    auth = {"Authorization": f"Bearer {s['accessJwt']}"}
    blob = (await c._call("POST", f"{c.BSKY}/com.atproto.repo.uploadBlob", content=_chunks(video["path"]),
                          headers={**auth, "Content-Type": "video/mp4", "Content-Length": str(video["bytes"])},
                          timeout=UPLOAD_TIMEOUT)).json()["blob"]
    record: dict[str, Any] = {
        "$type": "app.bsky.feed.post", "text": text, "langs": ["en"],
        "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "embed": {"$type": "app.bsky.embed.video", "video": blob, "alt": alt_text[:1000],
                  "aspectRatio": {"width": video["width"], "height": video["height"]}}}
    if facets := c.bluesky_facets(text):
        record["facets"] = facets
    out = (await c._call("POST", f"{c.BSKY}/com.atproto.repo.createRecord", headers=auth, create=True, json={
        "repo": s["did"], "collection": "app.bsky.feed.post", "record": record})).json()
    uri = out.get("uri", "")
    if not uri:
        raise ConnectorError("Bluesky did not return the post URI.", "ambiguous")
    return {"post_id": uri, "url": f"https://bsky.app/profile/{s.get('handle', '')}/post/{uri.rsplit('/', 1)[-1]}"}


async def pinterest_video(creds: dict, account: dict, text: str, video: dict, link: str = "", alt_text: str = "",
                          extra: dict | None = None, **_: Any) -> dict:
    headers = c._bearer(creds)
    reg = (await c._call("POST", f"{c.PIN_API}/media", headers=headers, json={"media_type": "video"})).json()
    if not reg.get("upload_url"):
        raise ConnectorError("Pinterest did not return an upload URL.", "invalid")
    with video["path"].open("rb") as f:
        await c._call("POST", reg["upload_url"], data=reg.get("upload_parameters") or {},
                      files={"file": ("video.mp4", f, "video/mp4")}, timeout=UPLOAD_TIMEOUT)

    async def check() -> str:
        state = (await c._call("GET", f"{c.PIN_API}/media/{reg['media_id']}", headers=headers)).json().get("status")
        return {"succeeded": "done", "failed": "processing failed"}.get(state, "wait")

    await _poll(check, "Pinterest")
    body = {"board_id": account.get("external_id"), "description": text[:500], "alt_text": alt_text[:500],
            "title": ((extra or {}).get("pin_title") or "")[:100],
            "media_source": {"source_type": "video_id", "media_id": reg["media_id"],
                             "cover_image_content_type": "image/jpeg",
                             "cover_image_data": base64.b64encode(video["cover"]).decode()}}
    if link:
        body["link"] = link
    pin = (await c._call("POST", f"{c.PIN_API}/pins", headers=headers, json=body, create=True)).json()
    if not pin.get("id"):
        raise ConnectorError("Pinterest did not return a pin ID.", "ambiguous")
    return {"post_id": pin["id"], "url": f"https://www.pinterest.com/pin/{pin['id']}/"}


VIDEO = {"youtube": youtube_video, "instagram": instagram_video, "threads": threads_video, "facebook": facebook_video,
         "linkedin": linkedin_video, "x": x_video, "telegram": telegram_video, "bluesky": bluesky_video,
         "pinterest": pinterest_video}
NEEDS_URL = {"instagram", "threads"}  # these download the video from a public address

c.CONNECTORS["youtube"] = {"profile": youtube_profile, "publish": youtube_images, "fetch": youtube_fetch,
                           "refresh": youtube_refresh, "media": "bytes"}
