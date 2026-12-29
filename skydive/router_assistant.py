"""Skydive Unified AI Copilot, Voice Command Router, ML Lab & Settings API."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from database import db, utc_now_iso
from intent_engine import intent_engine
from llm_router import generate_hybrid_text, get_active_ai_config
from pc_control import (
    ALLOWED_APPS,
    launch_whitelisted_app,
    list_places,
    scan_and_organize_directory,
    submit_command,
)
from rag_engine import rag_engine
from scheduler import create_workflow, list_workflows
from social_ml import social_ml
from social_service import generate_social_variants, list_posts
from telemetry_ml import telemetry_ml

router = APIRouter(prefix="/api", tags=["assistant"])


MIN_CONFIDENCE = 0.36  # below this the classifier is guessing


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: str = "default"
    voice: bool = False


class BetterAnswer(BaseModel):
    content: str = Field(..., min_length=1, max_length=20_000)
    engine: str = Field(default="autopilot", max_length=80)


class TrainIntentRequest(BaseModel):
    text: str = Field(..., min_length=2)
    intent: str = Field(..., min_length=2)


class UpdateSettingsRequest(BaseModel):
    ai_mode: str | None = None
    llm_provider: str | None = None
    gemini_api_key: str | None = None
    gemini_model: str | None = None
    openai_api_key: str | None = None
    openai_model: str | None = None
    ollama_base_url: str | None = None
    ollama_model: str | None = None


def _save_message(
    session_id: str,
    role: str,
    content: str,
    intent: str | None = None,
    confidence: float | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    now = utc_now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO assistant_messages (
                session_id, role, content, intent, confidence, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (session_id, role, content, intent, confidence, json.dumps(metadata or {}), now),
        )
        msg_id = cur.lastrowid
    return {
        "id": msg_id,
        "session_id": session_id,
        "role": role,
        "content": content,
        "intent": intent,
        "confidence": confidence,
        "metadata": metadata or {},
        "created_at": now,
    }


def _infer_pc_command(message: str, entities: dict[str, Any]) -> tuple[str | None, str | None]:
    lower = message.lower()
    for app_key in ALLOWED_APPS:
        if re.search(rf"\b(open|launch|start)\s+{app_key}\b", lower):
            return None, app_key

    if entities.get("command"):
        return str(entities["command"]), None
    if re.search(r"\b(open|launch|start|kill|terminate|close)\b", lower):
        return None, None  # an app or action this small list does not know: for the AI, not for a guess
    if re.search(r"\b(ip|ipconfig|network)\b", lower):
        return "ipconfig", None
    if "service" in lower:
        return "Get-Service | Where-Object {$_.Status -eq 'Running'} | Select-Object -First 12 Name,Status", None
    if re.search(r"\b(process|processes|ram)\b", lower):
        return "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 ProcessName,Id,CPU", None
    if "disk" in lower or "volume" in lower:
        return "Get-Volume | Select-Object DriveLetter,FileSystemLabel,SizeRemaining,Size", None
    if re.search(r"\b(systeminfo|windows version|uptime|system info)\b", lower):
        return "systeminfo | Select-String 'OS Name|OS Version|System Boot Time'", None
    return None, None


def _folder_in(message: str) -> dict[str, str] | None:
    places = list_places()
    for place in places:
        if re.search(rf"\b{place['name'].rstrip('s').lower()}s?\b", message.lower()):
            return place
    return next((p for p in places if p["name"] == "Downloads"), None)


@router.post("/assistant/chat")
def assistant_chat(body: ChatRequest) -> dict:
    pred = intent_engine.predict(body.message)
    _save_message(
        body.session_id,
        "user",
        body.message,
        intent=pred.intent,
        confidence=pred.confidence,
        metadata={"voice": body.voice, "entities": pred.entities},
    )

    intent = pred.intent if pred.confidence >= MIN_CONFIDENCE else "general_chat"
    entities = pred.entities
    cmd_str: str | None = None
    app_key: str | None = None
    if intent == "pc_command":
        cmd_str, app_key = _infer_pc_command(body.message, entities)
        if not cmd_str and not app_key:
            intent = "general_chat"
    action_type = intent
    action_data: dict[str, Any] = {}
    engine_used = "skydive-ml-offline"

    if intent == "system_status":
        snap = telemetry_ml.collect_snapshot(persist=False)
        forecast = telemetry_ml.forecast(steps=5)
        procs = telemetry_ml.get_top_processes(limit=5)
        action_data = {"snapshot": snap, "forecast": forecast, "top_processes": procs}
        top_proc = procs[0]["name"] if procs else "n/a"
        reply = (
            f"PC Health Score: **{snap['health_score']}/100** | "
            f"CPU: **{snap['cpu_percent']}%** ({forecast['cpu_trend']}) | "
            f"RAM: **{snap['memory_percent']}%** ({snap['memory_used_gb']}/{snap['memory_total_gb']} GB) | "
            f"Disk C: **{snap['disk_percent']}%** ({snap['disk_free_gb']} GB free).\n"
            f"ML Anomaly Status: **{'ALERT' if snap['is_anomaly'] else 'Normal'}** "
            f"(score {snap['anomaly_score']}). Top active process: `{top_proc}`."
        )

    elif intent == "pc_command":
        if app_key:
            try:
                res = launch_whitelisted_app(app_key)
                action_data = {"app_launch": res}
                reply = f"Launched `{app_key}` (PID {res['pid']})."
            except Exception as exc:
                action_data = {"error": str(exc)}
                reply = f"Could not launch `{app_key}`: {exc}"
        else:
            cmd_res = submit_command(str(cmd_str), source="assistant", auto_approve_safe=True)
            action_data = {"command_result": cmd_res}
            if cmd_res["status"] == "pending_approval":
                reply = (
                    f"Staged command `{cmd_res['command']}` for your confirmation "
                    f"(risk tier: **{cmd_res['risk_level']}** — {cmd_res['risk_reason']}). "
                    f"Approve it in the command card or PC Terminal tab."
                )
            elif cmd_res["status"] == "blocked":
                reply = f"Blocked unsafe command `{cmd_res['command']}`: {cmd_res['risk_reason']}"
            else:
                preview = (cmd_res.get("stdout") or cmd_res.get("stderr") or "(no output)")[:700]
                reply = f"Executed `{cmd_res['command']}` (`{cmd_res['risk_level']}` tier, {cmd_res.get('duration_ms', 0)} ms):\n```text\n{preview}\n```"

    elif intent == "file_organize":
        place = _folder_in(body.message)
        scan = scan_and_organize_directory(target_dir=place["path"] if place else None, dry_run=True)
        action_data = {"file_scan": {**scan, "files": scan["files"][:50]}}
        cats = ", ".join(f"{k}: {v}" for k, v in scan["category_breakdown"].items()) or "none"
        reply = (
            f"I looked at `{scan['directory']}` and moved nothing. "
            f"It has **{scan['total_files']}** loose files: {cats}. "
            f"To sort them into folders, open PC & Automation and press Organize. You can undo it."
        )

    elif intent == "rag_query":
        rag_res = rag_engine.query(body.message, top_k=4)
        action_data = {"rag": rag_res}
        context = "\n".join(f"- [{r['title']}]: {r['snippet']}" for r in rag_res["results"])
        llm_res = generate_hybrid_text(
            prompt=f"Answer the user question using this local RAG context:\n{context}\n\nQuestion: {body.message}",
            system_prompt="You are Skydive AI Copilot. Cite local document names accurately.",
            offline_fallback=rag_res["answer"],
        )
        reply = llm_res["text"]
        engine_used = llm_res["engine"]

    elif intent == "social_generate":
        plat = (entities.get("platforms") or ["linkedin"])[0]
        topic = entities.get("topic") or body.message
        gen = generate_social_variants(topic=topic, platform=plat, variants=3)
        action_data = {"social_variants": gen}
        best = gen["variants"][0]
        reply = (
            f"A {plat.upper()} draft about *{topic}* "
            f"(usual busy time {best['recommended_hour']:02d}:00):\n\n{best['content']}"
            + ("\n\nNo AI is connected, so this is a template: fill in the [brackets]."
               if best["engine"] == "skydive-ml-offline" else "")
        )
        engine_used = best["engine"]

    elif intent == "social_schedule":
        posts = list_posts()
        pending = [p for p in posts if p["status"] == "pending_approval"]
        scheduled = [p for p in posts if p["status"] == "scheduled"]
        if entities.get("quoted"):
            sample_text = entities["quoted"][0]
            plat = (entities.get("platforms") or ["linkedin"])[0]
            pred = social_ml.predict_engagement(sample_text, platform=plat)
            action_data = {"prediction": pred, "queue_counts": {"pending": len(pending), "scheduled": len(scheduled)}}
            reply = (
                f"Predicted engagement for your {plat.upper()} text: **{pred['score']}/100** ({pred['tier']}). "
                f"Queue currently has {len(pending)} pending approval and {len(scheduled)} scheduled posts."
            )
        else:
            heatmap = social_ml.best_times_heatmap((entities.get("platforms") or ["linkedin"])[0])
            top_hours = sorted(heatmap, key=lambda h: h["score"], reverse=True)[:3]
            action_data = {
                "queue_counts": {"total": len(posts), "pending": len(pending), "scheduled": len(scheduled)},
                "top_hours": top_hours,
            }
            hours_txt = ", ".join(h["label"] for h in top_hours)
            reply = (
                f"Social Queue: **{len(pending)}** awaiting approval, **{len(scheduled)}** scheduled, **{len(posts)}** total. "
                f"Usual busy hours: **{hours_txt}**."
            )

    elif intent == "workflow_automate":
        interval = entities.get("interval_minutes")
        if interval and ("create" in body.message.lower() or "set up" in body.message.lower() or "every" in body.message.lower()):
            wf = create_workflow(
                name=f"AI Copilot Audit ({interval}m)",
                description=f"Auto-created from command: {body.message[:80]}",
                category="pc",
                interval_minutes=interval,
                action_type="pc_health_audit",
                action_config={"source": "copilot"},
            )
            action_data = {"created_workflow": wf}
            reply = f"Created automated workflow **{wf['name']}** running every **{interval} minutes**."
        else:
            wfs = list_workflows()
            active = [w for w in wfs if w["enabled"]]
            action_data = {"workflows": wfs}
            reply = f"You have **{len(active)}/{len(wfs)}** active automation workflows: " + ", ".join(
                f"`{w['name']}` ({w['interval_minutes']}m)" for w in wfs
            )

    else:
        snap = telemetry_ml.collect_snapshot(persist=False)
        posts = list_posts()
        rag_stats = rag_engine.get_stats()
        offline_reply = (
            f"No AI is connected to Skydive, so I cannot answer that here. This PC right now:\n"
            f"• **PC Health**: {snap['health_score']}/100 (CPU {snap['cpu_percent']}%, RAM {snap['memory_percent']}%)\n"
            f"• **RAG Memory**: {rag_stats['document_count']} indexed docs ({rag_stats['chunk_count']} chunks)\n"
            f"• **Social Queue**: {len(posts)} total posts\n\n"
            f"I can check the PC, run read-only commands, look through your files and search your notes. For anything "
            f"else, open Skydive inside Autopilot or connect an AI in AI/ML Lab & Settings."
        )
        llm_res = generate_hybrid_text(
            prompt=body.message,
            system_prompt=(
                "You are Skydive, an original full-stack AI assistant that controls the user's Windows PC safely "
                "and automates social media with ML scoring. Keep answers sharp and actionable."
            ),
            offline_fallback=offline_reply,
        )
        reply = llm_res["text"]
        engine_used = llm_res["engine"]

    saved = _save_message(
        body.session_id,
        "assistant",
        reply,
        intent=intent,
        confidence=pred.confidence,
        metadata={
            "engine": engine_used,
            "action_type": action_type,
            "action_data": action_data,
            "intent_scores": pred.scores,
        },
    )
    return {
        "message": saved,
        "intent": intent,
        "confidence": pred.confidence,
        "scores": pred.scores,
        "entities": pred.entities,
        "engine": engine_used,
        "action_data": action_data,
    }


@router.put("/assistant/messages/{message_id}")
def replace_answer(message_id: int, body: BetterAnswer) -> dict:
    """Autopilot's AI answered through the page this app is shown in: keep that answer in the conversation."""
    with db.connect() as conn:
        row = conn.execute(
            "SELECT metadata_json FROM assistant_messages WHERE id = ? AND role = 'assistant'", (message_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Message not found.")
        meta = {**json.loads(row["metadata_json"] or "{}"), "engine": body.engine}
        conn.execute(
            "UPDATE assistant_messages SET content = ?, metadata_json = ? WHERE id = ?",
            (body.content, json.dumps(meta), message_id),
        )
    return {"saved": True}


@router.get("/assistant/history")
def get_chat_history(session_id: str = "default", limit: int = 50) -> dict:
    with db.connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM assistant_messages
            WHERE session_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (session_id, limit),
        ).fetchall()
    items = []
    for r in reversed(rows):
        d = dict(r)
        d["metadata"] = json.loads(d.pop("metadata_json", "{}") or "{}")
        items.append(d)
    return {"messages": items}


@router.delete("/assistant/history")
def clear_chat_history(session_id: str = "default") -> dict:
    with db.connect() as conn:
        conn.execute("DELETE FROM assistant_messages WHERE session_id = ?", (session_id,))
    return {"cleared": True}


@router.get("/ml/stats")
def get_ml_stats() -> dict:
    return {
        "intent_classifier": intent_engine.get_stats(),
        "telemetry_ml": telemetry_ml.get_stats(),
        "rag_engine": rag_engine.get_stats(),
        "social_ml": social_ml.get_stats(),
        "ai_config": get_active_ai_config(),
    }


@router.post("/ml/intent/train")
def train_intent_sample(body: TrainIntentRequest) -> dict:
    try:
        res = intent_engine.add_training_sample(body.text, body.intent)
        return {"status": "retrained", **res}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/settings")
def read_settings() -> dict:
    return get_active_ai_config()


@router.put("/settings")
def update_settings(body: UpdateSettingsRequest) -> dict:
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        if isinstance(v, str) and v.startswith("***"):
            continue
        db.set_setting(k, str(v).strip())
    return get_active_ai_config()
