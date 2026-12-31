#!/usr/bin/env bash
# به‌روزرسانی کنترل‌شده: بکاپ → ریلیز تازه → migrate → restart → health → rollback کد در شکست.
# هیچ‌گاه دیتابیس پاک نمی‌شود. اجرا با root (توسط GitHub Actions یا دستی):
#   sudo bash /opt/aop/current/deploy/update.sh /opt/aop/incoming/release.tar.gz
set -euo pipefail
# The updater loads shared/.env as data below.  Never inherit xtrace from a
# caller; otherwise secret assignments would be copied into the deployment log.
set +x
umask 077

# ── نصب ابزار بروزرسانی خودکار (pull-based) ──
# مکانیزم دیپلوی را با کد هم‌گام می‌کند: اسکریپت‌های pull + گیرندهٔ وب‌هوک + یونیت‌های
# systemd را از ریلیز تازه روی مسیرهای canonical نصب می‌کند تا بروزرسانیِ خودِ سیستم
# بروزرسانی نیز همیشه از همان کدِ روی main بیاید. نان‌فیتال است تا دیپلوی اصلی
# هرگز به‌خاطر یک خطای جزئی در نصب یونیت نشکند.
install_pull_tooling() {
  local SRC="$1"
  [[ -d "$SRC/deploy" ]] || return 0
  for f in pull-latest.sh setup-auto-pull.sh webhook-receiver.py; do
    if [[ -f "$SRC/deploy/$f" ]]; then
      install -m 755 -o root -g root "$SRC/deploy/$f" /opt/aop/current/deploy/$f 2>/dev/null \
        && echo "installed $f" || true
    fi
  done
  if [[ -f "$SRC/deploy/ci/env_command.py" ]]; then
    mkdir -p /opt/aop/current/deploy/ci 2>/dev/null || true
    install -m 644 -o root -g root "$SRC/deploy/ci/env_command.py" \
      /opt/aop/current/deploy/ci/env_command.py 2>/dev/null || true
  fi
  if [[ -d "$SRC/deploy/systemd" ]]; then
    for u in aop-pull-latest.path aop-pull-latest.service aop-pull-latest.timer aop-deploy-webhook.service; do
      if [[ -f "$SRC/deploy/systemd/$u" ]]; then
        install -m 644 -o root -g root "$SRC/deploy/systemd/$u" /etc/systemd/system/$u 2>/dev/null \
          && echo "installed $u" || true
      fi
    done
    systemctl daemon-reload 2>/dev/null || true
    systemctl enable --now aop-pull-latest.path 2>/dev/null || true
    systemctl enable --now aop-pull-latest.timer 2>/dev/null || true
    systemctl restart aop-deploy-webhook.service 2>/dev/null || true
  fi
}

# حالت ویژهٔ دیپلوی خودکار: فقط اسکریپت‌های تازه را (از ریلیز) روی همین مسیر نصب می‌کند.
# sudoers کاربر دیپلوی فقط «bash /opt/aop/current/deploy/update.sh *» را مجاز می‌داند،
# پس بدون این حالت، اصلاح خودِ این اسکریپت هرگز به سرور نمی‌رسید.
if [[ "${1:-}" == "--install-scripts" ]]; then
  SRC_DIR="${2:?usage: update.sh --install-scripts <dir-with-deploy-files>}"
  HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  for f in update.sh backup.sh doctor.sh from-zip.sh session-eternal.sh write-env.sh; do
    [[ -f "$SRC_DIR/$f" ]] || continue
    install -m 755 -o root -g root "$SRC_DIR/$f" "$HERE/$f"
    echo "installed $f"
  done
  if [[ -f "$SRC_DIR/ci/env_command.py" ]]; then
    mkdir -p "$HERE/ci"
    install -m 644 -o root -g root "$SRC_DIR/ci/env_command.py" "$HERE/ci/env_command.py"
    echo "installed ci/env_command.py"
  fi
  install_pull_tooling "$SRC_DIR"
  exit 0
fi

[[ $EUID -eq 0 ]] || { echo "خطا: با root اجرا کنید"; exit 1; }

# آرگومان‌های سوییچ (قابل ترکیب با مسیر آرشیو)
SKIP_BACKUP=0
ARGS=()
for a in "$@"; do
  case "$a" in
    --skip-backup) SKIP_BACKUP=1 ;;
    *) ARGS+=("$a") ;;
  esac
done
set -- "${ARGS[@]:-}"
TARBALL="${1:?usage: update.sh [--skip-backup] <release.tar.gz>}"
[[ -f "$TARBALL" ]] || { echo "آرشیو پیدا نشد: $TARBALL"; exit 1; }

# خودترمیمی: نسخهٔ روی دیسک ممکن است قدیمی/معیوب باشد و اصلاح‌ها هرگز نرسند. این کپی
# (که از خود ریلیز اجرا شده) جایگزین آن می‌شود تا اجرای بعدی سالم باشد.
SELF=$(readlink -f "${BASH_SOURCE[0]}")
CANON=$(readlink -f /opt/aop/current/deploy/update.sh 2>/dev/null || echo "")
if [[ -n "$CANON" && "$SELF" != "$CANON" ]]; then
  install -m 755 -o root -g root "$SELF" "$CANON" 2>/dev/null && echo "self-installed updater: $CANON" || true
  [[ -f "$(dirname "$SELF")/backup.sh" ]] && install -m 755 -o root -g root "$(dirname "$SELF")/backup.sh" "$(dirname "$CANON")/backup.sh" 2>/dev/null || true
fi
install_pull_tooling "$(dirname "$SELF")"

BASE=/opt/aop
APP_USER=aop
TS=$(date +%Y%m%d%H%M%S)
REL="$BASE/releases/$TS"
PREV=$(readlink -f "$BASE/current" 2>/dev/null || true)

# لاگ مرحله‌ای روی خود سرور؛ چون لاگ GitHub Actions روی این ریپو قابل دانلود نیست.
# نتیجهٔ اجرا در /opt/aop/shared/update.log می‌ماند (ریلیز تازه این فایل را پاک نمی‌کند).
LOG=/opt/aop/shared/update.log
mkdir -p /opt/aop/shared
: > "$LOG"
chmod 600 "$LOG"
exec > >(tee -a "$LOG") 2>&1
START_TS=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo "▶ update.sh از $START_TS برای $TARBALL"

on_exit() {
  local rc=$?
  set +x
  if [[ $rc -ne 0 ]]; then
    echo "✖ شکست در خط $LINENO (کد $rc) — $LOG"
    # Do not dump the log here: it can contain credentials from a failed command.
    echo "   جزئیات محرمانه در لاگ سرور نگه داشته می‌شود و در خروجی اکشن چاپ نمی‌شود."
  fi
}

# Never enable xtrace in this script.  Several steps load shared/.env; xtrace
# would copy every AI key, database password, token and session setting into the
# deploy log (and then into GitHub annotations/artifacts).
step() { echo; echo "══ $* ══"; }
# Keep the failure handler installed; replacing it with `set +x` would skip it.
trap on_exit EXIT

rollback_code() {
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    echo "⛔ شکست — بازگشت کد به نسخهٔ قبل: $PREV"
    ln -sfn "$PREV" "$BASE/current"
    systemctl restart aop-gunicorn || true
    echo "اگر migration جدید اجرا شده و ناسازگار است، طبق docs/backend/backup-restore.md"
    echo "بکاپ predeploy-$TS را با restore.sh بازگردانی کنید (دستی و با تأیید)."
  fi
}

step "پیش‌بینی محیط (preflight)"
echo "host=$(hostname) user=$(id -un) now=$(date -u +%FT%TZ)"
echo "previous=$(readlink -f "$BASE/current" 2>/dev/null || echo none)"
pg_isready -q && echo "postgres=ready" || echo "postgres=DOWN"
PGV=$(ls /etc/postgresql 2>/dev/null | sort -n | tail -1 || echo unknown)
echo "postgres_version=$PGV"
# این اسکریپت با root اجرا می‌شود؛ sudo تودرتو (تنزل به aop/postgres) از طرف کاربر
# دیپلوی رمز می‌خواهد و کل دیپلوی را می‌کشد. root مستقیم کار را انجام می‌دهد.
echo "schema_owner=$(psql -U postgres -tAc "select pg_get_userbyid(nspowner) from pg_namespace where nspname='public'" -d aop 2>&1 | head -1)"
echo "db_tables=$(psql -U postgres -tAc "select count(*) from information_schema.tables where table_schema='public'" -d aop 2>&1 | head -1)"
echo "venv=$([[ -x "$BASE/venv/bin/python" ]] && "$BASE/venv/bin/python" -V 2>&1 || echo missing)"
echo "disk=$(df --output=pcent /opt 2>/dev/null | tail -1 | tr -d ' ')"
echo "free_ram_mb=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)"
echo "service=$(systemctl is-active aop-gunicorn 2>/dev/null || true) nginx=$(systemctl is-active nginx 2>/dev/null || true)"

step "── ریلیز $TS ──"
mkdir -p "$REL"
tar -xzf "$TARBALL" -C "$REL"
chown -R "$APP_USER:$APP_USER" "$REL"

# اگر آرشیو یک لایهٔ اضافه ساخته باشد (مثلاً ریلیز دستی از پوشه)، آن را بالا بیاور.
if [[ ! -f "$REL/deploy/update.sh" ]]; then
  INNER=$(find "$REL" -maxdepth 3 -type f -path '*/deploy/update.sh' 2>/dev/null | head -1)
  if [[ -n "$INNER" ]]; then
    ROOTDIR=$(dirname "$(dirname "$INNER")")
    shopt -s dotglob
    mv "$ROOTDIR"/* "$REL"/ 2>/dev/null || true
    shopt -u dotglob
  fi
fi
[[ -f "$REL/deploy/update.sh" ]] || { echo "خطا: ساختار ریلیز معتبر نیست (deploy/update.sh نیست)"; exit 1; }

# خودبه‌روزرسانی updater: نسخهٔ در حال اجرا ممکن است یک ریلیز عقب باشد؛
# کپی تازهٔ همین ریلیز را روی مسیر رسمی نصب می‌کنیم تا اجرای بعدی حتماً تازه باشد.
CANON_NOW=$(readlink -f /opt/aop/current/deploy/update.sh 2>/dev/null || true)
if [[ -n "$CANON_NOW" ]] && ! cmp -s "$REL/deploy/update.sh" "$CANON_NOW" 2>/dev/null; then
  install -m 755 -o root -g root "$REL/deploy/update.sh" "$CANON_NOW" 2>/dev/null     && echo "updater refreshed: $CANON_NOW" || true
fi
install_pull_tooling "$REL"

step "── بکاپ پیش از دیپلوی ──"
if [[ "$SKIP_BACKUP" == "1" ]]; then
  echo "بکاپ در این اجرا از بیرون گرفته شده است (--skip-backup)"
elif ! bash "$REL/deploy/backup.sh" --tag "predeploy-$TS"; then
  # بکاپ ناموفق = هشدار بزرگ، نه توقف: migrationها افزایشی‌اند و rollback فقط کد را برمی‌گرداند.
  echo "⚠️⚠️  بکاپ پیش از دیپلوی ناموفق بود — دیپلوی ادامه می‌یابد."
  echo "    پیش از مهاجرت‌های حساس، بکاپ دستی بگیرید: sudo bash $BASE/current/deploy/backup.sh --tag manual"
  if [[ "${ALLOW_DEPLOY_WITHOUT_BACKUP:-1}" != "1" ]]; then rollback_code; exit 1; fi
fi

ln -sfn "$BASE/shared/.env" "$REL/backend/.env"

step "── وابستگی‌ها ──"
if ! "$BASE/venv/bin/pip" install -r "$REL/backend/requirements.txt"; then
  rollback_code; exit 1
fi

step "── migration ──"
# Parse the environment as data; never source a file that may contain secrets
# or shell substitutions into a root shell.
ENV_COMMAND="$REL/deploy/ci/env_command.py"
[[ -f "$ENV_COMMAND" ]] || { echo "environment runner missing from release" >&2; rollback_code; exit 1; }
run_with_env() {
  "$BASE/venv/bin/python" "$ENV_COMMAND" "$BASE/shared/.env" "$@"
}
if ! (
  cd "$REL/backend" &&
  run_with_env "$BASE/venv/bin/python" manage.py migrate --noinput &&
  run_with_env "$BASE/venv/bin/python" manage.py createcachetable django_cache --database default
); then
  rollback_code; exit 1
fi

# ── نشست بی‌پایان ──
# سیاست محصول فرم ورود ندارد؛ اگر عمر نشست ۱۴ روز بماند، تنها راه ورود بسته می‌شود.
# مقدار .env باید پیش از ری‌استارت ست شود تا سرویس با عمر طولانی بالا بیاید. نان‌فیتال.
# ── اسرار AI: فایلی که CI کنار آرشیو گذاشته (اختیاری) ──
# کاربر دیپلوی اجازهٔ sudo جز همین updater را ندارد، پس اعمال .env باید همین‌جا انجام شود.
# نام فایل با کامیت آرشیو ساخته می‌شود (نه SHA شل که اینجا نداریم)
REL_TAG=$(printf '%s' "$TARBALL" | sed -n 's/.*aop-release-\([0-9a-f]\{7,40\}\)\.tar\.gz$/\1/p')
AIENV="$BASE/incoming/ai-$REL_TAG.env"
if [[ -f "$AIENV" ]]; then
  step "── اعمال اسرار AI از فایل CI ──"
  # اسکریپت باید از همین ریلیز اجرا شود (نسخهٔ روی مسیر canonical ممکن است قدیمی باشد
  # و write-env.sh را نداشته باشد). ست‌کردن .env باید پیش از ری‌استارت انجام شود.
  WRITER="$REL/deploy/write-env.sh"
  if [[ -f "$WRITER" ]]; then
    echo "writer=$WRITER ai_file=$AIENV"
    if bash "$WRITER" --stdin < "$AIENV"; then
      echo "✅ اسرار AI در .env نوشته شد (فقط نام کلیدها بالا)"
    else
      echo "⚠️ نوشتن اسرار AI ناموفق بود — دیپلوی ادامه می‌یابد"
    fi
  else
    # Never fall back to an older writer that may source .env as shell code.
    echo "⚠️ safe environment writer missing; AI env file was not applied"
  fi
  rm -f "$AIENV"
fi

step "── نشست بی‌پایان (SESSION_COOKIE_AGE) ──"
if [[ -f "$REL/deploy/session-eternal.sh" ]]; then
  if bash "$REL/deploy/session-eternal.sh" --quiet --no-restart; then
    echo "✅ .env روی نشست طولانی ست شد و نشست‌های زنده تمدید شدند"
  else
    echo "⚠️ تنظیم نشست بی‌پایان ناموفق بود — دیپلوی ادامه می‌یابد"
    echo "   بعداً دستی: sudo bash $BASE/current/deploy/session-eternal.sh"
  fi
else
  echo "⚠️ deploy/session-eternal.sh در ریلیز نبود؛ رد شد"
fi

step "── collectstatic ──"
if ! (
  cd "$REL/backend" &&
  run_with_env "$BASE/venv/bin/python" manage.py collectstatic --noinput
); then
  rollback_code; exit 1
fi

ln -sfn "$REL" "$BASE/current"
systemctl restart aop-gunicorn

# نسخهٔ فرانت‌اند در ریلیز تازه: Nginx مستقیم از دیسک سرو می‌کند، پس فقط
# ماندن کش مرورگر است که کاربر را روی فایل قدیمی نگه می‌دارد (?v=N مدیریت می‌شود).
step "── مجوز خواندن فایل‌های استاتیک برای Nginx ──"
# Nginx (www-data) باید index.html/assets را بخواند؛ ریلیز تازه مالکش کاربر aop است.
chmod -R a+rX "$REL" 2>/dev/null || true

step "── پیکربندی Nginx (فشرده‌سازی/کش) ──"
# تنظیمات nginx داخل ریپو است ولی ریلیز فقط فایل‌ها را جایگزین می‌کند؛ بدون این
# مرحله تغییرات aop.conf (مثل gzip_comp_level و کش چانک انیمیشن) هرگز روی سرور
# اعمال نمی‌شد. تست می‌کنیم و اگر خراب بود، نسخهٔ قبلی برمی‌گردد.
NGX_SRC="$REL/deploy/nginx/aop.conf"
NGX_DST="/etc/nginx/sites-available/aop.conf"
if [[ -f "$NGX_SRC" ]]; then
  if cmp -s "$NGX_SRC" "$NGX_DST"; then
    echo "nginx_conf=unchanged"
  else
    NGX_BAK="$(mktemp)"; cat "$NGX_DST" >"$NGX_BAK" 2>/dev/null || true
    install -m 644 "$NGX_SRC" "$NGX_DST"
    if /usr/sbin/nginx -t >/tmp/aop-nginx-t 2>&1; then
      /usr/bin/systemctl reload nginx && echo "nginx_conf=applied"
    else
      echo "⚠️ پیکربندی تازهٔ nginx خطا داشت → برگشت به نسخهٔ قبل"
      sed 's/^/   /' /tmp/aop-nginx-t | tail -5
      if [[ -s "$NGX_BAK" ]]; then install -m 644 "$NGX_BAK" "$NGX_DST"; fi
      /usr/sbin/nginx -t >/dev/null 2>&1 && /usr/bin/systemctl reload nginx || true
    fi
    rm -f "$NGX_BAK"
  fi
else
  echo "nginx_conf=missing_in_release"
fi

step "── بررسی سلامت (۶۰ ثانیه) ──"
ok=0
for i in $(seq 1 30); do
  sleep 2
  if curl -fsS -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ >/dev/null 2>&1; then ok=1; break; fi
done
if [[ $ok -ne 1 ]]; then
  rollback_code
  exit 1
fi

# ── اثبات نشست زنده از همین اجرا (root + سرویس تازه) ──
# قدم «Assert live session lifetime» در workflow همین خطوط را از update.log می‌خوانَد؛
# curl کاربر دیپلوی (aopdeploy) بهتازگی خالی برمی‌گرداند و نباید دروازهٔ سبز/قرمز شود.
# Keep the raw health document in the pipe only.  The fixed parser emits just
# allowlisted scalar fields; provider URLs and onboarding identifiers stay out
# of both the terminal and update.log.
HEALTH_SCALARS=$(curl -fsS -H 'X-Forwarded-Proto: https' http://127.0.0.1:8001/api/v1/health/ 2>/dev/null \
  | python3 "$REL/deploy/ci/health_scalars.py" 2>/dev/null || true)
SD=$(printf '%s\n' "$HEALTH_SCALARS" | sed -n 's/.*health_session_days=\([0-9][0-9]*\).*/\1/p' | tail -1 || true)
[[ "$SD" =~ ^[0-9]+$ ]] || SD=0
case "$HEALTH_SCALARS" in
  *health_status=ok*|*health_status=degraded*)
    echo "session_days=$SD"
    echo "health_check=ok"
    ;;
  *)
    echo "session_days=0"
    echo "health_check=unavailable"
    ;;
esac

# ── نشست بی‌پایان: .env + تمدید نشست‌های موجود + ری‌استارت ──
# سیاست محصول فرم ورود ندارد؛ اگر عمر نشست ۱۴ روز بماند، تنها راه ورود بسته می‌شود.
# این مرحله عمداً نان‌فیتال است: شکستش نباید دیپلوی سالم را «ناموفق» اعلام کند.
# ── تأیید نسخهٔ زنده: Nginx باید همان کامیتی را سرو کند که تازه منتشر شد ──
# بدون این، «دیپلوی سبز» می‌تواند یعنی سایت قدیمی سرو می‌شود (کش/ریشهٔ اشتباه).
# فقط خودِ هش ۴۰کاراکتری: tr -dc 'a-f0-9' حرف «e»ِ کلید "version" را هم نگه می‌داشت
# و WANT همیشه «e+sha» می‌شد → هر دیپلوی ۱۰ ثانیه بی‌جهت منتظر می‌ماند و ⚠️ کاذب می‌داد.
WANT=$(grep -o '[a-f0-9]\{40\}' "$REL/assets/data/release.json" 2>/dev/null | head -1 || true)
if [[ -n "$WANT" ]]; then
  GOT=""
  for i in $(seq 1 10); do
    GOT=$(curl -fsS -H 'Cache-Control: no-cache' http://127.0.0.1/ 2>/dev/null \
      | grep -o 'name="aop-release" content="[a-f0-9]*"' | grep -o '[a-f0-9]\{40\}' || true)
    [[ "$GOT" == "$WANT" ]] && break
    sleep 1
  done
  if [[ "$GOT" == "$WANT" ]]; then
    echo "✅ نسخهٔ زنده تأیید شد: ${WANT:0:8}"
  else
    echo "⚠️ نسخهٔ سروشده با ریلیز یکی نیست (زنده=${GOT:0:8} انتظار=${WANT:0:8})"
    echo "   بررسی: nginx -T | grep root   و   ls -l /opt/aop/current"
    echo "   سلامت API سبز است، پس دیپلوی متوقف نمی‌شود؛ ولی کش Nginx/ریشهٔ سایت را ببینید."
  fi
else
  echo "⚠️ assets/data/release.json در ریلیز نبود؛ تأیید نسخهٔ زنده انجام نشد"
fi

# ── سرویس گفتار «آرمان» (اختیاری، نان‌فیتال — فقط پس از سلامت کامل سایت) ──
# اختیار اپراتور (۲۰۲۶-۱۲): نصب خودکار venv جدا + مدل‌ها + واحد systemd.
# مدل q8 فارسی حدود 78MB است؛ سرویس جدا، دو هسته و MemoryMax محدود دارد.
# فقط فضای دیسک کم می‌تواند نصب سبک را متوقف کند؛ خرابی آن سایت را قرمز نمی‌کند.
step "── سرویس گفتار آرمان (ARMAN speech) ──"
if [[ -f "$REL/backend/arman_speech/install_vps.sh" ]]; then
  FREE_MB=$(free -m 2>/dev/null | awk '/^Mem:/{print $7}')
  FREE_DISK_MB=$(df -BM --output=avail "$BASE/shared" 2>/dev/null | tail -1 | tr -dc '0-9')
  if [[ "${FREE_DISK_MB:-0}" -lt 500 ]]; then
    echo "⚠️ فضای دیسک آزاد (${FREE_DISK_MB:-?}MB) کمتر از 500MB — نصب سرویس گفتار رد شد؛ سایت سالم است"
  else
    echo "arman_preflight free_ram_mb=${FREE_MB:-?} free_disk_mb=${FREE_DISK_MB:-?}; compact q8 Whisper-Base, two CPU threads, MemoryMax=1200M"
    # وابستگی‌ها در یک پوشهٔ target جدا (با pip اصلیِ اثبات‌شده) نصب می‌شوند؛
    # سرویس با python3 سیستم + PYTHONPATH همان پوشه بالا می‌آید (unit در repo).
    ARMAN_PKGS="$BASE/shared/arman-pkgs"
    # گارد آویختگی: اگر av با پین requirements یکی نبود، هدف پاک می‌شود
    # (av>=19 با faster-whisper==1.2.1 کرش می‌دهد: open() metadata_errors)
    ARMAN_REQ="$REL/backend/arman_speech/requirements.txt"
    WANT_AV=$(awk -F'==' '/^av==/{print $2}' "$ARMAN_REQ" 2>/dev/null | head -1)
    CUR_AV=$(PYTHONPATH="$ARMAN_PKGS" python3 -c "import av;print(av.__version__)" 2>/dev/null || echo none)
    if [[ -n "$WANT_AV" && "$CUR_AV" != "$WANT_AV" && "$ARMAN_PKGS" == *arman-pkgs ]]; then
      echo "arman_av_drift cur=$CUR_AV want=$WANT_AV — پاک‌سازی هدف برای نصب پین‌شده"
      rm -rf "$ARMAN_PKGS"
      mkdir -p "$ARMAN_PKGS"
    fi
    if [[ -x "$BASE/venv/bin/pip" ]]; then
      if "$BASE/venv/bin/pip" install -q --upgrade --target "$ARMAN_PKGS" -r "$ARMAN_REQ"; then
        echo "arman_deps=ok target=$ARMAN_PKGS av=$(PYTHONPATH="$ARMAN_PKGS" python3 -c "import av;print(av.__version__)" 2>/dev/null || echo na)"
        if PYTHONPATH="$ARMAN_PKGS" python3 -c "import faster_whisper, piper, espeakng_loader, pywhispercpp" 2>/dev/null; then
          echo "arman_import=ok"
        else
          echo "⚠️ import پس از نصب شکست خورد — گزارش صادقانه در /info"
        fi
      else
        echo "⚠️ نصب وابستگی‌های گفتار ناموفق (pip rc=$?) — رد شد (سایت بی‌تأثیر)"
      fi
    else
      echo "⚠️ pip اصلی ($BASE/venv/bin/pip) پیدا نشد — نصب گفتار رد شد"
    fi
    # مدل STT + صدای piper فارسی (فقط در صورت نبود؛ شبکه VPS باز است)
    if ! bash "$REL/backend/arman_speech/install_vps.sh"; then
      echo "⚠️ مدل‌های گفتار ناقص ماندند — espeak فعال می‌ماند (گزارش صادقانه در UI)"
    fi
    if [[ -f "$REL/deploy/systemd/aop-arman-speech.service" ]]; then
      install -m 644 "$REL/deploy/systemd/aop-arman-speech.service" /etc/systemd/system/aop-arman-speech.service
      systemctl daemon-reload || true
      if systemctl enable --now aop-arman-speech >/dev/null 2>&1 && systemctl restart aop-arman-speech; then
        sleep 2
        if curl -fsS --max-time 5 http://127.0.0.1:8765/info >/dev/null 2>&1; then
          echo "✅ سرویس گفتار آرمان بالا است (8765)"
        else
          echo "⚠️ سرویس گفتار جواب نداد — سایت بدون آن کار می‌کند"
        fi
      else
        echo "⚠️ فعال‌سازی aop-arman-speech ناموفق — سایت بی‌تأثیر"
      fi
    fi
  fi
else
  echo "arman_speech=missing_in_release"
fi

# ── پاک‌سازی Qwen2.5-0.5B (به درخواست کاربر، ۲۰۲۶-۱۲) — idempotent، نان‌فیتال ──
# اگر از نسخه‌های قبلی سرویس/مدلی مانده باشد حذف می‌شود؛ در حالت عادی فقط
# پیام می‌دهد. هرگز سایت یا سرویس دیگر را دست نمی‌زند.
QWEN_UNIT=absent
QWEN_FILES=absent
if [[ -f /etc/systemd/system/aop-llm.service ]]; then
  systemctl disable --now aop-llm >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/aop-llm.service
  systemctl daemon-reload || true
  QWEN_UNIT=removed
fi
if [[ -d /opt/aop/shared/llm ]]; then
  rm -rf /opt/aop/shared/llm && QWEN_FILES=removed
fi
echo "qwen_cleanup unit=$QWEN_UNIT files=$QWEN_FILES"
echo "::notice title=qwen-cleanup::unit=$QWEN_UNIT files=$QWEN_FILES"

# نگهداری ۵ ریلیز آخر — هرگز با شکست خارج نشو: دیپلوی همین حالا سالم و فعال است.
set +e
for old in $(ls -1dt "$BASE"/releases/* 2>/dev/null | tail -n +6); do
  [[ "$old" == "$PREV" || "$old" == "$REL" ]] && continue
  if ! rm -rf "$old" 2>/dev/null; then
    echo "⚠️ حذف ریلیز قدیمی ممکن نشد (ماندنش بی‌خطر است): $old"
  fi
done
set -e

echo "✅ دیپلوی موفق: $REL  (health ok, current -> $REL)"

# ── تشخیص مسیر آرمان (فقط‌خواندنی؛ برای رفع گزارش کاربر «اتصال به آرمان برقرار نشد») ──
# خروجی: فایل arman-diag.log + خلاصهٔ scalar به annotation اکشن.
# Raw nginx/journal lines and exception messages are deliberately excluded.
set +e
set +x
DIAG=$(
  echo "=== arman_diag $(date -u +%FT%TZ) ==="
  echo "-- raw nginx/journal lines suppressed (request URLs and journals can contain credentials) --"
  echo "-- brain under prod env (scalar status only) --"
  if [[ -x /opt/aop/venv/bin/python && -r /opt/aop/shared/.env ]]; then
    if (
      cd /opt/aop/current/backend 2>/dev/null || cd /opt/aop/current 2>/dev/null || exit 1
      run_with_env /opt/aop/venv/bin/python manage.py shell -c "from apps.arman import brain; raise SystemExit(0 if brain.available() else 1)"
    ) >/dev/null 2>&1; then
      echo "brain_available=yes"
    else
      echo "brain_available=no"
    fi
    echo "-- one real brain call --"
    if (
      cd /opt/aop/current/backend 2>/dev/null || cd /opt/aop/current 2>/dev/null || exit 1
      run_with_env /opt/aop/venv/bin/python manage.py shell -c "from apps.arman import brain
out = brain.complete('فقط کلمه سلام را برگردان.', [{'role':'user','content':'سلام'}], temperature=0)
raise SystemExit(0 if isinstance(out, str) and out else 1)"
    ) >/dev/null 2>&1; then
      echo "brain_call=ok"
    else
      echo "brain_call=failed"
    fi
  else
    echo "env_or_python_unavailable"
  fi
  echo "=== end arman_diag ==="
)
touch /opt/aop/shared/arman-diag.log 2>/dev/null
chmod 600 /opt/aop/shared/arman-diag.log 2>/dev/null
printf '%s\n' "$DIAG" >> /opt/aop/shared/arman-diag.log 2>/dev/null
echo "::notice title=arman-diag::scalar diagnostics written to /opt/aop/shared/arman-diag.log; raw output suppressed"
set -e
