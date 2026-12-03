"""Media and system tools used by the Multi-Agent Control Center specialists.

- analyze_image: describe / read an image from the user's workspace with the connected vision model.
- system_status: the server's real health (database, model, CPU, memory, disk, workers).

Both are read-only. They fail with a clear message instead of guessing when the capability is missing.
"""
import base64

from .base import ToolError, register, schema
from .files import safe_path

IMAGE_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


@register("analyze_image", "Describe an image file from the workspace with the connected vision model: objects, "
          "scene, visible text. Only JPEG, PNG and WebP up to 1.5 MB.",
          schema({"path": {"type": "string", "description": "Image path relative to the workspace"},
                  "question": {"type": "string", "description": "What to look for (optional)"}}, ["path"]),
          category="image")
async def analyze_image(ctx, path: str, question: str = "") -> str:
    from ..jarvis import vision

    target = safe_path(path, ctx, must_exist=True)
    mime = IMAGE_TYPES.get(target.suffix.lower())
    if not mime:
        raise ToolError("Only .jpg, .jpeg, .png and .webp images can be analysed.")
    raw = target.read_bytes()
    if len(raw) > vision.MAX_IMAGE_BYTES:
        raise ToolError("The image is larger than 1.5 MB. Resize it first.")
    if not vision.status().get("available"):
        raise ToolError("No vision model is connected. Install one (ollama pull moondream) or configure a cloud "
                        "model that accepts images.")
    try:
        out = await vision.describe(f"data:{mime};base64,{base64.b64encode(raw).decode()}", question)
    except vision.VisionError as exc:
        raise ToolError(str(exc)) from exc
    return f"[{out.get('engine', 'vision')} · {out.get('model', '')}]\n{out.get('text', '').strip()}"


@register("system_status", "Read the server's live health: database latency, language model, CPU, memory, disk, "
          "background workers and circuit breakers. Read-only.", schema({}), category="monitoring")
def system_status(ctx) -> str:
    from ..services import control

    h = control.health(ctx.db)
    res = h.get("resources") or {}
    lines = [f"Status: {h['status']} · uptime {h['uptime_seconds']}s · Python {h['python']}",
             f"Database: {'ok' if h['database']['ok'] else 'error'} ({h['database']['latency_ms']} ms, "
             f"{h['database']['engine']})",
             f"Language model: {h['llm']['provider']} {h['llm']['model'] or ''} — "
             f"{'available' if h['llm']['available'] else 'not configured'}"]
    if res.get("available"):
        lines.append(f"CPU {res['cpu_percent']}% of {res['cpu_count']} cores · memory {res['memory_percent']}% "
                     f"({res['memory_used_mb']}/{res['memory_total_mb']} MB) · disk {res['disk_percent']}% "
                     f"({res['disk_free_gb']} GB free)")
    else:
        lines.append(res.get("reason") or "Resource metrics unavailable.")
    lines += [f"Worker {w['label']}: {w['state']} (errors {w['errors']})" for w in h.get("workers", [])]
    lines += [f"Breaker {b['name']}: {b['state']}" for b in h.get("breakers", [])]
    return "\n".join(lines)
