"""Social Media Automation Service: AI Generation, Queue, Approval & Dispatch."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from database import db, utc_now_iso
from llm_router import generate_hybrid_text
from social_ml import PLATFORM_CONFIG, social_ml


def _row_to_post(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["hashtags"] = json.loads(d.pop("hashtags_json", "[]") or "[]")
    d["score_breakdown"] = json.loads(d.pop("score_breakdown_json", "{}") or "{}")
    return d


def _row_to_connector(row: Any) -> dict[str, Any]:
    d = dict(row)
    cfg = json.loads(d.pop("config_json", "{}") or "{}")
    masked: dict[str, Any] = {}
    for k, v in cfg.items():
        if any(s in k.lower() for s in ("token", "secret", "key", "webhook")) and isinstance(v, str) and len(v) > 10:
            masked[k] = f"{v[:8]}...{v[-4:]}"
        else:
            masked[k] = v
    d["config"] = masked
    d["enabled"] = bool(d["enabled"])
    return d


def next_peak_time(platform: str) -> str:
    """The platform's next peak hour, in this PC's local time."""
    now = datetime.now().astimezone()
    hours = PLATFORM_CONFIG.get(platform, PLATFORM_CONFIG["linkedin"])["peak_hours"]
    today = now.replace(minute=0, second=0, microsecond=0)
    times = [today.replace(hour=h) + timedelta(days=d) for d in (0, 1) for h in hours]
    return min(t for t in times if t > now).isoformat()


def generate_social_variants(
    topic: str,
    platform: str = "linkedin",
    tone: str = "builder",
    goal: str = "engagement",
    media_type: str = "image",
    scheduled_hour: int | None = None,
    variants: int = 3,
) -> dict[str, Any]:
    plat = platform.lower() if platform.lower() in PLATFORM_CONFIG else "linkedin"
    hour = scheduled_hour if scheduled_hour is not None else PLATFORM_CONFIG[plat]["peak_hours"][0]

    generated: list[dict[str, Any]] = []
    tones = [tone, "storytelling", "tactical"]
    for idx in range(max(1, min(3, variants))):
        t = tones[idx % len(tones)]
        offline = social_ml.synthesize_post_offline(
            topic=topic,
            platform=plat,
            tone=t,
            goal=goal,
        )
        llm_prompt = (
            f"Write 1 original {plat} post about '{topic}'. Tone: {t}. Goal: {goal}. "
            f"Include a strong opening hook, clean spacing, {PLATFORM_CONFIG[plat]['ideal_hashtags']} relevant hashtags, "
            f"and a clear call-to-action. Return ONLY the final post text."
        )
        res = generate_hybrid_text(
            prompt=llm_prompt,
            system_prompt="You are Skydive Social AI, an expert technical social media strategist.",
            offline_fallback=offline["content"],
        )
        text = res["text"]

        pred = social_ml.predict_engagement(text, platform=plat, media_type=media_type, hour=hour)
        generated.append(
            {
                "variant": idx + 1,
                "tone": t,
                "platform": plat,
                "content": text,
                "recommended_hour": hour,
                "engine": res["engine"],
                "prediction": pred,
            }
        )

    generated.sort(key=lambda item: item["prediction"]["score"], reverse=True)
    return {
        "topic": topic,
        "platform": plat,
        "best_hour": hour,
        "variants": generated,
        "heatmap": social_ml.best_times_heatmap(plat),
    }


def create_post(
    platform: str,
    content: str,
    topic: str = "",
    media_type: str = "none",
    status: str = "pending_approval",
    scheduled_at: str | None = None,
    connector_id: str | None = None,
) -> dict[str, Any]:
    plat = platform.lower() if platform.lower() in PLATFORM_CONFIG else "linkedin"
    hour = 10
    if scheduled_at:
        try:
            dt = datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
            hour = dt.hour
        except ValueError:
            pass
    pred = social_ml.predict_engagement(content, platform=plat, media_type=media_type, hour=hour)
    hashtags = [w for w in content.split() if w.startswith("#")]
    post_id = f"post-{uuid.uuid4().hex[:10]}"
    now = utc_now_iso()

    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO social_posts (
                id, platform, topic, content, hashtags_json, media_type,
                predicted_score, score_breakdown_json, status, scheduled_at,
                connector_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                post_id,
                plat,
                topic,
                content,
                json.dumps(hashtags),
                media_type,
                pred["score"],
                json.dumps(pred),
                status,
                scheduled_at,
                connector_id or "conn-local-sim",
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
    return _row_to_post(row)


def list_posts(status: str | None = None) -> list[dict[str, Any]]:
    with db.connect() as conn:
        if status:
            rows = conn.execute(
                "SELECT * FROM social_posts WHERE status = ? ORDER BY created_at DESC",
                (status,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM social_posts ORDER BY created_at DESC"
            ).fetchall()
        return [_row_to_post(r) for r in rows]


def update_post_status(post_id: str, status: str, scheduled_at: str | None = None) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        if not row:
            raise KeyError("Post not found.")
        new_sched = scheduled_at if scheduled_at is not None else row["scheduled_at"]
        if status == "scheduled" and not new_sched:
            new_sched = next_peak_time(row["platform"])  # approved without a time: without one it is never sent
        conn.execute(
            "UPDATE social_posts SET status = ?, scheduled_at = ?, updated_at = ? WHERE id = ?",
            (status, new_sched, utc_now_iso(), post_id),
        )
        updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        return _row_to_post(updated)


def delete_post(post_id: str) -> bool:
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM social_posts WHERE id = ?", (post_id,))
        return cur.rowcount > 0


CONNECTOR_TYPES = {
    "discord": ("discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"),
    "slack": ("hooks.slack.com",),
    "webhook": (),
}
DISCORD_MAX = 2000


def check_webhook(connector_type: str, url: str) -> str:
    """The address, when it is one this connector can really post to; otherwise says what is wrong with it."""
    if connector_type not in CONNECTOR_TYPES:
        raise ValueError(f"Unknown connector type '{connector_type}'. Use discord, slack or webhook.")
    parts = urllib.parse.urlsplit(url.strip())
    hosts = CONNECTOR_TYPES[connector_type]
    if parts.scheme != "https" and not (
        connector_type == "webhook" and parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost")
    ):
        raise ValueError("The webhook address must start with https://")
    if not parts.hostname or (hosts and parts.hostname not in hosts):
        raise ValueError(f"This is not a {connector_type} webhook address." if hosts else "The webhook address is not valid.")
    if connector_type == "discord" and not parts.path.startswith("/api/webhooks/"):
        raise ValueError("A Discord webhook address looks like https://discord.com/api/webhooks/...")
    return url.strip()


def _send(connector: dict[str, Any], post: dict[str, Any]) -> tuple[str, str]:
    """Delivers the post, or says plainly that it was a practice run. Never reports a post as sent when it was not."""
    ctype = connector["connector_type"]
    if ctype == "simulation":
        return "simulated", "Practice run: nothing was sent to any platform."
    url = check_webhook(ctype, str(json.loads(connector["config_json"] or "{}").get("webhook_url", "")))
    if ctype == "discord":
        if len(post["content"]) > DISCORD_MAX:
            raise ValueError(f"Discord allows {DISCORD_MAX} characters; this post has {len(post['content'])}.")
        body: dict[str, Any] = {"content": post["content"], "allowed_mentions": {"parse": []}}
    elif ctype == "slack":
        body = {"text": post["content"]}
    else:
        body = {
            "source": "skydive-ai",
            "post_id": post["id"],
            "platform": post["platform"],
            "content": post["content"],
            "hashtags": post["hashtags"],
            "timestamp": utc_now_iso(),
        }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "Skydive-AI/1.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            return "published", f"Sent to {connector['name']} (HTTP {resp.status})."
    except urllib.error.HTTPError as exc:
        detail = exc.read(300).decode("utf-8", "replace").strip()
        raise ValueError(f"{connector['name']} refused it (HTTP {exc.code}). {detail}".strip()) from exc
    except urllib.error.URLError as exc:
        raise ValueError(f"Could not reach {connector['name']}: {exc.reason}") from exc


def test_connector(connector_id: str) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM social_connectors WHERE id = ?", (connector_id,)).fetchone()
    if not row:
        raise KeyError("Connector not found.")
    if row["connector_type"] == "simulation":
        raise ValueError("Practice mode sends nothing, so there is nothing to test.")
    sample = {"id": "test", "platform": "test", "content": "Skydive is connected.", "hashtags": []}
    return {"ok": True, "log": _send(dict(row), sample)[1]}


def publish_post(post_id: str, connector_id: str | None = None) -> dict[str, Any]:
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        if not row:
            raise KeyError("Post not found.")
        cid = connector_id or row["connector_id"] or "conn-local-sim"
        conn_row = conn.execute("SELECT * FROM social_connectors WHERE id = ?", (cid,)).fetchone()
        if conn_row is not None:
            # claimed in one step, so the scheduler and a click at the same moment cannot both send it
            claimed = conn.execute(
                "UPDATE social_posts SET status = 'publishing', updated_at = ? "
                "WHERE id = ? AND status NOT IN ('publishing', 'published')",
                (utc_now_iso(), post_id),
            )
            if claimed.rowcount == 0:
                raise ValueError("This post was already sent." if row["status"] == "published" else "It is being sent now.")

    try:
        if conn_row is None:
            raise ValueError("The connector chosen for this post was removed. Choose another one.")
        mode, log = _send(dict(conn_row), _row_to_post(row))
    except Exception as exc:
        return _finish(post_id, "failed", "", f"Not sent: {exc}", cid, None)
    return _finish(post_id, mode, mode, log, cid, utc_now_iso() if mode == "published" else None)


def _finish(post_id: str, status: str, mode: str, log: str, cid: str, published_at: str | None) -> dict[str, Any]:
    with db.connect() as conn:
        conn.execute(
            """
            UPDATE social_posts
            SET status = ?, published_at = ?, connector_id = ?, delivery_mode = ?, delivery_log = ?, updated_at = ?
            WHERE id = ?
            """,
            (status, published_at, cid, mode, log, utc_now_iso(), post_id),
        )
        return _row_to_post(conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone())


def dispatch_due_posts() -> dict[str, Any]:
    now_dt = datetime.now(timezone.utc)
    dispatched: list[str] = []
    with db.connect() as conn:
        # Skydive was closed while sending: it may or may not have gone out, so it is never sent again by itself
        conn.execute(
            "UPDATE social_posts SET status = 'failed', delivery_log = ? WHERE status = 'publishing' AND updated_at < ?",
            (
                "Skydive stopped while sending this. Check the channel before you send it again.",
                (now_dt - timedelta(minutes=5)).isoformat(),
            ),
        )
        rows = conn.execute(
            "SELECT * FROM social_posts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL"
        ).fetchall()

    for r in rows:
        try:
            sched_dt = datetime.fromisoformat(r["scheduled_at"].replace("Z", "+00:00"))
            if sched_dt.tzinfo is None:
                sched_dt = sched_dt.replace(tzinfo=timezone.utc)
            if sched_dt <= now_dt:
                if publish_post(r["id"])["status"] != "failed":
                    dispatched.append(r["id"])
        except Exception:
            continue
    return {"checked": len(rows), "dispatched": dispatched}


def list_connectors() -> list[dict[str, Any]]:
    with db.connect() as conn:
        rows = conn.execute("SELECT * FROM social_connectors ORDER BY created_at ASC").fetchall()
        return [_row_to_connector(r) for r in rows]


def create_connector(
    name: str, platform: str, connector_type: str, config: dict[str, Any]
) -> dict[str, Any]:
    config = {"webhook_url": check_webhook(connector_type, str(config.get("webhook_url", "")))}
    cid = f"conn-{uuid.uuid4().hex[:8]}"
    now = utc_now_iso()
    with db.connect() as conn:
        conn.execute(
            """
            INSERT INTO social_connectors (
                id, name, platform, connector_type, config_json, enabled, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (cid, name, platform, connector_type, json.dumps(config), 1, now),
        )
        row = conn.execute("SELECT * FROM social_connectors WHERE id = ?", (cid,)).fetchone()
        return _row_to_connector(row)


def delete_connector(connector_id: str) -> bool:
    if connector_id == "conn-local-sim":
        raise ValueError("Practice mode is built in and cannot be deleted.")
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM social_connectors WHERE id = ?", (connector_id,))
        return cur.rowcount > 0
