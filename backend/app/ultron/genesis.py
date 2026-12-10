"""Project Genesis: room lighting through Home Assistant (the only supported smart-home hub).

Configure HOME_ASSISTANT_URL (e.g. http://homeassistant.local:8123), HOME_ASSISTANT_TOKEN (a long-lived access
token) and HOME_ASSISTANT_LIGHTS (comma-separated entity ids, e.g. light.desk,light.ceiling) in backend/.env.
Without them every lighting step reports "not connected" instead of pretending.
"""
from __future__ import annotations

import os

import httpx

SCENES: dict[str, dict] = {
    "crimson": {"label": "Crimson alert", "rgb": [220, 20, 40], "brightness": 255, "flash": "short"},
    "cyan": {"label": "Coding cyan", "rgb": [0, 220, 255], "brightness": 200},
    "amber": {"label": "Warm amber", "rgb": [255, 150, 40], "brightness": 150},
    "daylight": {"label": "Daylight 6500K", "kelvin": 6500, "brightness": 255},
    "stealth": {"label": "Stealth blackout", "off": True},
}


class GenesisError(Exception):
    pass


def _cfg() -> tuple[str, str, list[str]]:
    url = os.getenv("HOME_ASSISTANT_URL", "").rstrip("/")
    token = os.getenv("HOME_ASSISTANT_TOKEN", "")
    lights = [x.strip() for x in os.getenv("HOME_ASSISTANT_LIGHTS", "").split(",") if x.strip().startswith("light.")]
    return url, token, lights


def status() -> dict:
    url, token, lights = _cfg()
    if not (url and token and lights):
        return {"connected": False, "lights": lights,
                "reason": "No smart lights connected. Add HOME_ASSISTANT_URL, HOME_ASSISTANT_TOKEN and "
                          "HOME_ASSISTANT_LIGHTS to backend/.env and restart the backend."}
    return {"connected": True, "lights": lights, "reason": ""}


def scene(name: str) -> str:
    if name not in SCENES:
        raise GenesisError(f"Unknown scene. Choose one of: {', '.join(SCENES)}.")
    st = status()
    if not st["connected"]:
        raise GenesisError(st["reason"])
    url, token, lights = _cfg()
    sc = SCENES[name]
    service = "turn_off" if sc.get("off") else "turn_on"
    body: dict = {"entity_id": lights}
    if not sc.get("off"):
        body["brightness"] = sc["brightness"]
        if "rgb" in sc:
            body["rgb_color"] = sc["rgb"]
        if "kelvin" in sc:
            body["color_temp_kelvin"] = sc["kelvin"]
        if "flash" in sc:
            body["flash"] = sc["flash"]
    try:
        r = httpx.post(f"{url}/api/services/light/{service}", json=body, timeout=8,
                       headers={"Authorization": f"Bearer {token}"})
    except httpx.HTTPError as exc:
        raise GenesisError(f"Home Assistant is unreachable: {type(exc).__name__}.") from exc
    if r.status_code >= 300:
        raise GenesisError(f"Home Assistant refused the change (HTTP {r.status_code}).")
    return f"Room set to {sc['label']} ({len(lights)} light{'s' if len(lights) != 1 else ''})."
