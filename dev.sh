#!/usr/bin/env bash
# Start both backend (:8080) and frontend (:5173) in one terminal. Press Ctrl+C to stop both.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"

# Stop any stale server left running on :8080 (e.g. from before moving into backend/)
STALE_PIDS="$(lsof -tiTCP:8080 -sTCP:LISTEN 2>/dev/null || true)"
if [ -n "$STALE_PIDS" ]; then
  echo "Stopping existing process on :8080 ($STALE_PIDS) so new backend/ code loads..."
  kill $STALE_PIDS 2>/dev/null || true
  sleep 1
fi

cleanup() {
  echo ""
  echo "Shutting down backend and frontend..."
  kill "${BACKEND_PID:-}" "${FRONTEND_PID:-}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting FastAPI backend on http://localhost:8080 ..."
(
  cd "$ROOT/backend"
  exec "$ROOT/backend/.venv/bin/python" -m uvicorn app.main:app --reload --port 8080
) &
BACKEND_PID=$!

echo "Starting React + Vite frontend on http://localhost:5173 ..."
(
  cd "$ROOT/frontend"
  exec npm run dev
) &
FRONTEND_PID=$!

wait
