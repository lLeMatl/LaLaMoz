#!/usr/bin/env bash
# pull-latest.sh — سرور خودش آخرین کد را از GitHub می‌گیرد و update.sh را اجرا می‌کند.
#
# طراحی: اجرا با root (توسط systemd path/timer unit، دکمهٔ پنل، یا دستی).
# مخزن عمومی است و آرشیو شاخه از codeload.github.com بدون توکن دانلود می‌شود؛
# سرور فقط خروجی به GitHub وصل می‌شود، هیچ کلید/توکنی روی دیسک لازم نیست.
#
# ویژگی‌ها (نسخهٔ حرفه‌ای):
#   • قفل انحصاری (flock) → هرگز دیپلوی هم‌زمان یا دوبل.
#   • idempotent: اگر SHA شاخه با نسخهٔ نصب‌شده یکی باشد (مگر --force) کاری نمی‌کند.
#   • وضعیت اتمیک در update-status.json (خواننده هرگز فایل نیمه‌نوشته نمی‌بیند).
#   • وب‌هوک / پنل / تایمر همگی فقط یک فایل درخواست لمس می‌کنند؛ اجرا یکتاست.
#   • بررسی سلامت پس از دیپلوی؛ در شکست، update.sh کد را برمی‌گرداند (rollback).
#   • خودآپدیت: اسکریپت‌های deploy تازه را از ریلیز روی مسیر canonical نصب می‌کند.
#
# حالت‌ها:
#   sudo bash pull-latest.sh                 # دستی (بررسی SHA → دیپلوی در صورت تغییر)
#   sudo bash pull-latest.sh --from-request  # از systemd path unit (پنل/وب‌هوک)
#   sudo bash pull-latest.sh --force         # حتی اگر SHA عوض نشده باشد
#   sudo bash pull-latest.sh --check         # فقط بررسی نسخه (بدون دیپلوی)
#   sudo bash pull-latest.sh --status        # چاپ وضعیت فعلی (JSON)
#   sudo bash pull-latest.sh --dry-run       # آماده‌سازی تا پیش از اجرای update.sh
set -euo pipefail

BASE=${AOP_BASE:-/opt/aop}
REQ_DIR="$BASE/shared/requests"
REQ_FILE="$REQ_DIR/update.request"
STATUS="$BASE/shared/update-status.json"
SHA_FILE="$BASE/shared/deployed-sha"
LOG="$BASE/shared/update.log"
SOURCE_ENV="$BASE/shared/deploy-source.env"
TARBALL="$BASE/incoming/aop-release-latest.tar.gz"
LOCK="$BASE/shared/.pull-latest.lock"

# پیش‌فرض‌ها؛ با deploy-source.env (نوشته‌شده توسط setup-auto-pull.sh) بازنویسی می‌شوند.
# This file is root-consumed configuration, not shell code.  Parse only the two
# known keys and validate them before using them in URLs or Git commands.
REPO="lLeMatl/LaLaMoz"
BRANCH="main"
if [[ -f "$SOURCE_ENV" ]]; then
  REPO=""
  BRANCH=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line=${line%$'\r'}
    [[ -z "$line" || "$line" == \#* ]] && continue
    [[ "$line" == *=* ]] || { echo "invalid deploy source configuration" >&2; exit 1; }
    key=${line%%=*}; value=${line#*=}
    case "$key" in
      REPO) REPO=$value ;;
      BRANCH) BRANCH=$value ;;
      *) echo "invalid deploy source key" >&2; exit 1 ;;
    esac
  done < "$SOURCE_ENV"
fi
# مقدار خالی را به پیش‌فرض برمی‌گرداند (اگر فایل چیزی را خالی گذاشته باشد).
[[ -z "${REPO:-}" ]] && REPO="lLeMatl/LaLaMoz"
[[ -z "${BRANCH:-}" ]] && BRANCH="main"
[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$REPO" != *..* ]] || { echo "invalid deploy repository" >&2; exit 1; }
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ && "$BRANCH" != *..* && "$BRANCH" != /* && "$BRANCH" != *- ]] \
  || { echo "invalid deploy branch" >&2; exit 1; }

# ── تجزیهٔ آرگومان ──
FROM_REQUEST=0
FORCE=0
DRY_RUN=0
MODE="deploy"
for a in "$@"; do
  case "$a" in
    --from-request) FROM_REQUEST=1 ;;
    --force)        FORCE=1 ;;
    --dry-run)      DRY_RUN=1 ;;
    --check)        MODE="check" ;;
    --status)       MODE="status" ;;
    --help|-h)      sed -n '2,30p' "$0"; exit 0 ;;
    *) echo "unknown argument: $a" >&2; echo "usage: pull-latest.sh [--from-request|--force|--dry-run|--check|--status]" >&2; exit 2 ;;
  esac
done

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید" >&2; exit 1; }

# ── زیرساخت وضعیت ──
mkdir -p "$REQ_DIR" "$(dirname "$STATUS")" "$BASE/incoming"
# پوشهٔ درخواست‌ها باید برای کاربر بی‌امتیاز (aop: پنل/وب‌هوک) قابل نوشتن باشد.
chown aop:aop "$REQ_DIR" 2>/dev/null || true
chmod 755 "$REQ_DIR"
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
STARTED=$(now)

# وضعیت اتمیک: نوشتن در فایل موقت و os.replace (اتمیک روی همان فایل‌سیستم).
write_status() {
  # $1 state  $2 message  $3 sha  $4 finished(0/1)  $5 extra(json اختیاری)
  local state="$1" message="$2" sha="${3:-}" finished="${4:-0}" extra="${5:-}"
  local at; at=$(now)
  PYTHONIOENCODING=utf-8 python3 - "$STATUS" "$state" "$message" "$sha" "$STARTED" "$at" "$finished" "$REPO" "$BRANCH" "$extra" <<'PY'
import json, os, sys
path, state, message, sha, started, finished, finished_flag, repo, branch, extra = sys.argv[1:11]
data = {
    "state": state,
    "message": message,
    "sha": (sha or "")[:12],
    "full_sha": sha or "",
    "repo": repo,
    "branch": branch,
    "started_at": started,
    "updated_at": finished,
    "finished": finished_flag == "1",
    "log": "/opt/aop/shared/update.log",
}
if extra:
    try:
        data.update(json.loads(extra))
    except Exception:
        pass
tmp = path + ".tmp"
with open(tmp, "w", encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False)
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
}

# ── حالت فقط‌وضعیت ──
if [[ "$MODE" == "status" ]]; then
  if [[ -f "$STATUS" ]]; then cat "$STATUS"; echo; else echo '{"state":"unknown"}'; fi
  exit 0
fi

# ── قفل انحصاری: جلوی دیپلوی هم‌زمان ──
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "قفل در اختیار فرآیند دیگر است؛ این تریگر نادیده گرفته شد."
  write_status "running" "بروزرسانی دیگری در حال اجراست؛ تریگر نادیده گرفته شد." "" 1
  exit 0
fi
echo "pid=$$ started=$STARTED" > "$LOCK"   # فقط اطلاعات دیباگ (روی قفل تأثیر ندارد)

# فایل درخواست را همان‌اول برمی‌داریم تا systemd بارها تریگر نکند.
[[ "$FROM_REQUEST" == "1" ]] && rm -f "$REQ_FILE"

# پاک‌سازی در خروج (قفل با بسته‌شدن fd ۹ آزاد می‌شود).
cleanup() { local rc=$?; echo "$(date -u +%FT%TZ) pull-latest exit rc=$rc" >> "$LOG"; }
trap cleanup EXIT

step() { echo; echo "══ $* ══"; }
log()  { echo "[$(date -u +%FT%TZ)] $*"; }

# ── شناسایی SHA شاخه ──
# اولویت: API عمومی گیت‌هاب (بدون توکن)، سپس سربرگ pax آرشیو.
fetch_sha() {
  local api=""
  api=$(curl -fsSL --max-time 20 -H 'Accept: application/vnd.github+json' \
        "https://api.github.com/repos/$REPO/commits/$BRANCH" 2>/dev/null \
        | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d.get("sha",""))' 2>/dev/null) || true
  if [[ -n "$api" ]]; then echo "$api"; return; fi
  local t; t=$(mktemp "$BASE/incoming/pull-sha-XXXXXX.tar.gz")
  if curl -fsSL --retry 2 --connect-timeout 15 --max-time 120 -o "$t" \
        "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" 2>/dev/null; then
    local p; p=$(tar -xOzf "$t" --wildcards '*pax_global_header*' 2>/dev/null \
          | sed -n 's/^.*comment=\([0-9a-f]\{40\}\).*$/\1/p' | head -1) || true
    rm -f "$t"
    [[ -n "$p" ]] && { echo "$p"; return; }
  fi
  echo ""
}

# ── حالت فقط‌بررسی ──
if [[ "$MODE" == "check" ]]; then
  write_status "checking" "در حال بررسی نسخهٔ تازه روی GitHub…"
  SHA=$(fetch_sha)
  DEPLOYED=$(cat "$SHA_FILE" 2>/dev/null || true)
  if [[ -z "$SHA" ]]; then
    write_status "error" "دریافت SHA از GitHub ناموفق بود (محدودیت API یا شبکه)." "" 1
    echo "✖ دریافت SHA ناموفق"
    exit 1
  fi
  if [[ "$SHA" == "$DEPLOYED" ]]; then
    write_status "idle" "سرور به‌روز است ($(echo "$SHA" | cut -c1-12))." "$SHA" 1
    echo "✓ به‌روز ($SHA)"
  else
    write_status "available" "نسخهٔ تازه در دسترس: $(echo "$SHA" | cut -c1-12) (نصب: ${DEPLOYED:0:12})." "$SHA" 1
    echo "↑ نسخهٔ تازه: $SHA (نصب: $DEPLOYED)"
  fi
  exit 0
fi

# ── حالت دیپلوی ──
write_status "running" "در حال بررسی نسخهٔ تازه روی GitHub…"
step "دانلود آرشیو از GitHub"
URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH"
TMPTAR=$(mktemp "$BASE/incoming/pull-XXXXXX.tar.gz")
trap 'rm -f "$TMPTAR"; cleanup' EXIT
if ! curl -fsSL --retry 3 --retry-delay 3 --connect-timeout 15 --max-time 300 -o "$TMPTAR" "$URL"; then
  write_status "failed" "دانلود از GitHub ناموفق بود (شبکه/دسترسی خروجی)." "" 1
  echo "✖ دانلود ناموفق"
  exit 1
fi
log "downloaded $(du -h "$TMPTAR" | cut -f1)"

SHA=$(fetch_sha)
DEPLOYED=$(cat "$SHA_FILE" 2>/dev/null || true)
log "commit=$SHA deployed=${DEPLOYED:-none}"
SHA_FOR_STAMP="$SHA"
if [[ -z "$SHA" ]]; then
  # نتوانستیم SHA را تشخیص دهیم؛ برای idempotency ایمن از هش محتوا استفاده می‌کنیم.
  SHA="content:$(sha256sum "$TMPTAR" | cut -d' ' -f1)"
  SHA_FOR_STAMP="unknown"
  log "SHA نامشخص؛ از هش محتوا استفاده می‌شود."
fi

if [[ "$SHA" == "$DEPLOYED" && "$FORCE" != "1" ]]; then
  echo "✓ همین نسخه از قبل نصب است؛ بدون تغییر."
  write_status "idle" "سرور از قبل به‌روزترین نسخه است." "$DEPLOYED" 1
  rm -f "$TMPTAR"; trap - EXIT; exit 0
fi

if [[ "$DRY_RUN" == "1" ]]; then
  echo "dry-run: نسخهٔ تازه آماده بود ($SHA)؛ بدون اجرای update.sh."
  write_status "idle" "dry-run: نسخهٔ تازه آماده بود (اجرا نشد)." "$SHA" 1
  rm -f "$TMPTAR"; trap - EXIT; exit 0
fi

step "آماده‌سازی ریلیز"
WORK=$(mktemp -d "$BASE/incoming/unpack-XXXXXX")
trap 'rm -rf "$TMPTAR" "$WORK"; cleanup' EXIT
tar -xzf "$TMPTAR" -C "$WORK"
ROOT=$(find "$WORK" -maxdepth 1 -mindepth 1 -type d | head -1)
if [[ -z "$ROOT" ]]; then
  write_status "failed" "ساختار آرشیو نامعتبر است." "" 1
  echo "✖ ساختار آرشیو نامعتبر"
  exit 1
fi
# بالا بردن یک لایهٔ اضافی در صورت وجود (ریلیز دستی از پوشه)
if [[ ! -f "$ROOT/deploy/update.sh" ]]; then
  INNER=$(find "$ROOT" -maxdepth 3 -type f -path '*/deploy/update.sh' 2>/dev/null | head -1)
  [[ -n "$INNER" ]] && ROOT=$(dirname "$(dirname "$INNER")")
fi
# مهر نسخه (تا release.json و متای صفحه SHA درست داشته باشند)
if [[ -f "$ROOT/scripts/stamp_release.py" && "$SHA_FOR_STAMP" != "unknown" ]]; then
  python3 "$ROOT/scripts/stamp_release.py" "$ROOT" "$SHA_FOR_STAMP" 2>/dev/null || true
fi
tar -czf "$TARBALL" -C "$ROOT" .
log "release $(du -h "$TARBALL" | cut -f1)"

step "اجرای update.sh (بکاپ → migrate → restart → health → rollback)"
write_status "running" "در حال نصب نسخهٔ تازه روی سرور…" "$SHA"
UPDATER="$BASE/current/deploy/update.sh"
if [[ ! -f "$UPDATER" ]]; then
  # ممکن است current هنوز به ریلیز قبلی اشاره کند؛ از ریلیز تازه استفاده کن.
  UPDATER="$ROOT/deploy/update.sh"
fi
if [[ ! -f "$UPDATER" ]]; then
  write_status "failed" "update.sh پیدا نشد (نصب ناقص است)." "" 1
  echo "✖ update.sh پیدا نشد"
  exit 1
fi
set +e
bash "$UPDATER" "$TARBALL"
RC=$?
set -e
if [[ $RC -ne 0 ]]; then
  write_status "failed" "بروزرسانی ناموفق؛ نسخهٔ قبلی بازگردانده شد. لاگ: $LOG" "$SHA" 1
  echo "✖ update.sh با کد $RC شکست خورد"
  exit $RC
fi

# ── دروازهٔ سلامت نهایی ──
step "بررسی سلامت نهایی"
ok=0
for i in $(seq 1 20); do
  sleep 2
  if curl -fsS -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ >/dev/null 2>&1; then ok=1; break; fi
done
if [[ $ok -ne 1 ]]; then
  write_status "failed" "سلامت پس از دیپلوی تأیید نشد؛ لاگ: $LOG" "$SHA" 1
  echo "✖ سلامت پس از دیپلوی تأیید نشد"
  exit 1
fi

printf '%s\n' "$SHA" > "$SHA_FILE"; chmod 644 "$SHA_FILE"
rm -f "$TARBALL"
echo "✓ بروزرسانی کامل شد: $SHA"
write_status "done" "بروزرسانی با موفقیت انجام شد؛ سرور روی نسخهٔ تازه است." "$SHA" 1
