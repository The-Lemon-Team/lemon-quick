#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${BADGE_PORT:-4271}"
URL="http://127.0.0.1:${PORT}"
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/lemon-quick-badge"
PID_FILE="$CACHE_DIR/server.pid"
LOG_FILE="$CACHE_DIR/server.log"
PROFILE_DIR="$CACHE_DIR/chrome-profile"

mkdir -p "$CACHE_DIR"

if [[ "${1:-}" == "--stop" ]]; then
  if [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
    kill "$(cat "$PID_FILE")" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "Lemon Quick Badge server stopped."
  else
    echo "Lemon Quick Badge server is not running."
  fi
  exit 0
fi

# Start lightweight local proxy server if not already listening
if ! curl -fsS --max-time 1 "${URL}/local/health" >/dev/null 2>&1; then
  setsid -f env BADGE_PORT="$PORT" node "$SCRIPT_DIR/server.mjs" >"$LOG_FILE" 2>&1 </dev/null
  sleep 0.25
  pgrep -f "node $SCRIPT_DIR/server.mjs" | head -n 1 > "$PID_FILE" || true
  for _ in $(seq 1 25); do
    if curl -fsS --max-time 1 "${URL}/local/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.1
  done
fi

if [[ "${1:-}" == "--no-open" ]]; then
  echo "Lemon Quick Badge running at ${URL}"
  exit 0
fi

# Prefer native GTK3 + WebKit2 shell on XWayland so Always-On-Top works above IDE & all windows
if [[ "${BADGE_USE_CHROME:-0}" != "1" ]] && python3 -c "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1')" 2>/dev/null; then
  setsid -f env GDK_BACKEND=x11 python3 "$SCRIPT_DIR/linux_window.py" "$URL" >/dev/null 2>&1 </dev/null
  exit 0
fi

# Fallback: standalone Chrome app window
for browser in google-chrome chromium chromium-browser brave-browser microsoft-edge; do
  if command -v "$browser" >/dev/null 2>&1; then
    setsid -f "$browser" \
      --app="$URL" \
      --class="LemonQuickBadge" \
      --name="LemonQuickBadge" \
      --user-data-dir="$PROFILE_DIR" \
      --window-size=415,720 \
      --no-first-run \
      --no-default-browser-check \
      >/dev/null 2>&1 </dev/null
    exit 0
  fi
done

exec xdg-open "$URL"
