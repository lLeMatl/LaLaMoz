/* «تغییرات اعمال نشد» — علت واقعی روی سرور این بود که nginx کل /assets/ را با
   expires 7d سرو می‌کرد. فایل‌هایی که ?v= ندارند (و سرویس‌ورکر بازی هم با
   fetch ساده می‌گیردشان) تا ۷ روز در کش مرورگر می‌ماندند، پس بعد از دیپلوی
   هم نسخهٔ قدیمی اجرا می‌شد.

   اصلاح اول «no-cache برای همه‌چیز» بود؛ همان اصلاح مشکل را برعکس کرد: از آن‌جا که
   تقریباً هر CSS/JS با ?v=N لود می‌شود، این متغیر عملاً همیشه no-cache می‌شد و هر
   بازدید ۲۰+ فایل را دوباره اعتبارسنجی می‌کرد (کندی محسوس روی موبایل).

   قرارداد فعلی — هم تازه، هم سریع:
     الف) URL نسخه‌دار (?v=N، یا نام هش‌دار) → کش طولانی + immutable.
     ب) بقیهٔ /assets/                       → no-cache (revalidate، ارزان و امن).
     پ) تصویر/رسانه (mp4/webm, /assets/images/) → کش کوتاهِ بدون revalidate،
        چون محتوایشان با تغییر «نام یا نسخهٔ» فایل عوض می‌شود و HTML همیشه no-cache است.
   این تست متنی است و در CI بدون nginx اجرا می‌شود. */

import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const conf = await readFile(new URL('../deploy/nginx/aop.conf', import.meta.url), 'utf8');

const assets = conf.match(/location\s+\/assets\/\s*\{([^}]*)\}/);
assert.ok(assets, 'location /assets/ not found in deploy/nginx/aop.conf');
const body = assets[1];

/* 1) هیچ expires ثابتی روی کل پوشه نماند (۷روزه = باگ) */
assert.doesNotMatch(body, /expires\s+\d+[dhm]/, 'a fixed expires on /assets/ caches un-busted files for days');
assert.match(body, /expires\s+off;/, '/assets/ must not let nginx add its own Expires/CC');

/* 2) تکلیف فایل‌های نسخه‌دار روشن و طولانی باشد ... */
assert.match(conf, /set\s+\$aop_asset_cache\s+"public, max-age=31536000, immutable"/,
  'versioned assets must be cached immutable');
assert.match(conf, /if\s*\(\s*\$args\s*~\*\s*"\(\^\|&\)\(v\|ver\|rev\|hash\)=\[\^&\]\+"\s*\)\s*\{\s*set\s+\$aop_asset_cache\s+"public, max-age=31536000, immutable"/,
  'a ?v=N query must select the immutable branch');
assert.match(conf, /if\s*\(\s*\$uri\s*~\*\s*"\\\.\[0-9a-f\]\{8,\}/,
  'the hashed-filename branch must be kept');

/* 3) ... و پیش‌فرضِ همان متغیر همچنان no-cache بمانَد (fallback امن) */
const cacheDefault = conf.match(/set\s+\$aop_asset_cache\s+"([^"]+)"/);
assert.ok(cacheDefault, '$aop_asset_cache is never initialised');
assert.match(cacheDefault[1], /no-cache/, 'the default branch must revalidate un-versioned assets');

/* 4) هدر واقعاً به پاسخ‌ها بسته شود */
assert.match(body, /add_header\s+Cache-Control\s+\$aop_asset_cache\s+always;/,
  '/assets/ must send Cache-Control from the computed variable');

/* 5) تصویر و رسانه: کش کوتاه، بدون تأخیر اعتبارسنجی در هر بازدید */
assert.match(conf, /location\s+\/assets\/images\/\s*\{[^}]*add_header\s+Cache-Control\s+\$aop_media_cache\s+always;/,
  'still images should be served with the media cache policy');
assert.match(conf, /location\s+~\*\s*\\\.\(mp4\|webm\|opus\|mp3\)\$\s*\{[^}]*add_header\s+Cache-Control\s+\$aop_media_cache\s+always;/,
  'video and audio files should be served with the media cache policy');
assert.match(conf, /set\s+\$aop_media_cache\s+"public, max-age=2592000"/,
  'the media cache must be a plain max-age (no revalidate on every visit)');
assert.doesNotMatch(conf, /location\s+~\*\s*\\\.\(mp4\|webm\|opus\|mp3\)\$\s*\{[^}]*expires\s+7d/,
  'the old 7-day expires on media must not come back');

/* 6) HTML و ریشه همچنان no-cache باشند (پوستهٔ اپ باید فوراً تازه شود) */
assert.match(conf, /location\s+~\*\s*\\\.html\$?\s*\{\s*expires\s+-1;/, 'html must stay no-cache');
assert.match(conf, /location\s+=\s+\/\s*\{\s*expires\s+-1;/, 'the root document must stay no-cache');

/* 7) فایل‌های هم‌نام در /assets/data/ نباید طولانی کش شوند */
assert.match(conf, /location\s+\/assets\/data\/\s*\{[^}]*max-age=3600/,
  '/assets/data/ must use a short cache');

/* 7b) چک نسخه باید همیشه تازه باشد؛ کش یک‌ساعتهٔ /assets/data/ انتشار تازه را
   یک ساعت دیرتر نشان می‌داد (تازه‌سازی «دقیق» بی‌فایده می‌شد). */
const release = conf.match(/location\s+=\s+\/assets\/data\/release\.json\s*\{([^}]*)\}/);
assert.ok(release, 'the release probe must have its own location block');
assert.match(release[1], /no-store/, 'the release probe must never be served from cache');
assert.match(release[1], /expires\s+off;/, 'nginx must not add its own Expires to the probe');
assert.equal([...conf.matchAll(/location\s+=\s+\/assets\/data\/release\.json/g)].length, 1,
  'the probe location must be declared exactly once');

/* 8) Django admin is restricted at the edge to the explicitly authorized IPv4. */
const admin = conf.match(/location\s+\/admin\/\s*\{([^}]*)\}/);
assert.ok(admin, 'location /admin/ not found in deploy/nginx/aop.conf');
assert.match(admin[1], /allow\s+113\.203\.86\.167\/32;/,
  'admin must allow only the user-authorized IPv4 address');
assert.match(admin[1], /deny\s+all;/, 'all other admin requests must be denied');

/* 9) update.sh باید این فایل را روی سرور اعمال کند، وگرنه تغییر بی‌اثر است */
const update = await readFile(new URL('../deploy/update.sh', import.meta.url), 'utf8');
assert.match(update, /NGX_SRC="\$REL\/deploy\/nginx\/aop\.conf"/, 'update.sh does not ship aop.conf');
assert.match(update, /nginx -t/, 'update.sh does not validate the config before reloading');
assert.match(update, /systemctl reload nginx/, 'update.sh does not reload nginx');

/* 9) برای اطمینان: هیچ location تکراری برای mp4 نمانَد (nginx فقط اولی را می‌گیرد) */
const mp4Locations = [...conf.matchAll(/location\s+~\*\s*\\\.\(mp4\|webm\|opus\|mp3\)\$/g)].length;
assert.equal(mp4Locations, 1, `expected exactly one video/mp4 location, found ${mp4Locations}`);

/* 10) streaming STT WebSocket باید پورت جدا از webhook receiver (8766) داشته باشد */
const webhookLoc = conf.match(/location\s+=\s+\/\.well-known\/aop-deploy\s*\{([^}]*)\}/);
const wsLoc = conf.match(/location\s+=\s+\/api\/v1\/ai\/transcribe\/ws\s*\{([^}]*)\}/);
assert.ok(webhookLoc && wsLoc, 'both webhook and transcribe/ws locations must exist');
const webhookPort = webhookLoc[1].match(/127\.0\.0\.1:(\d+)/)?.[1];
const wsPort = wsLoc[1].match(/127\.0\.0\.1:(\d+)/)?.[1];
assert.ok(webhookPort && wsPort, 'both webhook and transcribe/ws must target loopback ports');
assert.notEqual(wsPort, webhookPort, `transcribe/ws port (${wsPort}) collides with deploy webhook (${webhookPort})`);
const speechUnit = await readFile(new URL('../deploy/systemd/aop-arman-speech.service', import.meta.url), 'utf8');
assert.equal(speechUnit.match(/ARMAN_STT_WS_PORT=(\d+)/)?.[1], wsPort,
  'aop-arman-speech.service ARMAN_STT_WS_PORT must match nginx proxy_pass port');

console.log('PASS — nginx: versioned assets immutable, un-versioned revalidate, images/media cached without revalidation, html always fresh');
