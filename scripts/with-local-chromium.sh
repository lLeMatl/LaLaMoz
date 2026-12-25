#!/usr/bin/env bash
# Run repository browser checks using an isolated, reproducible local Chromium.
# The Chromium package carries its own Amazon Linux NSS/NSPR runtime; Debian-like
# sandboxes need those shared libraries added explicitly via LD_LIBRARY_PATH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE_DIR="${LALAMOZ_CHROMIUM_CACHE:-${TMPDIR:-/tmp}/lalamoz-browser}"
CHROMIUM_PACKAGE="$CACHE_DIR/node_modules/@sparticuz/chromium"
PLAYWRIGHT_PACKAGE="$CACHE_DIR/node_modules/playwright-core"

if [[ ! -d "$CHROMIUM_PACKAGE" || ! -d "$PLAYWRIGHT_PACKAGE" ]]; then
  npm --prefix "$CACHE_DIR" install --no-save --no-package-lock \
    @sparticuz/chromium@158.0.1 playwright-core@1.66.0
fi

CHROME_PATH="$(node --input-type=module - "$CACHE_DIR" <<'NODE'
import { brotliDecompressSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cache = process.argv[2];
const modulePath = join(cache, 'node_modules/@sparticuz/chromium/build/index.js');
const { default: chromium } = await import(pathToFileURL(modulePath).href);
const executable = await chromium.executablePath();
const runtimeDir = join(cache, 'al2023');
const nss = join(runtimeDir, 'lib/libnss3.so');
if (!existsSync(nss)) {
  mkdirSync(runtimeDir, { recursive: true });
  const compressed = readFileSync(join(cache, 'node_modules/@sparticuz/chromium/bin/al2023.tar.br'));
  const archive = join(cache, 'al2023.tar');
  writeFileSync(archive, brotliDecompressSync(compressed));
  execFileSync('tar', ['-xf', archive, '-C', runtimeDir]);
  unlinkSync(archive);
}
console.log(executable);
NODE
)"

export CHROME_PATH
export NODE_PATH="$CACHE_DIR/node_modules${NODE_PATH:+:$NODE_PATH}"
export LD_LIBRARY_PATH="$CACHE_DIR/al2023/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

cd "$ROOT"
if (($# == 0)); then
  set -- node scripts/test_entry_layout.mjs
fi
exec "$@"
