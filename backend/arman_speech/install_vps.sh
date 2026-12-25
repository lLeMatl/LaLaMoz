#!/usr/bin/env bash
# install_vps.sh — نصب مدل‌های گفتار آرمان روی VPS (شبکه VPS باز است؛ sandbox نه).
# فقط و فقط با اجرای اپراتور (دستور Command1: بدون تغییر سرویس/شبکه بدون مجوز).
# خروجی صادقانه: چه چیزی نصب شد، چه چیزی نشد؛ شکست = خطای غیرصفر + پیام،
# ولی سایت/سرویس صوت با espeak فعال می‌ماند (gunicorn به این اسکریپت وابسته نیست).
#
# منابع:
#   STT فارسی: مدل 78MB Whisper-Base Q8 از GitHub release → mirror پین‌شدهٔ Hugging Face
#   STT fallback: small چندزبانه (npm registry → Hugging Face)
#   TTS: HuggingFace → release گیت‌هاب (zip صدای piper فارسی)
set -u

SHARED="${ARMAN_SHARED_DIR:-/opt/aop/shared}"
MODELS="$SHARED/arman-models"
STT_DIR="$MODELS/faster-whisper-small"
PERSIAN_GGML="$MODELS/ggml-base-persian-q8_0.bin"
PERSIAN_GGML_SHA256="a8bcb0746be5c9741ba8d1c87c89cccb6fa1452e7878275071f5165a7c43f4a7"
PERSIAN_GGML_BYTES=81768602
mkdir -p "$MODELS"

log() { printf '[arman-install] %s\n' "$*"; }

# ── 1) compact Persian Whisper-Base Q8 GGML, Apache-2.0 ──────────────────
persian_ggml_ok() {
  [ -f "$PERSIAN_GGML" ] || return 1
  local sz got
  sz=$(stat -c%s "$PERSIAN_GGML" 2>/dev/null || echo 0)
  [ "$sz" = "$PERSIAN_GGML_BYTES" ] || return 1
  got=$(sha256sum "$PERSIAN_GGML" | awk '{print $1}')
  [ "$got" = "$PERSIAN_GGML_SHA256" ]
}

install_persian_ggml() {
  if persian_ggml_ok; then
    log "STT Persian: verified q8 Whisper-Base already installed ($(du -sh "$PERSIAN_GGML" | cut -f1))"
    return 0
  fi
  local stage="$MODELS/.persian-ggml-download-$$"
  local github_url="https://github.com/Aryasaa/readalong-models/releases/download/speech-models-v1/ggml-base-persian-q8_0.bin"
  local hf_url="https://huggingface.co/armantee/whisper-base-persian-ggml/resolve/ea634cb5f241db4234de61cec5353c356868c88e/ggml-base-persian-q8_0.bin"
  rm -f "$stage"
  log "STT Persian: downloading 78 MB q8 Whisper-Base model (GitHub release, pinned SHA-256)…"
  if ! curl -fL --retry 2 --connect-timeout 10 --max-time 600 -o "$stage" "$github_url"; then
    log "STT Persian: GitHub release unavailable; trying pinned Hugging Face mirror…"
    rm -f "$stage"
    if ! curl -fL --retry 2 --connect-timeout 10 --max-time 600 -o "$stage" "$hf_url"; then
      log "STT Persian: both model sources failed"; rm -f "$stage"; return 1
    fi
  fi
  local sz got
  sz=$(stat -c%s "$stage" 2>/dev/null || echo 0)
  got=$(sha256sum "$stage" | awk '{print $1}')
  if [ "$sz" != "$PERSIAN_GGML_BYTES" ] || [ "$got" != "$PERSIAN_GGML_SHA256" ]; then
    log "STT Persian: downloaded artifact failed integrity check (size=$sz sha256=$got)"
    rm -f "$stage"; return 1
  fi
  mv -f "$stage" "$PERSIAN_GGML"
  cat > "$MODELS/MODEL-NOTICE.txt" <<'NOTICE'
Persian Whisper-Base Q8 GGML (C1Tech whisper_base_persian; converted by armantee)
License: Apache-2.0. Source: https://huggingface.co/armantee/whisper-base-persian-ggml
Model card and source: https://huggingface.co/C1Tech/whisper_base_persian
NOTICE
  log "STT Persian: q8 model installed and SHA-256 verified ($(du -sh "$PERSIAN_GGML" | cut -f1)); runtime loading is checked by the service"
  return 0
}

# ── 1b) multilingual Whisper small fallback ────────────────────────────────
stt_ok() {
  [ -f "$STT_DIR/model.bin" ] && [ -f "$STT_DIR/config.json" ] || return 1
  local sz; sz=$(stat -c%s "$STT_DIR/model.bin" 2>/dev/null || echo 0)
  # مدل سالم small ≥ 200MB؛ کوچک‌تر = ناقص/خراب
  [ "$sz" -ge 200000000 ]
}

stt_loads() {
  # معتبرترین آزمون: لود واقعی مدل (کوتاه، تک‌نخست)
  local pkgs="${ARMAN_PKGS_DIR:-$SHARED/arman-pkgs}"
  local model_dir="${1:-$STT_DIR}"
  PYTHONPATH="$pkgs" python3 - "$model_dir" <<'PY' 2>/dev/null
import sys
from faster_whisper import WhisperModel
WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=1)
print("load-ok")
PY
}

stt_trusted() {
  # اگر sha از npm هست → باید بخورد؛ وگرنه فقط لود واقعی معتبر است
  local sha_file="$STT_DIR/.npm-sha256"
  if [ -f "$sha_file" ]; then
    local want got
    want=$(awk '{print $1}' "$sha_file" | head -1)
    got=$(sha256sum "$STT_DIR/model.bin" | awk '{print $1}')
    if [ "$want" = "$got" ]; then log "STT: sha256 تأیید شد"; return 0; fi
    log "STT: sha256 نادرست (want=$want got=$got) — پاک می‌شود"
    rm -f "$STT_DIR/model.bin"
    return 1
  fi
  if stt_loads; then log "STT: لود واقعی مدل تأیید شد"; return 0; fi
  log "STT: مدل بدون sha و لود نشد — نامعتبر است"
  return 1
}

install_stt() {
  if stt_ok && stt_trusted; then
    log "STT: از قبل موجود و معتبر است ($(du -sh "$STT_DIR" 2>/dev/null | cut -f1)) — رد می‌شوم"
    return 0
  fi
  rm -rf "$STT_DIR"; mkdir -p "$STT_DIR"

  # ── منبع A: قطعات npm (sha256 قابل‌تأیید؛ در sandbox اثبات شد) ──
  log "STT: تلاش A — قطعات npm registry…"
  local i tgz
  for i in 0 1 2 3; do
    tgz="/tmp/whisper-p$i.tgz"
    if ! curl -fL --retry 3 --connect-timeout 10 --max-time 900 -o "$tgz" \
        "https://registry.npmjs.org/@skillninja/shortmovie-telop-model-p$i/-/shortmovie-telop-model-p$i-1.0.0.tgz"; then
      log "STT: دانلود قطعه p$i ناموفق"; rm -f "$tgz"; break
    fi
    tar -xzf "$tgz" -C /tmp 2>/dev/null || { log "STT: باز کردن p$i ناموفق"; rm -f "$tgz"; break; }
    if [ -d /tmp/package ]; then
      if [ "$i" = 0 ]; then
        cp -f /tmp/package/model.sha256 "$STT_DIR/.npm-sha256" 2>/dev/null || true
        cp -f /tmp/package/*.json "$STT_DIR/" 2>/dev/null || true
      fi
      if [ -f /tmp/package/model.bin.part$i ]; then
        cat /tmp/package/model.bin.part$i >> "$STT_DIR/model.bin"
      fi
      rm -rf /tmp/package
    fi
    rm -f "$tgz"
  done
  if stt_ok && stt_trusted; then
    log "STT: نصب از npm + اعتبارسنجی شد ($(du -sh "$STT_DIR" | cut -f1))"
    return 0
  fi
  log "STT: منبع A ناموفق — تلاش B — HuggingFace (با کنترل content-length)…"
  rm -rf "$STT_DIR"; mkdir -p "$STT_DIR"

  # ── منبع B: HuggingFace ──
  local base="https://huggingface.co/Systran/faster-whisper-small/resolve/main"
  local f
  for f in config.json vocabulary.json tokenizer.json preprocessor_config.json; do
    curl -fL --retry 3 --connect-timeout 10 --max-time 300 -o "$STT_DIR/$f" "$base/$f" || { log "STT: $f نیامد"; return 1; }
  done
  local cl sz
  cl=$(curl -fsSI "$base/model.bin" | tr -d '\r' | awk 'tolower($1)=="content-length:"{print $2}' | tail -1)
  curl -fL -C - --retry 3 --connect-timeout 10 --max-time 1800 -o "$STT_DIR/model.bin" "$base/model.bin" || { log "STT: model.bin ناقص ماند"; return 1; }
  sz=$(stat -c%s "$STT_DIR/model.bin" 2>/dev/null || echo 0)
  if [ -n "$cl" ] && [ "$sz" != "$cl" ]; then
    log "STT: اندازه نادرست (got=$sz want=$cl) — رد می‌شود"
    return 1
  fi
  if stt_ok && stt_loads; then log "STT: نصب از HF + لود تأیید شد ($(du -sh "$STT_DIR" | cut -f1))"; return 0; fi
  log "STT: هیچ منبعی جواب نداد — متنی/espeak ادامه می‌دهد"
  return 1
}

# ── 2) صدای piper فارسی (P2) ────────────────────────────────────────────
install_tts() {
  if ls "$MODELS"/fa_*.onnx >/dev/null 2>&1; then
    log "TTS: صدای fa از قبل موجود است — رد می‌شوم"
    return 0
  fi
  command -v curl >/dev/null 2>&1 || { log "TTS: curl نیست — espeak فعال می‌ماند"; return 1; }
  local out="$MODELS/fa_IR-gyro-medium.onnx"
  local ok=0

  # ── منبع A: HuggingFace ──
  log "TTS: تلاش A — HF rhasspy/piper-voices…"
  if curl -fL --retry 2 --connect-timeout 10 --max-time 600 -o "$out" \
      "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx" \
     && [ -s "$out" ]; then
    ok=1
    curl -fL --retry 2 --connect-timeout 10 --max-time 120 -o "$out.json" \
      "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx.json" || true
  fi

  # ── منبع B: release گیت‌هاب (zip mana) ──
  if [ "$ok" != 1 ]; then
    log "TTS: منبع A ناموفق — تلاش B — release گیت‌هاب (mana)…"
    local zip="/tmp/fa-piper.zip"
    if curl -fL --retry 2 --connect-timeout 10 --max-time 600 -o "$zip" \
        "https://github.com/darkpsychichere-ui/mana-persian-piper-sherpa-onnx/releases/download/v1.0.0/vits-piper-fa_IR-mana-medium.zip"; then
      if python3 - "$zip" "$MODELS" <<'PY' 2>/dev/null
import sys, zipfile, os
z = zipfile.ZipFile(sys.argv[1]); dst = sys.argv[2]
onnx = [n for n in z.namelist() if n.endswith('.onnx')]
cfg = [n for n in z.namelist() if n.endswith('.onnx.json')]
if not onnx: sys.exit(1)
with open(os.path.join(dst, 'fa_IR-mana-medium.onnx'), 'wb') as f: f.write(z.read(onnx[0]))
if cfg:
    with open(os.path.join(dst, 'fa_IR-mana-medium.onnx.json'), 'wb') as f: f.write(z.read(cfg[0]))
PY
      then ok=1; fi
    fi
    rm -f "$zip"
  fi

  if [ "$ok" = 1 ] && ls "$MODELS"/fa_*.onnx >/dev/null 2>&1; then
    log "TTS: صدای piper فارسی نصب شد ($(du -sh "$MODELS"/fa_*.onnx | cut -f1))"
    return 0
  fi
  log "TTS: هیچ منبعی جواب نداد — espeak-ng فارسی فعال می‌ماند (گزارش صادقانه در UI)"
  return 1
}

log "هدف: $MODELS"
rc=0
# Persian q8 GGML is preferred; existing faster-whisper-small remains a fallback.
install_persian_ggml || { log "STT Persian unavailable — using multilingual small fallback"; rc=1; }
install_stt || rc=1
install_tts || rc=1
if [ "$rc" -eq 0 ]; then
  log "همه چیز نصب شد. سرویس را ری‌استارت کن (با مجوز): systemctl restart aop-arman-speech"
else
  log "بعضی بخش‌ها نصب نشدند — سرویس با همان چیزی که هست ادامه می‌دهد (گزارش صادقانه در /info)."
fi
exit "$rc"
