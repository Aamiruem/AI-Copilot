"""Social Media Automation Service: AI Generation, Queue, Approval & Dispatch."""

from __future__ import annotations

import json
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
        if res["engine"] == "skydive-ml-offline" and idx == 1:
            text = (
                f"Hot take on {topic}:\n\n"
                f"Speed comes from automated feedback loops—not working harder.\n"
                f"With Skydive AI, we unified PC telemetry, RAG memory, and ML post scoring in one hub.\n\n"
                f"What's your #1 automation bottleneck right now?\n\n"
                f"{' '.join(offline['hashtags'])}"
            )
        elif res["engine"] == "skydive-ml-offline" and idx == 2:
            text = (
                f"3 lessons from building {topic}:\n"
                f"1) Measure everything locally first\n"
                f"2) Keep humans in the approval loop\n"
                f"3) Let ML pick your peak publishing window ({hour:02d}:00)\n\n"
                f"Reply with your stack! {' '.join(offline['hashtags'])}"
            )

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


def _dispatch_connector_payload(connector: dict[str, Any], post: dict[str, Any]) -> tuple[str, str]:
    ctype = connector["connector_type"]
    cfg = json.loads(connector["config_json"] or "{}")

    if ctype == "simulation":
        return "simulated", f"Simulated publish to {post['platform']} at {utc_now_iso()} (ML score {post['predicted_score']})."

    if ctype in {"discord", "slack", "webhook"}:
        url = cfg.get("webhook_url", "").strip()
        if not url:
            raise ValueError("Webhook URL is missing in connector configuration.")
        if ctype == "discord":
            body = {"content": f"**[{post['platform'].upper()}]**\n{post['content']}"}
        elif ctype == "slack":
            body = {"text": f"*[{post['platform'].upper()}]*\n{post['content']}"}
        else:
            body = {
                "source": "skydive-ai",
                "post_id": post["id"],
                "platform": post["platform"],
                "content": post["content"],
                "hashtags": post["hashtags"],
                "predicted_score": post["predicted_score"],
                "timestamp": utc_now_iso(),
            }
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": "Skydive-AI/1.0"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            return "published", f"HTTP {resp.status} delivered via {ctype} connector."

    if ctype in {"x_api", "linkedin_api", "meta_graph", "youtube_api"}:
        token = cfg.get("access_token", "").strip()
        endpoint = cfg.get("endpoint_url", "").strip()
        if not token or not endpoint:
            return (
                "simulated",
                f"Connector '{connector['name']}' missing live OAuth token/endpoint; recorded dry-run publish safely.",
            )
        req = urllib.request.Request(
            endpoint,
            data=json.dumps({"text": post["content"], "platform": post["platform"]}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            return "published", f"HTTP {resp.status} delivered to official API endpoint."

    return "simulated", "Default safe simulation delivery."


def publish_post(post_id: str, connector_id: str | None = None) -> dict[str, Any]:
    with db.connect() as conn:
        post_row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        if not post_row:
            raise KeyError("Post not found.")
        post = _row_to_post(post_row)
        cid = connector_id or post.get("connector_id") or "conn-local-sim"
        conn_row = conn.execute("SELECT * FROM social_connectors WHERE id = ?", (cid,)).fetchone()
        if not conn_row:
            conn_row = conn.execute("SELECT * FROM social_connectors WHERE id = 'conn-local-sim'").fetchone()
        connector = dict(conn_row)

    try:
        mode, log = _dispatch_connector_payload(connector, post)
        status = "published" if mode == "published" else "simulated"
        now = utc_now_iso()
        with db.connect() as conn:
            conn.execute(
                """
                UPDATE social_posts
                SET status = ?, published_at = ?, connector_id = ?, delivery_mode = ?, delivery_log = ?, updated_at = ?
                WHERE id = ?
                """,
                (status, now, connector["id"], mode, log, now, post_id),
            )
            updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        return _row_to_post(updated)
    except Exception as exc:
        now = utc_now_iso()
        with db.connect() as conn:
            conn.execute(
                """
                UPDATE social_posts
                SET status = 'failed', delivery_log = ?, updated_at = ?
                WHERE id = ?
                """,
                (f"Publish error: {exc}", now, post_id),
            )
            updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        return _row_to_post(updated)


def dispatch_due_posts() -> dict[str, Any]:
    now_dt = datetime.now(timezone.utc)
    dispatched: list[str] = []
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT * FROM social_posts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL"
        ).fetchall()

    for r in rows:
        try:
            sched_dt = datetime.fromisoformat(r["scheduled_at"].replace("Z", "+00:00"))
            if sched_dt.tzinfo is None:
                sched_dt = sched_dt.replace(tzinfo=timezone.utc)
            if sched_dt <= now_dt:
                publish_post(r["id"])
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
        raise ValueError("Built-in simulation sandbox connector cannot be deleted.")
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM social_connectors WHERE id = ?", (connector_id,))
        return cur.rowcount > 0
