#!/usr/bin/env bash
# One-command local start on macOS / Linux:  ./start-dev.sh
# First run creates the Python venv, installs dependencies and generates backend/.env with a random JWT secret.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PY="${PYTHON:-python3}"

command -v "$PY" >/dev/null || { echo "Python 3.11+ is required (set PYTHON=/path/to/python)"; exit 1; }
command -v npm >/dev/null || { echo "Node.js 20+ (npm) is required"; exit 1; }
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' || { echo "Python 3.11+ is required"; exit 1; }

cd "$ROOT/backend"
if [ ! -d .venv ]; then
  echo "Creating Python virtual environment..."
  "$PY" -m venv .venv
  .venv/bin/python -m pip install --upgrade pip
  .venv/bin/python -m pip install -r requirements-dev.txt
fi
if [ ! -f .env ]; then
  SECRET="$(.venv/bin/python -c 'import secrets; print(secrets.token_urlsafe(48))')"
  sed "s|^JWT_SECRET=.*|JWT_SECRET=$SECRET|" .env.example > .env
  echo "Generated backend/.env with a random JWT_SECRET. The first account you create becomes admin."
fi

cd "$ROOT/frontend"
[ -d node_modules ] || npm install

cd "$ROOT/backend"
.venv/bin/python run.py &  # run.py installs any missing requirements, then starts uvicorn with reload
API_PID=$!
cd "$ROOT/frontend"
npm run dev &
WEB_PID=$!
trap 'kill $API_PID $WEB_PID 2>/dev/null' EXIT INT TERM
echo "Backend: http://127.0.0.1:8000/docs   Web: http://127.0.0.1:5173   (Ctrl+C stops both)"
wait
