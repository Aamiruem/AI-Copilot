FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

# Fonts for the social media graphics (Latin + Devanagari). Without them Pillow falls back to a plain font.
# Node.js + npm: the AI Autopilot checks, builds and tests generated JavaScript projects.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-lohit-deva nodejs npm \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt requirements-postgres.txt ./
RUN pip install -r requirements-postgres.txt

COPY app ./app
COPY alembic.ini ./
COPY migrations ./migrations

# Run as an unprivileged user; data + sandbox workspace live on a volume.
RUN useradd --create-home --uid 10001 copilot && mkdir -p /app/data/workspace && chown -R copilot /app/data
USER copilot

ENV DATABASE_URL=sqlite:////app/data/copilot.db WORKSPACE_DIR=/app/data/workspace PORT=8000 \
    FORWARDED_ALLOW_IPS=*
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", \"8000\")}/health')"
# Listens on $PORT (Render/Railway/Fly set it). FORWARDED_ALLOW_IPS=* trusts the platform's TLS proxy for the
# real client IP (used by rate limits); only safe because the container is reachable solely through that proxy.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --proxy-headers"]
