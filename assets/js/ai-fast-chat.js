/* AOP — حالت گفت‌وگوی سریع هستهٔ هوش مصنوعی (ai-fast-chat)
 *
 * چرا این فایل هست: هستهٔ AI در app.js همیشه با ابزارها (tools) و snapshot
 * کامل کار می‌کند؛ حتی برای «سلام» یا «فقط می‌خوام حرف بزنم» هم کل زنجیرهٔ
 * ابزار + حلقهٔ تا ۵ دور اجرا می‌شود و پاسخ دیر می‌رسد. این پچ، بدون هیچ
 * تغییری در app.js (قرارداد ریپو)، درخواست chat/completions را پیش از ارسال
 * طبقه‌بندی می‌کند:
 *   - سلام/ممنون/خداحافظیِ خالص → پاسخ آنیِ محلی (بدون هیچ درخواست شبکه‌ای).
 *   - گفت‌وگوی آزاد (نظر، سؤال عمومی، حرف زدن) → مسیر سریع: بدون tools،
 *     پرامپت کوتاه، سقف توکن کمتر؛ مدل فقط حرف می‌زند.
 *   - درخواست کاری (ماموریت/هدف/ثبت/تحلیل/…) → مسیر ابزار مثل قبل، فقط با
 *     snapshot سبک‌تر و تاریخچهٔ کوتاه‌تر تا ورودی کمتر و پاسخ سریع‌تر شود.
 * حالت دستی هم هست (خودکار/گفت‌وگو/ابزار) با دکمه‌ای بالای کادر پیام.
 *
 * زبان: قاعدهٔ مشترک `assets/js/reply-lang.js` (هم‌راستا با
 * `backend/apps/core/fa_policy.py`). پاسخ پیش‌فرض فارسی است؛ فقط وقتی خودِ کاربر
 * صریحاً «به زبان دیگر جواب بده» را خواسته باشد، زبان پاسخ و صدای خوانده‌شده
 * عوض می‌شود. زبانِ پیام یا واژهٔ انگلیسی درخواست تغییر زبان نیست.
 * تست: scripts/test_ai_fast_chat.mjs
 */
(function (root) {
  'use strict';
  if (root.AOPFastChat) return;

  var MODE_KEY = 'aop.ai.mode.v1';
  var MODES = ['auto', 'chat', 'tool'];

  /* ── حالت (auto = تشخیص خودکار، chat = همیشه گفت‌وگو، tool = همیشه ابزار) ── */
  function getMode() {
    try {
      var m = root.localStorage.getItem(MODE_KEY);
      return MODES.indexOf(m) >= 0 ? m : 'auto';
    } catch (_) { return 'auto'; }
  }
  function setMode(m) {
    if (MODES.indexOf(m) < 0) return getMode();
    try { root.localStorage.setItem(MODE_KEY, m); } catch (_) {}
    try { root.dispatchEvent(new CustomEvent('aop:ai-mode', { detail: { mode: m } })); } catch (_) {}
    return m;
  }

  /* ── نرمال‌سازی متن فارسی/انگلیسی برای تطبیق ── */
  function normalize(text) {
    var s = String(text == null ? '' : text).trim().toLowerCase();
    s = s.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ').replace(/‍/g, ' ');
    s = s.replace(/[ً-ٰٟ]/g, ''); /* اعراب و همزهٔ روی حروف (نقشهٔ → نقشه) */
    s = s.replace(/\s+/g, ' ');
    return s;
  }
  function stripPunct(s) {
    return s.replace(/[.!؟?،,؛:«»"“”'’()[\]{}…\-–—]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function hasAny(s, phrases) {
    for (var i = 0; i < phrases.length; i++) if (s.indexOf(phrases[i]) >= 0) return true;
    return false;
  }

  /* ── زبان پاسخ (قانون مشترک) ── */
  function langApi() { return root.AopReplyLang || root.AopLang || null; }
  function replyLang(text) {
    var api = langApi();
    if (api && typeof api.forReply === 'function') {
      try { return api.normalize(api.forReply(text)); } catch (_) { return 'fa'; }
    }
    return 'fa';
  }

  /* ── سیگنال‌های «کار با سیستم» (اولویت با این‌هاست؛ سوگیری به سمت ابزار) ── */
  /* ── فقط دستورهای روشن یا سؤال دربارهٔ دادهٔ شخصی از ابزار استفاده می‌کنند.
   * کلمات مبهمی مثل «هدف»، «پروژه»، «گزارش»، «برنامه» یا «کمک» به‌تنهایی
   * دیگر پیام عادی را به مسیر ابزار منحرف نمی‌کنند. */
  var TOOL_PHRASES = [
    'بساز', 'بسازید', 'ثبت کن', 'ثبتش کن', 'اضافه کن', 'اضافه‌اش کن',
    'حذف کن', 'پاک کن', 'کامل کن', 'انجام بده', 'ایجاد کن',
    'تنظیم کن', 'تغییر بده', 'به روز کن', 'به‌روز کن', 'ذخیره کن',
    'یادداشت کن', 'یادآوری کن', 'استراحت بده', 'بررسی کن', 'تحلیل کن',
    'برام ثبت', 'برایم ثبت', 'برام بساز', 'برایم بساز',
    'create ', ' add ', 'delete ', 'remove ', 'complete ', 'save ', 'log ',
    'track ', 'schedule ', 'remind '
  ];

  /* سؤال‌هایی که به وضعیت واقعی ذخیره‌شده در LaLaMoz نیاز دارند. */
  var TOOL_DATA_PHRASES = [
    'وضعیتم', 'وضعیت من', 'پیشرفتم', 'پیشرفت من',
    'ماموریت هام', 'ماموریت های من', 'ماموریت های امروز من',
    'هدف هام', 'اهدافم', 'هدف های من', 'سطحم', 'رتبه ام',
    'برنامه ام چیه', 'برنامه ام رو نشون بده', 'برنامه امروز من',
    'امروز چی کار کنم', 'امروز چه کار کنم', 'چند تا ماموریت دارم',
    'گزارشم', 'گزارش من', 'سکه هام', 'مهارت هام', 'دستاوردهای من',
    'my status', 'my progress', 'my quests', 'my goals',
    'my schedule', 'how many quests'
  ];

  /* سؤال‌های زمانی/تاریخی و درخواست‌های جست‌وجو: پاسخ درست فقط از ابزار می‌آید
   * (مدل تاریخ را نمی‌داند و نباید حدس بزند). */
  var TOOL_LOOKUP_PHRASES = [
    'چندمه', 'تاریخ امروز', 'تاریخ امروزه', 'امروز تاریخ', 'ساعت چنده', 'ساعت چند',
    'الان ساعت', 'ساعت الان', 'امروز چه روزیه', 'امروز چه روزی است', 'چه روزیه',
    'چه روزی است', 'روز هفته', 'امروز کیه',
    'جستجو', 'جست و جو', 'جست‌وجو', 'search ', 'سرچ ',
    'اینترنت', 'توی وب', 'در وب', 'آنلاین', 'جست و جوی وب', 'جستجوی وب',
    'what is the date', "what's the date", 'what is today', "what's today",
    'what day is it', 'what time is it', 'current date', 'current time', 'today date'
  ];

  /* ثبت رویدادهای واقعی کاربر در وضعیت شخصی. */
  var TOOL_EVENT_PHRASES = [
    'خوردم', 'نوشیدم', 'خوابیدم', 'تمرین کردم', 'ورزش کردم',
    'آب خوردم', 'غذا خوردم', 'وزنم شد', 'وزن کردم'
  ];

  var CHAT_PHRASES = [
    'سلام', 'درود', 'های', 'hello', 'hi', 'hey', 'ممنون', 'مرسی', 'thanks', 'thank',
    'خداحافظ', 'بای', 'bye', 'goodbye', 'چطوری', 'خوبی', 'چه خبر', 'چخبر',
    'how are you', 'whats up', "what's up", 'what is', 'what are', 'who is',
    'why is', 'why do', 'how do', 'how does', 'how can', 'explain', 'meaning',
    'opinion', 'recommend', 'tell me', 'can you', 'could you', 'do you think',
    'what do you think', 'دلم گرفته', 'ناراحت', 'خوشحال',
    'حوصله', 'بیکار', 'حرف بزن', 'باهام حرف', 'قصه', 'جوک', 'شوخی', 'به نظرت',
    'نظر تو', 'نظر شما', 'توصیه', 'ترجمه', 'یعنی چی', 'یعنی چه', 'چیست', 'چیه',
    'معنی', 'توضیح بده', 'آموزش', 'یاد بده', 'سؤال', 'سوال', 'پرسش', 'فقط حرف',
    'گفتگو', 'گفت و گو', 'گفت‌وگو', 'دوست', 'عشق', 'ازدواج', 'فلسفه', 'تاریخ',
    'جغرافیا', 'علوم', 'ریاضی', 'فیزیک', 'شیمی', 'زیست', 'ادبیات', 'شعر', 'کتاب',
    'فیلم', 'سریال', 'موسیقی', 'آهنگ', 'فوتبال', 'بازی', 'فیلم', 'داستان',
    'حرف', 'گپ', 'صحبت', 'بگو', 'بگو ببینم', 'چطوری؟', 'خوبی؟', 'صبح بخیر',
    'شب بخیر', 'عصر بخیر', 'روز بخیر', 'آفرین', 'آفرین!', 'تبریک', 'متاسف',
    'متأسف', 'نگران', 'استرس', 'اضطراب', 'خسته', 'خوش', 'غمگین', 'عصبانی',
    'می خوام حرف', 'میخوام حرف', 'دلم می خواد حرف', 'دلم میخواد حرف'
  ];

  var GREETINGS = ['سلام', 'درود', 'های', 'hello', 'hi', 'hey', 'صبح بخیر', 'شب بخیر', 'عصر بخیر', 'روز بخیر'];
  var SINGLE_GREETINGS = ['سلام', 'درود', 'های', 'hello', 'hi', 'hey'];
  var GREET_EXTRA = ['خوبی', 'چطوری', 'خوبی؟', 'چطوری؟', 'چه خبر', 'چخبر', 'خوبی؟', 'سلام'];
  var THANKS = ['ممنون', 'مرسی', 'ممنونم', 'thanks', 'thank you', 'thankyou', 'thank'];
  var BYES = ['خداحافظ', 'بای', 'خداحافظی', 'bye', 'goodbye', 'فعلا', 'فعلاً', 'خدانگهدار'];
  var HOWRU = ['چطوری', 'خوبی', 'چه خبر', 'چخبر', 'how are you', 'whats up', "what's up", 'how r u'];

  function userName() {
    try {
      var raw = root.localStorage.getItem('aop.state.v1');
      if (!raw) return '';
      var data = JSON.parse(raw);
      var n = data && data.profile && data.profile.name;
      return typeof n === 'string' ? n.trim().slice(0, 40) : '';
    } catch (_) { return ''; }
  }

  var counters = { greeting: 0, thanks: 0, bye: 0, howru: 0 };
  function pick(kind, list) {
    counters[kind] = (counters[kind] + 1) % list.length;
    return list[counters[kind]];
  }

  function instantReply(text) {
    var s = normalize(text);
    var bare = stripPunct(s);
    var name = userName();
    var hi = name ? name + '، ' : '';
    if (THANKS.indexOf(bare) >= 0) {
      return pick('thanks', ['خوشحالم که کمک کردم!', 'قابلی نداشت! هر وقت خواستی، من اینجام.']);
    }
    if (BYES.indexOf(bare) >= 0) {
      return pick('bye', ['خداحافظ! مراقب خودت باش.', 'فعلاً خداحافظ! منتظرتم.']);
    }
    if (HOWRU.indexOf(bare) >= 0) {
      return pick('howru', ['خوبم، مرسی! تو چطوری؟ امروز چه خبره؟', 'عالی‌ام! تو بگو چطوری؟']);
    }
    if (GREETINGS.indexOf(bare) >= 0) {
      return pick('greeting', [
        'سلام ' + hi + 'خوش اومدی! امروز چطور می‌گذره؟',
        'درود ' + hi + 'بگو چه کمکی از دستم برمیاد؟',
        'سلام ' + hi + 'من اینجام؛ گپ بزنیم یا کاری کنیم؟'
      ]);
    }
    var words = bare.split(' ').filter(Boolean);
    if (words.length >= 1 && words.length <= 4 && SINGLE_GREETINGS.indexOf(words[0]) >= 0) {
      var restOk = words.slice(1).every(function (w) { return GREET_EXTRA.indexOf(w) >= 0; });
      if (restOk) {
        return pick('greeting', [
          'سلام ' + hi + 'خوش اومدی! امروز چطور می‌گذره؟',
          'درود ' + hi + 'بگو چه کمکی از دستم برمیاد؟',
          'سلام ' + hi + 'من اینجام؛ گپ بزنیم یا کاری کنیم؟'
        ]);
      }
    }
    return null;
  }

  /* دستورهای تغییر حالت — آنی پاسخ داده می‌شوند و حالت را عوض می‌کنند */
  function modeCommand(text) {
    var s = normalize(text);
    if (hasAny(s, ['حالت چت', 'حالت گفت', 'فقط حرف', 'بدون ابزار', 'حالت حرف'])) return { mode: 'chat' };
    if (hasAny(s, ['حالت ابزار', 'حالت کاری', 'حالت کار'])) return { mode: 'tool' };
    if (hasAny(s, ['حالت خودکار', 'حالت اتو', 'حالت عادی'])) return { mode: 'auto' };
    return null;
  }
  var MODE_ACK = {
    chat: 'حالت گفت‌وگو فعال شد؛ از این به بعد فقط حرف می‌زنیم، بدون ابزار.',
    tool: 'حالت ابزار فعال شد؛ کارها را با ابزار انجام می‌دهم.',
    auto: 'حالت خودکار فعال شد؛ اگر کاری لازم باشد ابزار می‌زنم، وگرنه فقط حرف می‌زنیم.'
  };

  /* طبقه‌بندی پیام کاربر: instant (محلی) | chat (سریع، بدون ابزار) | tool (ابزار) */
  function classify(text) {
    var raw = String(text == null ? '' : text);
    var s = normalize(raw);
    if (!s) return { kind: 'tool' };
    var mc = modeCommand(raw);
    if (mc) return { kind: 'instant', reply: MODE_ACK[mc.mode], mode: mc.mode };
    var mode = getMode();
    if (mode === 'chat') {
      var local = instantReply(raw);
      if (local) return { kind: 'instant', reply: local };
      return { kind: 'chat' };
    }
    if (mode === 'tool') return { kind: 'tool' };
    /* auto: ابزار فقط با دستور روشن، سؤال صریح دربارهٔ دادهٔ شخصی یا ثبت رویداد. */
    if (hasAny(s, TOOL_PHRASES) || hasAny(s, TOOL_DATA_PHRASES) || hasAny(s, TOOL_EVENT_PHRASES) ||
        hasAny(s, TOOL_LOOKUP_PHRASES)) {
      return { kind: 'tool' };
    }
    /* عبارت‌های فعال‌ساز مهارت‌ها (مرور هفتگی، هدف‌هام، نقشهٔ ذهنی و…) باید به
     * مسیر ابزار بروند تا خودِ مهارت فعال شود؛ وگرنه هیچ‌وقت استفاده نمی‌شوند. */
    if (root.AOPSkills && typeof root.AOPSkills.discover === 'function') {
      var found = root.AOPSkills.discover(raw);
      if (found && found[0] && found[0].matched) return { kind: 'tool' };
    }
    var local2 = instantReply(raw);
    if (local2) return { kind: 'instant', reply: local2 };
    /* پیش‌فرض چت است: پیام کوتاه یا جملهٔ معمولی نباید به ابزار نامربوط برود. */
    return { kind: 'chat' };
  }

  /* ── پرامپت کوتاه گفت‌وگو (جایگزین پرامپت بلند + snapshot در مسیر چت) ── */
  function todayLine() {
    try {
      var d = new Date();
      var pad = function (n) { return String(n).padStart(2, '0'); };
      return ' امروز ' + d.toLocaleDateString('fa-IR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) +
        ' (' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ')، ساعت ' +
        pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' به وقت ' + ((Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || 'محلی') + ' است.';
    } catch (_) { return ''; }
  }
  function chatSystemPrompt() {
    var name = userName();
    return 'تو دستیار هوشمند سایت «لالاموز» هستی؛ گرم، صمیمی و فارسی‌زبان. همیشه پاسخ را به فارسی معیار، درست و روان بنویس؛ املاء، دستور زبان، نشانه‌گذاری و نیم‌فاصله‌ها را بازبینی کن. همیشه فارسی پاسخ بده، حتی اگر پیام کاربر به زبان دیگری باشد؛ فقط وقتی صریحاً درخواست پاسخ به زبان دیگری کرد، پاسخ را به همان زبان تغییر بده. صرفِ انگلیسی‌بودن پیام درخواست تغییر زبان نیست. الان فقط گفت‌وگو می‌کنی: هیچ ابزاری لازم نیست و هیچ تغییری در سیستم انجام نمی‌دهی.' +
      (name ? ' نام کاربر: ' + name + '.' : '') + todayLine() +
      ' کوتاه و طبیعی جواب بده (معمولاً ۱ تا ۴ جمله)، مثل یک دوست خوب که گوش می‌دهد و همراهی می‌کند. اگر کاربر دربارهٔ داده‌های سیستمش (ماموریت، هدف، سلامت و…) پرسید، بگو برای آن بخش باید از حالت ابزار استفاده کند و سؤال را همان‌جا بپرسد؛ خودت عدد یا داده‌ای نساز. پاسخ و توضیحات را همیشه فارسی معیار بنویس و از نیم‌فاصلهٔ درست استفاده کن.';
  }

  /* سبک‌سازی snapshot داخل پرامپت سیستم (مسیر ابزار): حذف فیلدهای سنگین/تکراری */
  function shrinkSnapshot(content) {
    if (typeof content !== 'string') return content;
    var marker = 'SNAPSHOT';
    var idx = content.indexOf(marker);
    if (idx < 0) return content;
    var brace = content.indexOf('{', idx);
    if (brace < 0) return content;
    var head = content.slice(0, brace);
    var tail = content.slice(brace);
    try {
      var snap = JSON.parse(tail);
      if (!snap || typeof snap !== 'object') return content;
      delete snap.shop;
      delete snap.ranks;
      delete snap.achievementsLocked;
      if (Array.isArray(snap.mindNodes)) snap.mindNodes = { count: snap.mindNodes.length };
      if (Array.isArray(snap.openQuests)) snap.openQuests = snap.openQuests.slice(0, 5);
      if (snap.memory && Array.isArray(snap.memory.notes)) snap.memory.notes = snap.memory.notes.slice(0, 4);
      return head + JSON.stringify(snap);
    } catch (_) { return content; }
  }

  var TOOL_CLARIFY = '\n\nتوجه: اگر کاربر فقط می‌خواهد گفت‌وگو کند و هیچ تغییری در سیستم لازم نیست، بدون فراخوانی ابزار پاسخ بده.';

  /* کوتاه‌سازی ایمن: هرگز JSON ساختاری را از وسط نمی‌بریم (پاسخ سرویس‌های دیگر
   * باید سالم بماند). فقط پیام‌های متنیِ ساده بریده می‌شوند. */
  function truncateMessages(messages, keep, maxLen) {
    if (!Array.isArray(messages)) return messages;
    var out = messages.slice(-keep);
    return out.map(function (m) {
      if (m && typeof m.content === 'string' && m.content.length > maxLen) {
        if (/^\s*[{[]/.test(m.content.trim())) return m; /* JSON: دست نزن */
        return Object.assign({}, m, { content: m.content.slice(0, maxLen) + '…' });
      }
      return m;
    });
  }

  /* زبان درخواست‌شده، در صورت تفاوت، به پرامپت سیستمی اضافه می‌شود.
   * فارسی (پیش‌فرض) چیزی اضافه نمی‌کند: سرور خودش قانون فارسی را تحمیل می‌کند
   * (`backend/apps/aiproxy/views.py`) و پرامپت هسته هم فارسی است. فقط درخواست
   * صریحِ زبان دیگر یک خط دستور اضافه می‌گیرد تا مدل آن را رعایت کند. */
  function enforceReplyLanguage(payload, userText, decision) {
    var lang = replyLang(userText);
    if (decision) decision.lang = lang;
    if (lang === 'fa') return payload;
    /* ساختارِ ماشینی (JSON، ابزارها، snapshot) زبانِ طبیعی ندارد؛ تغییر نمی‌شود. */
    if (Array.isArray(payload.tools) && payload.tools.length) return payload;
    if (payload.tool_choice != null) return payload;
    /* بدنه فقط وقتی بازنویسی می‌شود که واقعاً لازم است؛ وگرنه همان شیء سالم
       (از جمله messages) دست‌نخورده به fetch سپرده می‌شود. */
    var source = Array.isArray(payload.messages) ? payload.messages : [];
    var messages = source.slice();
    var index = -1;
    for (var i = messages.length - 1; i >= 0; i--) {
      if (messages[i] && messages[i].role === 'system') { index = i; break; }
    }
    var line = 'کاربر صریحاً پاسخ به زبان «' + lang + '» را خواسته است؛ متنِ طبیعی پاسخ را به همان زبان بنویس و ساختار JSON/ابزار را دست نزن.';
    if (index >= 0) {
      var msg = messages[index];
      var content = typeof msg.content === 'string' ? msg.content : '';
      if (content.indexOf(line) >= 0) return payload;
      messages[index] = Object.assign({}, msg, { content: (content + '\n\n' + line).trim() });
    } else {
      messages.unshift({ role: 'system', content: line });
    }
    payload.messages = messages;
    return payload;
  }

  /* تبدیل بدنهٔ درخواست: chat = بدون ابزار + پرامپت کوتاه؛ tool = snapshot سبک */
  function transformPayload(payload, kind) {
    if (!payload || typeof payload !== 'object') return payload;
    var out = Object.assign({}, payload);
    var messages = Array.isArray(out.messages) ? out.messages : [];
    if (kind === 'chat') {
      var history = messages.filter(function (m) { return m && m.role !== 'system'; });
      out.messages = [{ role: 'system', content: chatSystemPrompt() }]
        .concat(truncateMessages(history, 6, 1500));
      delete out.tools;
      delete out.tool_choice;
      /* سقف ۶۰۰ برای «پاسخ کوتاه و سریع» بود؛ ولی خطای واقعی provider نشان داد
       * پاسخ‌های فارسی چندبخشی با ۶۰۰ توکن بریده می‌شوند. اکنون بودجهٔ ورودی
       * دست‌نخورده می‌ماند و فقط سقف بالایی (۲۰۰۰) اعمال می‌شود تا هزینه/تأخیر
       * کنترل‌شده بماند. */
      var wanted = Number(out.max_tokens) || 2000;
      out.max_tokens = Math.max(256, Math.min(wanted, 2000));
      return out;
    }
    /* tool: بارگذاری تدریجی یک مهارتِ داخلی و محدودکردن ابزارها به allowlist آن */
    var activeSkill = null;
    if (kind === 'tool' && root.AOPSkills && typeof root.AOPSkills.activate === 'function') {
      var offered = Array.isArray(out.tools) ? out.tools : [];
      activeSkill = root.AOPSkills.activate(lastUserText(payload), offered);
      if (activeSkill) {
        var allowed = new Set(activeSkill.tools);
        out.tools = offered.filter(function (tool) {
          var name = tool && tool.function && tool.function.name;
          return typeof name === 'string' && allowed.has(name);
        });
      }
    }
    /* tool: ابزارهای انتخاب‌شده، فقط ورودی سبک‌تر */
    if (messages.length && messages[0] && messages[0].role === 'system') {
      var sys = shrinkSnapshot(messages[0].content);
      if (typeof sys === 'string' && sys.indexOf(TOOL_CLARIFY.trim()) < 0) sys += TOOL_CLARIFY;
      if (activeSkill && typeof root.AOPSkills.activationBlock === 'function') sys += root.AOPSkills.activationBlock(activeSkill);
      var rest = truncateMessages(messages.slice(1), 8, 2000);
      out.messages = [Object.assign({}, messages[0], { content: sys })].concat(rest);
    }
    return out;
  }

  function lastUserText(payload) {
    var messages = payload && payload.messages;
    if (!Array.isArray(messages)) return '';
    for (var i = messages.length - 1; i >= 0; i--) {
      var m = messages[i];
      if (m && m.role === 'user') return typeof m.content === 'string' ? m.content : '';
    }
    return '';
  }

  /* ── فقط چتِ هسته را لمس می‌کنیم ──
   * همین مسیر /chat/completions برای «جعبهٔ جادویی»، تحلیل تمرین و برآورد
   * تغذیه هم استفاده می‌شود؛ آن‌ها JSON ساختاری می‌خواهند و نباید دست‌کاری شوند
   * (وگرنه پاسخ JSON آن‌ها با پرامپت کوتاه چت خراب می‌شود).
   * نشانهٔ چت هسته: Abزار تعریف‌شده (tools) یا پرامپت سیستمیِ «هستهٔ».
   * نشانهٔ سرویس‌های دیگر: پیام کاربرِ JSON یا نقش assistant/tool در ابتدا. */
  function isCoreChat(payload) {
    if (!payload || !Array.isArray(payload.messages) || !payload.messages.length) return false;
    var lastUser = lastUserText(payload);
    if (!lastUser) return false;
    if (/^\s*[{[]/.test(lastUser)) return false; /* ورودی JSON = سرویس ساختاری */
    var first = payload.messages[0];
    var sys = first && first.role === 'system' && typeof first.content === 'string' ? first.content : '';
    /* پرامپت‌های JSONسازِ بقیهٔ قابلیت‌ها: هرگز دست نزن (حتی اگر tools داشته باشند) */
    if (/فقط JSON|JSON با کلید|فقط مبدل|You (fill|edit) a Persian planning|موتور برآورد/i.test(sys)) return false;
    if (sys) return /هستهٔ|مدیر مرکزی|Arman of Polaris/.test(sys);
    /* بدون پرامپت سیستمی: فقط اگر ابزار داشته باشد (چت هسته همیشه Gx دارد) */
    return Array.isArray(payload.tools) && payload.tools.length > 0;
  }

  /* آیا این نصب به مغز متصل است؟ منبع حقیقت، سرویس سلامت سرور است
   * (ai_keys.ready > 0). تا وقتی این مقدار معلوم نشده، false فرض می‌کنیم تا
   * پیام «کلید ثبت نشده» دقیقاً مثل قبل بماند. هیچ کلیدی خوانده یا چاپ نمی‌شود. */
  var SERVER_KEY_READY = false;
  var SERVER_KEY_STATE = 0; /* 0 = نامعلوم، 1 = درخواست در جریان، 2 = پاسخ گرفتیم */
  var SERVER_KEY_WAITERS = [];

  /* بررسی سلامت سرور «تنبل» است و هرگز در زمان نصب fetch اجرا نمی‌شود:
   * پیام‌های آنی (سلام/ممنون) باید صفر درخواست شبکه بفرستند. این تابع فقط
   * زمانی صدا زده می‌شود که خودِ چت به نتیجه رسیده باشد (پایین، شاخهٔ NO_KEY).
   * یک بار در هر بارگذاری صفحه؛ پاسخ در SERVER_KEY_READY نگه داشته می‌شود. */
  function knowServerKey(done) {
    if (typeof root.fetch !== 'function') { if (done) done(); return; }
    if (SERVER_KEY_STATE === 2) { if (done) done(); return; }
    if (done) SERVER_KEY_WAITERS.push(done);
    if (SERVER_KEY_STATE === 1) return;
    SERVER_KEY_STATE = 1;
    function settle() {
      SERVER_KEY_STATE = 2;
      var waiters = SERVER_KEY_WAITERS;
      SERVER_KEY_WAITERS = [];
      for (var i = 0; i < waiters.length; i++) { try { waiters[i](); } catch (_) {} }
    }
    try {
      root.fetch('/api/v1/health/', { credentials: 'same-origin' }).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (data) {
        var keys = data && data.ai_keys;
        SERVER_KEY_READY = !!(keys && Number(keys.ready) > 0);
        settle();
      }).catch(function () { settle(); /* شبکه نه: همان وضع «نامعلوم» */ });
    } catch (_) { settle(); }
  }

  /* «وضعیت» را فقط روی خطای «کلید روی سرور نیست» و فقط وقتی سرور مغز دارد
   * بازنویسی می‌کنیم. پیش‌فرض no-op است: app.js دست‌نخورده می‌ماند و رفتار
   * قبلی حفظ می‌شود.
   * منبع حقیقت دو حالت دارد:
   *   ۱) app.js محلی (کلید دستگاه) → پاسخ every «کد NO_KEY» نیست، بلکه خطای
   *      شبکه/سرور؛ در آن حالت سرور می‌گوید {"code":"ai_no_keys"}.
   *   ۲) مسیر پروکسی محلی که خودِ app.js پرتاب می‌کند (پیش از هر درخواست).
   * هر دو پوشش داده می‌شوند؛ هیچ کلیدی خوانده یا چاپ نمی‌شود. */
  function isNoKeyResponse(response, raw) {
    if (!response) return false;
    if (raw && /"code"\s*:\s*"ai_no_keys"/.test(raw)) return true;
    return false;
  }

  function patchNoKeyResponse(input, init, response, raw) {
    if (!SERVER_KEY_READY) return response;
    if (!isNoKeyResponse(response, raw)) return response;
    var text = '';
    try {
      var body = init && init.body;
      if (typeof body === 'string') text = lastUserText(JSON.parse(body));
    } catch (_) { text = ''; }
    if (!text.trim()) return response;
    return Promise.resolve(syntheticResponse(
      'پیامت را دیدم. در حال حاضر مغز هوش مصنوعی این نصب فقط از مسیر سرور ' +
      '(پروکسی) پاسخ می‌دهد و این دستگاه به آن متصل نشده است — بنابراین به‌جای ' +
      'پاسخِ ساختگی، صادقانه می‌گویم که پاسخ این پیام از مدل واقعی گرفته نشد. ' +
      'سرویس سرور سالم است؛ برای گفت‌وگو با مدل، نصب روی VPS را باز کن یا در ' +
      'تنظیمات ← اتصال هوش مصنوعی، پروکسی سرور را انتخاب کن.'
    ));
  }

  function syntheticResponse(text) {
    var body = JSON.stringify({
      id: 'local-chat',
      object: 'chat.completion',
      model: 'local-chat',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }]
    });
    try {
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-AI-Cache': 'LOCAL' } });
    } catch (_) {
      /* محیط بدون Response (تست قدیمی): شیء سازگار با مصرف‌کنندهٔ app.js */
      return {
        ok: true, status: 200,
        headers: { get: function () { return 'application/json'; } },
        text: function () { return Promise.resolve(body); },
        json: function () { return Promise.resolve(JSON.parse(body)); }
      };
    }
  }

  /* ── استریم SSE (پاسخِ تدریجی) ──
   * app.js پاسخ را با await res.text() کامل می‌خواهد و فقط بعد از آن افکت تایپ
   * را شروع می‌کند؛ یعنی کاربر تا آخرین توکن منتظر می‌ماند. بک‌اند از قبل SSE را
   * کامل عبور می‌دهد، پس درخواست را با stream:true می‌فرستیم و متنِ در حال رشد
   * را در یک «پیش‌نمایشِ زنده» بالای کادر پیام نشان می‌دهیم. وقتی جریان تمام شد،
   * پیش‌نمایش پاک می‌شود و پاسخِ کامل و رسمی از مسیر عادیِ app.js می‌آید (تایپ
   * کوتاه و منطق/ذخیره‌سازی دست‌نخورده).
   *
   * عمداً به DOMِ حباب‌های React دست نمی‌زنیم: React آن گره‌ها را مالک است و
   * نوشتن مستقیم در آن‌ها می‌تواند با re-render بعدی درگیر شود. یک نوار مستقل
   * و قابل‌حذف، هم دیده می‌شود و هم هیچ چیز را نمی‌شکند. */

  var STREAM_OK = true;      /* بعد از یک شکست، تا پایان نشست خاموش می‌شود */
  var streamHost = null;     /* گرهٔ پیش‌نمایش */

  function ensureStreamHost() {
    if (streamHost && streamHost.isConnected) return streamHost;
    if (typeof document === 'undefined' || !document.body) return null;
    var el = document.createElement('div');
    el.className = 'aop-stream-preview';
    el.setAttribute('dir', 'rtl');
    el.setAttribute('aria-live', 'polite');
    var head = document.createElement('div');
    head.className = 'aop-stream-head tech';
    head.textContent = '- CORE · LIVE';
    var body = document.createElement('div');
    body.className = 'aop-stream-body';
    el.appendChild(head);
    el.appendChild(body);
    /* ترجیح: داخل نوارِ خودمان (aop-fastchat-bar) که کنار کادر پیام است و React
     * مالکش نیست. وگرنه appendChild روی body با جایگاه fixed — در هر دو حالت
     * هیچ گره‌ای از React جابه‌جا نمی‌شود. */
    var bar = document.querySelector('.aop-fastchat-bar');
    if (bar) {
      el.classList.add('is-in-bar');
      bar.parentNode.insertBefore(el, bar);
    } else {
      document.body.appendChild(el);
    }
    streamHost = el;
    return el;
  }

  function paintStream(text) {
    var el = ensureStreamHost();
    if (!el) return;
    var body = el.querySelector('.aop-stream-body');
    if (body) body.textContent = text;
    var scroller = document.querySelector('.aop-chat-scroll') || document.querySelector('.aop-msgs');
    if (scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 160) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  var lastStreamed = '';
  var streamedAt = 0;

  function clearStream() {
    try {
      var el = streamHost;
      if (el) {
        var body = el.querySelector('.aop-stream-body');
        if (body && body.textContent) { lastStreamed = body.textContent; streamedAt = Date.now(); }
        el.remove();
      }
    } catch (_) {}
    streamHost = null;
  }

  /* رویداد داخلی برای تست/اندازه‌گیری زمان اولین توکن */
  function markFirstToken(ms) {
    try { root.dispatchEvent(new CustomEvent('aop:ai-first-token', { detail: { ms: ms } })); } catch (_) {}
  }

  /* SSE را می‌خواند و متنِ نهایی را برمی‌گرداند.
   * send همان fetch اصلی است (نه fetchِ پچ‌شده) تا بازگشت بی‌نهایت نشود.
   * خروجی: { text, streamed:true } یا { raw, streamed:false } یا null. */
  function streamChat(send, url, init, onDelta) {
    var payload;
    try { payload = JSON.parse(init.body); } catch (_) { return Promise.resolve(null); }
    payload.stream = true;
    var opts = {};
    for (var k in init) opts[k] = init[k];
    opts.body = JSON.stringify(payload);
    /* سیگنالِ بیرونی (لغو از طرف app.js) باید به جریان هم برسد */
    var extern = init && init.signal;
    if (extern && typeof root.AbortController === 'function') {
      var ctrl = new root.AbortController();
      if (extern.aborted) ctrl.abort(extern.reason);
      else extern.addEventListener('abort', function () { ctrl.abort(extern.reason); }, { once: true });
      opts.signal = ctrl.signal;
    }
    var t0 = (root.performance && root.performance.now) ? root.performance.now() : Date.now();
    var firstMarked = false;
    return send(url, opts).then(function (res) {
      var ctype = (res.headers && (res.headers.get('content-type') || '')) || '';
      if (!res.ok || ctype.indexOf('text/event-stream') < 0) {
        /* SSE برنگشت: همان پاسخ کامل را برگردان تا app.js مثل قبل مصرف کند */
        return res.text().then(function (txt) {
          /* کد وضعیت را نگه می‌داریم: پیش‌تر خطای 5xx به پاسخ 200 با بدنهٔ
           * خطا تبدیل می‌شد و app.js پیام «ساختار ندارد» می‌گرفت. */
          return { raw: txt, streamed: false, status: res.status };
        });
      }
      var reader = res.body.getReader();
      var dec = new root.TextDecoder('utf-8');
      var buf = '', out = '';
      function onLine(line) {
        line = line.trim();
        if (line.indexOf('data:') !== 0) return;
        var data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        try {
          var obj = JSON.parse(data);
          var ch = obj && obj.choices && obj.choices[0];
          if (!ch || !ch.delta) return;   /* نقش/دستور ابزار در استریم رها می‌شود */
          var piece = ch.delta.content;
          if (typeof piece === 'string' && piece) {
            if (!firstMarked) {
              firstMarked = true;
              var now = (root.performance && root.performance.now) ? root.performance.now() : Date.now();
              markFirstToken(Math.round(now - t0));
            }
            out += piece;
            onDelta(out);
          }
        } catch (_) { /* قطعهٔ ناقص */ }
      }
      function pump() {
        return reader.read().then(function (chunk) {
          if (chunk.done) {
            if (buf) onLine(buf);
            return out;
          }
          buf += dec.decode(chunk.value, { stream: true });
          var lines = buf.split('\n');
          buf = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) onLine(lines[i]);
          return pump();
        });
      }
      return pump().then(function (text) {
        return { text: text || out, streamed: true };
      });
    }).catch(function () { return null; });
  }

  /* پاسخ OpenAI-compatible از متن خام تا app.js مثل همیشه آن را بخواند */
  function assembleResponse(text, model) {
    var body = JSON.stringify({
      id: 'stream-chat',
      object: 'chat.completion',
      model: model || 'stream',
      choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }]
    });
    try {
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-AI-Stream': '1' } });
    } catch (_) {
      return {
        ok: true, status: 200,
        headers: { get: function (h) { return h === 'content-type' ? 'application/json' : null; } },
        text: function () { return Promise.resolve(body); },
        json: function () { return Promise.resolve(JSON.parse(body)); }
      };
    }
  }

  function rawContent(raw) {
    try {
      var data = JSON.parse(raw);
      var msg = data && data.choices && data.choices[0] && data.choices[0].message;
      return (msg && typeof msg.content === 'string') ? msg.content : '';
    } catch (_) { return ''; }
  }


  /* پاسخِ عادی را رد نمی‌کنیم؛ فقط وقتی خودِ پاسخ می‌گوید «کلیدی روی سرور
   * نیست» و سرویس سلامت می‌گوید مغز موجود است، متن صادقانه جایگزین می‌شود.
   * بررسی سلامت «تنبل» است: اول پاسخ واقعی، بعد (فقط در همین حالت) یک
   * درخواست GET؛ پیام‌های آنی و پاسخ‌های سالم هیچ درخواست اضافه‌ای نمی‌زنند. */
  function withNoKeyPatch(origFetch, input, opts) {
    return Promise.resolve(origFetch(input, opts)).then(function (response) {
      if (!response || response.status === 200) return response;
      return response.clone().text().then(function (raw) {
        if (!isNoKeyResponse(response, raw)) return response;
        return new Promise(function (resolve) {
          knowServerKey(function () { resolve(patchNoKeyResponse(input, opts, response, raw)); });
        });
      }).catch(function () { return response; });
    });
  }

  /* ── پل «آرمان» (ARMAN): پیام چت هسته از /api/v1/arman/message/ می‌گذرد.
     مغز + ابزار واقعی + حافظه + میانبرها سمت سرور انجام می‌شود؛ پاسخ به همان
     شکل chat.completions برمی‌گردد تا UI چت دست‌نخورده بماند.
     شکست در هر مرحله (شبکه/404/429/503/بدنهٔ نامعتبر) → null → مسیر قدیمی
     بدون تغییر؛ چت هرگز از کار نمی‌افتد (P0). ── */
  function armanMessage(text) {
    if (typeof root.fetch !== 'function' || !text) return Promise.resolve(null);
    try {
      var csrf = '';
      try {
        var m = typeof document !== 'undefined' && document.cookie
          ? String(document.cookie).match(/(?:^|;\s*)csrftoken=([^;]+)/) : null;
        if (m) csrf = m[1];
      } catch (_) {}
      var session = '';
      try { session = root.localStorage.getItem('aop_arman_session') || ''; } catch (_) {}
      var idem = 'fc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      var opts = {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf, 'Idempotency-Key': idem },
        body: JSON.stringify({ text: String(text).slice(0, 2000), session_id: /^\d+$/.test(session) ? parseInt(session, 10) : null }),
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        try { opts.signal = AbortSignal.timeout(40000); } catch (_) {}
      }
      return root.fetch('/api/v1/arman/message/', opts).then(function (r) {
        if (!r || !r.ok) return null;
        return r.json().then(function (data) {
          if (!data || typeof data.reply !== 'string' || !data.reply.trim()) return null;
          try {
            if (data.session_id) root.localStorage.setItem('aop_arman_session', data.session_id);
            if (data.ui_action === 'commitment-open') {
              root.dispatchEvent(new CustomEvent('aop:commitment-open', { detail: {} }));
            }
            if (data.pending && data.pending.token &&
                root.AOPArman && typeof root.AOPArman.open === 'function') {
              root.AOPArman.open(); /* کارت تأیید عملیات در پنل آرمان */
            }
          } catch (_) {}
          /* پاسخ آرمان باید مثل هر پاسخ چت به TTS برسد؛ تکراری‌ها را patch خودش حذف می‌کند */
          try {
            root.dispatchEvent(new CustomEvent('aop:ai-reply', {
              detail: { text: data.reply, lang: 'fa', source: 'arman' },
            }));
          } catch (_) {}
          var armanResp = syntheticResponse(data.reply);
          try { armanResp.headers.set('X-AI-Source', 'arman'); } catch (_) {}
          return armanResp;
        });
      }).catch(function () { return null; });
    } catch (_) { return Promise.resolve(null); }
  }

  /* ── رهگیری fetch: فقط POST به chat/completions را لمس می‌کند ── */
  function installFetch() {
    if (typeof root.fetch !== 'function') return;
    var origFetch = root.fetch.bind(root);
    root.fetch = function (input, init) {
      try {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        var body = init && init.body;
        if (method === 'POST' && url.indexOf('/chat/completions') >= 0 && typeof body === 'string') {
          var payload;
          try { payload = JSON.parse(body); } catch (_) { payload = null; }
          /* فقط چت اصلیِ هسته؛ ابزارهای ساختاری (جعبهٔ جادویی و…) دست‌نخورده می‌مانند */
          if (payload && typeof payload === 'object' && isCoreChat(payload)) {
            var userText = lastUserText(payload);
            var decision = classify(userText);
            if (decision.kind === 'instant') {
              if (decision.mode) setMode(decision.mode);
              return Promise.resolve(syntheticResponse(decision.reply));
            }
            /* ── پل آرمان: اول تلاش برای آرمان؛ شکست → مسیر قدیمیِ دقیقاً همین‌جا ── */
            var armanResp = armanMessage(lastUserText(payload));
            if (armanResp) {
              return armanResp.then(function (maybe) {
                if (maybe) return maybe;
                return runLegacyCore();
              });
            }
            function runLegacyCore() {
            var next = transformPayload(payload, decision.kind);
            /* زبان پاسخ فقط از درخواست صریح کاربر می‌آید؛ پیش‌فرض فارسی است.
               بعد از transformPayload اعمال می‌شود چون مسیر گفت‌وگو پرامپت
               سیستمی را از نو می‌سازد. */
            enforceReplyLanguage(next, userText);
            var opts = {};
            for (var k in init) opts[k] = init[k];
            opts.body = JSON.stringify(next);
            /* مسیر ابزار (tool_calls) استریم نمی‌شود: پاسخِ دلتای ابزار ساختار دیگری دارد. */
            var canStream = decision.kind === 'chat' && STREAM_OK
              && typeof root.TextDecoder === 'function'
              && typeof root.AbortController === 'function'
              && typeof root.ReadableStream === 'function';
            if (canStream) {
              return streamChat(origFetch, url, opts, paintStream).then(function (r) {
                if (r && r.streamed && typeof r.text === 'string' && r.text.trim()) {
                  clearStream();
                  return assembleResponse(r.text, next.model);
                }
                if (r && r.streamed === false && typeof r.raw === 'string') {
                  /* SSE برنگشت؛ پاسخ کامل همان‌جاست */
                  clearStream();
                  var text = rawContent(r.raw);
                  if (text.trim()) return assembleResponse(text, next.model);
                  var status = (r && Number(r.status)) || 200;
                  return withNoKeyPatch(function () {
                    return Promise.resolve(new Response(r.raw, {
                      status: (status >= 200 && status < 300) ? 502 : status,
                      headers: { 'Content-Type': 'application/json' },
                    }));
                  }, input, opts);
                }
                /* جریان خالی یا خطا: مسیر عادی، ولی دیگر استریم را امتحان نکن */
                clearStream();
                STREAM_OK = false;
                return origFetch(input, opts);
              }).catch(function () {
                clearStream();
                return origFetch(input, opts);
              });
            }
            /* مسیر عادی: پاسخ را می‌بینیم و اگر خطای «کلید روی سرور نیست»
             * بود و سلامت سرور تأیید کرد که مغز دارد، پیام صادقانه می‌دهیم. */
            return withNoKeyPatch(origFetch, input, opts);
            }
          }
        }
      } catch (_) { /* در صورت خطا، رفتار اصلی حفظ می‌شود */ }
      return origFetch(input, init);
    };
  }

  function rawContent(raw) {
    try {
      var data = JSON.parse(raw);
      var msg = data && data.choices && data.choices[0] && data.choices[0].message;
      return (msg && typeof msg.content === 'string') ? msg.content : '';
    } catch (_) { return ''; }
  }

  /* ── انتخاب‌گر حالت گفت‌وگو/ایجنت (React گاهی composer را می‌سازد؛ دیده‌بان جایش را حفظ می‌کند) ── */
  function installToggle() {
    if (typeof document === 'undefined' || !document.body) return;
    var modes = [
      { id: 'auto', label: 'خودکار', title: 'برای هر درخواست، گفت‌وگو یا ابزار مناسب را انتخاب می‌کنم.' },
      { id: 'chat', label: 'گفت‌وگو', title: 'فقط پاسخ می‌دهم؛ هیچ ابزاری اجرا نمی‌شود.' },
      { id: 'tool', label: 'ایجنت', title: 'برای کارهای LaLaMoz از ابزارهای مجاز استفاده می‌کنم.' }
    ];
    var bar = document.createElement('div');
    bar.className = 'aop-fastchat-bar';
    bar.setAttribute('dir', 'rtl');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'انتخاب حالت دستیار هوشمند');
    var options = document.createElement('div');
    options.className = 'aop-fastchat-options';
    var buttons = {};
    modes.forEach(function (mode) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aop-fastchat-btn';
      btn.textContent = mode.label;
      btn.title = mode.title;
      btn.setAttribute('aria-label', 'حالت ' + mode.label + ': ' + mode.title);
      btn.setAttribute('data-mode', mode.id);
      btn.addEventListener('click', function () { setMode(mode.id); paint(); });
      buttons[mode.id] = btn;
      options.appendChild(btn);
    });
    bar.appendChild(options);
    function paint() {
      var m = getMode();
      modes.forEach(function (mode) {
        var btn = buttons[mode.id];
        var selected = mode.id === m;
        if (btn.getAttribute('aria-pressed') !== String(selected)) btn.setAttribute('aria-pressed', String(selected));
      });
      var ta = document.querySelector('.aop-composer textarea');
      var placeholder = m === 'chat' ? 'موضوع گفت‌وگو رو بنویس…' : m === 'tool' ? 'کاری که می‌خوای انجام بدم رو بنویس…' : 'سؤال بپرس یا کاری برای انجام‌دادن بسپار…';
      if (ta && ta.getAttribute('placeholder') !== placeholder) ta.setAttribute('placeholder', placeholder);
    }
    var style = document.createElement('style');
    style.textContent =
      '.aop-stream-preview{position:fixed;z-index:59;left:0;right:0;' +
      'width:min(100% - 28px,748px);margin:0 auto;bottom:calc(var(--aop-nav-h,0px) + 128px + env(safe-area-inset-bottom));' +
      'padding:12px 15px;border:1px solid rgba(var(--accent-rgb),.38);border-radius:16px;' +
      'background:var(--t-s2);max-height:34vh;overflow:auto;direction:rtl}' +
      '.aop-stream-preview.is-in-bar{position:static;width:auto;margin:0 0 10px;max-height:30vh}' +
      '.aop-stream-head{font-size:12px;font-weight:700;letter-spacing:.03em;color:var(--accent);margin-bottom:5px}' +
      '.aop-stream-body{font-size:14.5px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--t-ink)}';
    document.head.appendChild(style);
    function ensure() {
      var composer = document.querySelector('.aop-composer');
      if (!composer || !composer.parentNode) return;
      if (bar.parentNode !== composer.parentNode || composer.previousSibling !== bar) {
        composer.parentNode.insertBefore(bar, composer);
      }
      paint();
    }
    try {
      var obs = new MutationObserver(function () {
        var c = document.querySelector('.aop-composer');
        if (!c) return;
        if (bar.isConnected && bar.parentNode === c.parentNode && c.previousSibling === bar) return;
        ensure();
      });
      obs.observe(document.body, { childList: true, subtree: true });
    } catch (_) {}
    ensure();
    root.addEventListener('aop:ai-mode', paint);
  }

  root.AOPFastChat = {
    getMode: getMode,
    setMode: setMode,
    classify: classify,
    transformPayload: transformPayload,
    instantReply: instantReply,
    shrinkSnapshot: shrinkSnapshot,
    chatSystemPrompt: chatSystemPrompt,
    isCoreChat: isCoreChat,
    replyLang: replyLang,
    enforceReplyLanguage: enforceReplyLanguage,
    streamChat: streamChat,
    assembleResponse: assembleResponse,
    _internals: { normalize: normalize, stripPunct: stripPunct, lastUserText: lastUserText, syntheticResponse: syntheticResponse }
  };

  installFetch();
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installToggle);
    else installToggle();
  }
})(typeof window !== 'undefined' ? window : globalThis);
