#!/usr/bin/env bash
# Safe, project-aware VPS restart helper.
# Usage: sudo bash /opt/aop/current/deploy/restart-vps.sh [--dry-run]
set -Eeuo pipefail

BASE_DIR="${AOP_BASE_DIR:-/opt/aop}"
CURRENT_DIR="$BASE_DIR/current"
GUNICORN_UNIT="aop-gunicorn.service"
NGINX_UNIT="nginx.service"
HEALTH_URL="${AOP_HEALTH_URL:-http://127.0.0.1:8001/api/v1/health/}"
DRY_RUN=0

case "${1:-}" in
  "") ;;
  --dry-run) DRY_RUN=1 ;;
  -h|--help)
    echo "Usage: sudo bash $CURRENT_DIR/deploy/restart-vps.sh [--dry-run]"
    exit 0
    ;;
  *) echo "Unknown argument: $1" >&2; exit 2 ;;
esac

if [[ "$DRY_RUN" == "1" ]]; then
  cat <<PLAN
VPS restart plan:
1. Ensure $GUNICORN_UNIT exists using $CURRENT_DIR/deploy/systemd/$GUNICORN_UNIT
2. Validate Nginx configuration with: nginx -t
3. Restart the Django service: systemctl restart $GUNICORN_UNIT
4. Reload or start Nginx: systemctl reload-or-restart $NGINX_UNIT
5. Restart optional aop-arman-speech.service only when its unit is installed
6. Verify JSON health at $HEALTH_URL (status=ok and db=true)
The legacy unit name "gunicorn.service" is not used.
PLAN
  exit 0
fi

if [[ "$EUID" -ne 0 ]]; then
  echo "Run as root: sudo bash $CURRENT_DIR/deploy/restart-vps.sh" >&2
  exit 1
fi

command -v systemctl >/dev/null 2>&1 || { echo "systemctl is unavailable; this host is not running systemd." >&2; exit 1; }
command -v nginx >/dev/null 2>&1 || { echo "nginx command not found." >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl command not found." >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "python3 command not found." >&2; exit 1; }

UNIT_SOURCE="$CURRENT_DIR/deploy/systemd/$GUNICORN_UNIT"
UNIT_TARGET="/etc/systemd/system/$GUNICORN_UNIT"

[[ -f "$UNIT_SOURCE" ]] || {
  echo "Cannot find the project systemd unit: $UNIT_SOURCE" >&2
  echo "The correct service name is $GUNICORN_UNIT (not gunicorn.service)." >&2
  exit 1
}

if ! cmp -s "$UNIT_SOURCE" "$UNIT_TARGET" 2>/dev/null; then
  install -m 0644 "$UNIT_SOURCE" "$UNIT_TARGET"
  systemctl daemon-reload
  echo "Installed/refreshed $GUNICORN_UNIT"
fi

echo "Checking Nginx configuration..."
nginx -t
echo "Restarting $GUNICORN_UNIT..."
systemctl restart "$GUNICORN_UNIT"
echo "Reloading Nginx..."
systemctl reload-or-restart "$NGINX_UNIT"

SPEECH_UNIT="$CURRENT_DIR/deploy/systemd/aop-arman-speech.service"
if [[ -f "$SPEECH_UNIT" ]] && systemctl cat aop-arman-speech.service >/dev/null 2>&1; then
  echo "Restarting optional aop-arman-speech.service..."
  systemctl restart aop-arman-speech.service || echo "Warning: speech service did not restart; core web service is checked separately." >&2
fi

echo "Waiting for backend health..."
HEALTH=""
for attempt in $(seq 1 30); do
  HEALTH="$(curl -fsS --connect-timeout 2 --max-time 5 "$HEALTH_URL" 2>/dev/null || true)"
  if [[ -n "$HEALTH" ]] && printf '%s' "$HEALTH" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    raise SystemExit(1)
raise SystemExit(0 if data.get("status") == "ok" and data.get("db") is True else 1)
'; then
    echo "VPS health: OK (status=ok, db=true)"
    systemctl is-active --quiet "$GUNICORN_UNIT"
    systemctl is-active --quiet "$NGINX_UNIT"
    echo "Services active: $GUNICORN_UNIT, $NGINX_UNIT"
    exit 0
  fi
  sleep 2
done

echo "VPS health check failed after 60 seconds." >&2
systemctl --no-pager --full status "$GUNICORN_UNIT" "$NGINX_UNIT" || true
echo "Check: journalctl -u $GUNICORN_UNIT -n 80 --no-pager" >&2
exit 1
