"""Weather (Open-Meteo, no API key): current conditions and a short forecast for any place.

Open-Meteo is free for NON-COMMERCIAL use (fewer than 10,000 calls a day) and its data is licensed CC BY 4.0, so
every answer credits it. Commercial deployments need an Open-Meteo API plan (set OPEN_METEO_API_KEY) or should
disable the tool with WEATHER_ENABLED=false. Results are cached for 15 minutes to stay well inside the limits.
"""
import time

import httpx

from ..config import settings
from .base import ToolError, register, schema

TRANSPORT: httpx.AsyncBaseTransport | None = None  # tests inject a MockTransport
_CACHE: dict[str, tuple[float, str]] = {}
TTL = 900
CODES = {0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
         51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
         66: "freezing rain", 67: "heavy freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow",
         77: "snow grains", 80: "light showers", 81: "showers", 82: "violent showers", 85: "snow showers",
         86: "heavy snow showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "severe thunderstorm"}


def _hosts() -> tuple[str, str]:
    if settings.open_meteo_api_key:  # commercial plan
        return "https://customer-geocoding-api.open-meteo.com", "https://customer-api.open-meteo.com"
    return "https://geocoding-api.open-meteo.com", "https://api.open-meteo.com"


async def _get(url: str, params: dict) -> dict:
    if settings.open_meteo_api_key:
        params = {**params, "apikey": settings.open_meteo_api_key}
    try:
        async with httpx.AsyncClient(timeout=10, transport=TRANSPORT) as client:
            resp = await client.get(url, params=params)
    except httpx.HTTPError as exc:
        raise ToolError(f"Weather service unreachable ({type(exc).__name__}). Try again later.") from exc
    if resp.status_code == 429:
        raise ToolError("Weather service rate limit reached. Try again later.")
    if resp.status_code >= 400:
        raise ToolError(f"Weather service error (HTTP {resp.status_code}).")
    return resp.json()


@register("get_weather", "Current weather and a 3-day forecast for a city or place (Open-Meteo).",
          schema({"place": {"type": "string", "description": "City or place name, e.g. 'Pune' or 'Mumbai, India'"}},
                 ["place"]), category="web")
async def get_weather(ctx, place: str) -> str:
    if not settings.weather_enabled:
        raise ToolError("The weather tool is disabled on this server (WEATHER_ENABLED=false).")
    place = place.strip()[:100]
    if not place:
        raise ToolError("Say which place.")
    key = place.lower()
    cached = _CACHE.get(key)
    if cached and time.time() - cached[0] < TTL:
        return cached[1]
    geo_host, api_host = _hosts()
    geo = await _get(f"{geo_host}/v1/search", {"name": place.split(",")[0].strip(), "count": 1, "format": "json"})
    results = geo.get("results") or []
    if not results:
        return f"No place called '{place}' was found."
    g = results[0]
    data = await _get(f"{api_host}/v1/forecast", {
        "latitude": g["latitude"], "longitude": g["longitude"], "timezone": "auto", "forecast_days": 3,
        "current": "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"})
    cur = data.get("current") or {}
    daily = data.get("daily") or {}
    where = ", ".join(x for x in (g.get("name"), g.get("admin1"), g.get("country")) if x)
    lines = [f"Weather for {where} (local time {cur.get('time', '?')}):",
             f"Now: {cur.get('temperature_2m')}°C (feels like {cur.get('apparent_temperature')}°C), "
             f"{CODES.get(cur.get('weather_code'), 'unknown conditions')}, humidity {cur.get('relative_humidity_2m')}%, "
             f"wind {cur.get('wind_speed_10m')} km/h."]
    for i, day in enumerate(daily.get("time") or []):
        lines.append(f"{day}: {daily['temperature_2m_min'][i]}–{daily['temperature_2m_max'][i]}°C, "
                     f"{CODES.get(daily['weather_code'][i], 'unknown')}, rain chance "
                     f"{daily['precipitation_probability_max'][i]}%.")
    lines.append("Weather data by Open-Meteo.com (CC BY 4.0).")
    out = "\n".join(lines)
    _CACHE[key] = (time.time(), out)
    return out
