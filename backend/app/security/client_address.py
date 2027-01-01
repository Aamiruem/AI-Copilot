"""The visitor's real address on Render, where every request arrives through Cloudflare.

Uvicorn takes the first X-Forwarded-For entry, which any visitor can write themselves, so per-address limits could be
dodged by changing it. CF-Connecting-IP is set by Cloudflare, which refuses requests that try to bring their own.
Only used on Render: anywhere else the header would itself be the visitor's to choose.
"""
import ipaddress
import os


class RealClientAddress:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in {"http", "websocket"} and os.environ.get("RENDER"):
            raw = next((v for k, v in scope["headers"] if k == b"cf-connecting-ip"), b"").decode("latin-1").strip()
            try:
                scope["client"] = (str(ipaddress.ip_address(raw)), 0)
            except ValueError:
                pass  # Render's own health check has no such header
        elif scope["type"] in {"http", "websocket"} and os.environ.get("VERCEL"):  # written by Vercel, never the visitor
            raw = next((v for k, v in scope["headers"] if k == b"x-vercel-forwarded-for"), b"").decode("latin-1")
            try:
                scope["client"] = (str(ipaddress.ip_address(raw.split(",")[0].strip())), 0)
            except ValueError:
                pass
        await self.app(scope, receive, send)
