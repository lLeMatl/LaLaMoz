#!/usr/bin/env bash
# نوشتن مقدارهای محرمانه در /opt/aop/shared/.env — «همیشه امن، هیچ‌وقت شکست‌ناپذیر».
#
# چرا لازم است: کلید هوش مصنوعی نباید در گیت باشد و کاربر aopdeploy اجازهٔ خواندن .env را
# ندارد (root:root 640). این اسکریپت با root اجرا می‌شود، فایل قبلی را (در صورت وجود)
# پشتیبان می‌گیرد، کلید را idempotent می‌نویسد و فقط نام کلیدها را لاگ می‌کند — هرگز مقدار.
#
# اجرا با root:
#   sudo bash write-env.sh KEY=VALUE [KEY=VALUE ...]
#   echo 'AI_UPSTREAM_KEY=...' | sudo bash write-env.sh --stdin
#   sudo bash write-env.sh --allow IP_OR_HOST        (افزودن به ALLOWED_HOSTS/CSRF)
#   sudo bash write-env.sh --restart                 (ری‌استارت aop-gunicorn)
set -euo pipefail
# This script handles secret assignments.  Disable inherited xtrace immediately
# so a caller cannot copy values into a deploy log while sourcing this file.
set +x

BASE=${AOP_BASE:-/opt/aop}
ENVF="$BASE/shared/.env"
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ENV_COMMAND="$SCRIPT_DIR/ci/env_command.py"
PAIRS=(); ALLOW=""; RESTART=0; USE_STDIN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --stdin) USE_STDIN=1; shift ;;
    --allow) ALLOW="${2:?--allow <domain-or-ip>}"; shift 2 ;;
    --restart) RESTART=1; shift ;;
    --*) echo "usage: write-env.sh [--stdin] [--allow HOST] [--restart] [KEY=VALUE ...]"; exit 2 ;;
    *) PAIRS+=("$1"); shift ;;
  esac
done
[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }
[[ -f "$ENVF" ]] || { echo "✖ $ENVF پیدا نشد (نصب ناقص است)"; exit 1; }
[[ -f "$ENV_COMMAND" ]] || { echo "environment runner missing from release" >&2; exit 1; }

if [[ "$USE_STDIN" == "1" ]]; then
  # هر خط KEY=VALUE؛ خطوط خالی/نظر و بدون '=' نادیده گرفته می‌شوند
  while IFS= read -r line; do
    line="$(printf '%s' "$line" | tr -d '\r')"
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" == *=* ]] || { echo "invalid environment input" >&2; exit 2; }
    PAIRS+=("$line")
  done
fi

# Validate every assignment before creating a backup or changing the live file.
# Check the raw key here as well: stdin may contain export/whitespace syntax that
# the general dotenv reader accepts, but this writer must not silently skip it.
for pair in "${PAIRS[@]}"; do
  [[ "$pair" == *=* && "$pair" != *$'\n'* && "$pair" != *$'\r'* ]] || {
    echo "invalid environment assignment" >&2; exit 2;
  }
  key="${pair%%=*}"
  [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || {
    echo "invalid environment key" >&2; exit 2;
  }
done
# The helper reads stdin so secret values never become command-line arguments.
if ! printf '%s\n' "${PAIRS[@]}" | "$BASE/venv/bin/python" "$ENV_COMMAND" --validate >/dev/null 2>&1; then
  echo "invalid or unsafe environment assignment" >&2
  exit 2
fi

# ۰) مجوز و مالکیت: root مالک بماند، گروه aop فقط خواندن (همان چیزی که systemd لازم دارد)
chown root:aop "$ENVF" 2>/dev/null || chown root:root "$ENVF" 2>/dev/null || true
chmod 640 "$ENVF"

# ۱) پشتیبان قبل از هر تغییر (واگردانی آسان)
BAK="/var/lib/aop/env-backups/env-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$(dirname "$BAK")"
install -m 600 "$ENVF" "$BAK"
echo "backup: $BAK"

# ۲) نوشتن کلیدها (idempotent: جایگزینی همان خط، بدون تکرار)
for pair in "${PAIRS[@]:-}"; do
  [[ -n "${pair:-}" ]] || continue
  key="${pair%%=*}"; val="${pair#*=}"
  [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { echo "⚠️ نام کلید نامعتبر: $key"; continue; }
  if grep -q "^${key}=" "$ENVF"; then
    # مقدار با | به‌عنوان جداکننده؛ کاراکترهای ویژه sed مشکلی نمی‌سازند
    python3 - "$ENVF" "$key" "$val" <<'PY'
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, encoding="utf-8").read().splitlines()
out = [f"{key}={val}" if ln.startswith(f"{key}=") else ln for ln in lines]
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENVF"
  fi
  # مهم: فقط نام و طول، هرگز مقدار
  echo "set: $key (len=${#val})"
done

# ۳) دامنه/IP → ALLOWED_HOSTS و CSRF_TRUSTED_ORIGINS
if [[ -n "$ALLOW" ]]; then
  python3 - "$ENVF" "$ALLOW" <<'PY'
import sys
path, host = sys.argv[1], sys.argv[2].strip().strip("/")
lines = open(path, encoding="utf-8").read().splitlines()

def upsert(key: str, extra: list[str]):
    idx = next((i for i, ln in enumerate(lines) if ln.startswith(f"{key}=")), None)
    current = []
    if idx is not None:
        current = [x.strip() for x in lines[idx].split("=", 1)[1].split(",") if x.strip()]
    merged = current + [x for x in extra if x not in current]
    new = f"{key}={','.join(merged)}"
    if idx is None:
        lines.append(new)
    else:
        lines[idx] = new

hosts = [host, f"www.{host}"] if not host.replace(".", "").isdigit() else [host]
upsert("DJANGO_ALLOWED_HOSTS", hosts)
upsert("DJANGO_CSRF_TRUSTED_ORIGINS", [f"https://{h}" for h in hosts] + [f"http://{h}" for h in hosts])
open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n")
print("allowed:", host)
PY
fi

# ۴) اعتبارسنجی: سرویس باید بتواند با این env بالا بیاید (بدون چاپ مقدار)
chown root:aop "$ENVF" 2>/dev/null || chown root:root "$ENVF" 2>/dev/null || true
chmod 640 "$ENVF"
export DJANGO_SETTINGS_MODULE=config.settings.prod
cd "$BASE/current/backend"
if "$BASE/venv/bin/python" "$ENV_COMMAND" "$ENVF" "$BASE/venv/bin/python" -c "import django;django.setup();print('env ok')" >/dev/null 2>&1; then
  echo "✓ env با تنظیمات production سازگار است"
else
  echo "✖ env با تنظیمات production سازگار نیست — پشتیبان: $BAK"
  echo "  واگردانی: cp $BAK $ENVF && systemctl restart aop-gunicorn"
  exit 1
fi

if [[ "$RESTART" == "1" ]]; then
  systemctl restart aop-gunicorn
  for i in $(seq 1 20); do
    sleep 1
    curl -fsS -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ >/dev/null 2>&1 && { echo "✓ سرویس ری‌استارت شد (health ok)"; exit 0; }
  done
  echo "⚠️ سرویس بالا نیامد: journalctl -u aop-gunicorn -n 30 --no-pager"; exit 1
fi
echo "✓ تمام شد (برای اعمال: systemctl restart aop-gunicorn یا --restart بدهید)"
