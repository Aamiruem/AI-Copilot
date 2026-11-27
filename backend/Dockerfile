FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY requirements.txt requirements-postgres.txt ./
RUN pip install -r requirements-postgres.txt

COPY app ./app
COPY alembic.ini ./
COPY migrations ./migrations

# Run as an unprivileged user; data + sandbox workspace live on a volume.
RUN useradd --create-home --uid 10001 copilot && mkdir -p /app/data/workspace && chown -R copilot /app/data
USER copilot

ENV DATABASE_URL=sqlite:////app/data/copilot.db WORKSPACE_DIR=/app/data/workspace
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
