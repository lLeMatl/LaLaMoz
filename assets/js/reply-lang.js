/* AOP — قانون زبان پاسخ (reply-lang)
 *
 * یک قاعدهٔ واحد برای همهٔ سطوح: پاسخ‌ها، زیرنویس‌ها، صدای خوانده‌شده و
 * خروجی‌های متنیِ AI پیش‌فرض فارسی‌اند. تنها استثنا، درخواست صریح خودِ کاربر
 * برای «پاسخ/گفت‌وگو به زبان دیگر» است؛ زبانِ پیام، واژهٔ انگلیسی یا درخواست
 * ترجمهٔ یک عبارت، تغییر زبان نمی‌خواهد. (ترجمهٔ یک عبارت فقط همان بخش را به
 * زبان مقصد می‌نویسد.)
 *
 * نسخهٔ سرور (بک‌اند) در backend/apps/core/fa_policy.py است؛ متن‌ها هم‌راستا هستند
 * و scripts/test_reply_language.mjs هر دو زیرمجموعه را می‌سنجد.
 *
 * API:
 *   AopReplyLang.detect(text)    → 'fa' یا کد زبان صریح درخواست‌شده ('en', 'de', …)
 *   AopReplyLang.forReply(text)  → همان، ولی اگر ترجمهٔ یک عبارت باشد 'fa' می‌ماند
 *   AopReplyLang.languageOf(text) → زبانِ واقعی متن (برای زیرنویس/صدا)
 *   AopReplyLang.normalize(code) → کد دوسط‌حرفی معتبر یا 'fa'
 *   AopReplyLang.policy()        → متن قانون برای پرامپت‌ها
 *   AopReplyLang.wantsOtherLanguage(text)
 */
(function (root) {
  'use strict';

  /* نام‌های زبان به فارسی و انگلیسی → کد ISO */
  var LANGUAGES = [
    { code: 'en', fa: ['انگلیسی', 'انگلیس', 'امریکن', 'آمریکایی'], en: ['english', 'american'] },
    { code: 'de', fa: ['آلمانی', 'المانی'], en: ['german', 'deutsch'] },
    { code: 'fr', fa: ['فرانسوی', 'فرانسه'], en: ['french', 'francais', 'français'] },
    { code: 'es', fa: ['اسپانیایی', 'اسپانیولی'], en: ['spanish', 'espanol', 'español'] },
    { code: 'ar', fa: ['عربی'], en: ['arabic'] },
    { code: 'ru', fa: ['روسی'], en: ['russian'] },
    { code: 'tr', fa: ['ترکی', 'ترکیه', 'ترکی استانبولی'], en: ['turkish'] },
    { code: 'zh', fa: ['چینی', 'ماندارین'], en: ['chinese', 'mandarin'] },
    { code: 'ja', fa: ['ژاپنی'], en: ['japanese'] },
    { code: 'it', fa: ['ایتالیایی'], en: ['italian'] },
    { code: 'pt', fa: ['پرتغالی', 'پرتقالی'], en: ['portuguese'] },
    { code: 'hi', fa: ['هندی'], en: ['hindi'] },
    { code: 'fa', fa: ['فارسی', 'پارسی'], en: ['persian', 'farsi'] },
  ];

  var LOCALES = {
    fa: 'fa-IR', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ar: 'ar-SA',
    ru: 'ru-RU', tr: 'tr-TR', zh: 'zh-CN', ja: 'ja-JP', it: 'it-IT', pt: 'pt-PT',
    hi: 'hi-IN',
  };

  /* فعل‌های «خواستنِ زبان دیگر» — فقط با نام زبان معنا دارند */
  var VERB = '(?:صحبت\\s*کن|صحبت\\s*کنی|صحبت\\s*کنید|حرف\\s*بزن|حرف\\s*بزنی|حرف\\s*بزنید|جواب\\s*بده|جواب\\s*بدی|جواب\\s*بدید|پاسخ\\s*بده|پاسخ\\s*بدی|پاسخ\\s*بدید|بنویس|بنویسید|تغییر\\s*بده|ادامه\\s*بده|برو|بده|بگو|بگویید|explain|reply|respond|answer|speak|talk|write|continue|switch)';
  /* مرز پس از نام زبان: بدون \\b چون حروف فارسی در JS «word» نیستند. */
  var END = '(?![\\u0600-\\u06ffA-Za-z])';
  var REQUEST = '(?:به|با|در|از|to|in)';

  /* عبارت‌هایی که «ترجمهٔ یک عبارت» هستند، نه «پاسخ به زبان دیگر» */
  var TRANSLATE_VERB = '(?:ترجمه\\s*کن|ترجمه\\s*کنید|ترجمه\\s*کنی|بگو\\s*یعنی\\s*چی|یعنی\\s*چی|معنی|translate|how\\s+do\\s+you\\s+say|what\\s+does)';
  var QUOTE = '(?:این\\s*(?:جمله|کلمه|عبارت|متن|واژه)|«|"|\\u201c|\'|:)';

  var SCRIPT_HINTS = [
    { code: 'ja', re: /[\u3040-\u30ff]/ },
    { code: 'zh', re: /[\u4e00-\u9fff]/ },
    { code: 'ru', re: /[\u0400-\u04ff]/ },
    { code: 'hi', re: /[\u0900-\u097f]/ },
    { code: 'ar', re: /[\u0600-\u06ff]/ }, /* فارسی قبل از عربی جدا می‌شود */
    { code: 'de', re: /[äöüß]/i },
    { code: 'tr', re: /[ğışİ]/ },
    { code: 'es', re: /[ñ¿¡]/i },
    { code: 'fr', re: /[àâçéèêëîïôûùüÿœ]/i },
    { code: 'it', re: /[ìò]/i },
    { code: 'pt', re: /[ãõ]/i },
  ];

  var FA_STOPWORDS = ['است', 'هست', 'نیست', 'که', 'را', 'با', 'برای', 'این', 'آن', 'یک', 'از', 'در', 'به', 'می', 'شود', 'کن', 'کنم', 'کنید', 'خواهم', 'دارم', 'دارید', 'شما', 'من', 'ما', 'او', 'آنها', 'هم', 'همه', 'چی', 'چه', 'کجا', 'چطور', 'چگونه', 'سلام', 'ممنون', 'بله', 'خیر', 'لطفا', 'اگر', 'باید', 'می‌خواهم', 'شده', 'شد', 'کردم', 'کرد', 'بود', 'بودم', 'شدن', 'مورد', 'روی', 'زیر', 'پیش', 'بین', 'تا', 'یا', 'و', 'اما', 'ولی', 'چون', 'زیرا', 'پس', 'وقتی', 'حالا', 'الان', 'بعد', 'قبل', 'دوباره', 'خیلی', 'کمی', 'بیشتر', 'کمتر', 'بهتر', 'خوب', 'بد', 'بزرگ', 'کوچک'];
  var EN_STOPWORDS = ['the', 'and', 'you', 'are', 'is', 'to', 'of', 'in', 'for', 'that', 'this', 'with', 'have', 'has', 'was', 'were', 'be', 'will', 'can', 'should', 'would', 'not', 'but', 'from', 'they', 'there', 'what', 'when', 'how', 'why', 'your', 'our', 'it', 'we', 'i', 'my', 'me', 'do', 'does', 'did', 'just', 'about', 'please', 'thanks', 'hello', 'yes', 'no', 'a', 'an', 'on', 'at', 'as', 'by', 'or', 'if', 'so', 'all', 'more', 'one'];

  function normalize(code) {
    var value = String(code == null ? '' : code).trim().toLowerCase().split(/[-_]/)[0];
    if (value === 'iw') value = 'he';
    return /^[a-z]{2}$/.test(value) ? value : 'fa';
  }

  function normalizeText(text) {
    return String(text == null ? '' : text)
      .toLowerCase()
      .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
      .replace(/\u200c/g, ' ')
      .replace(/[\u200b\u200d\u200e\u200f\u061c\ufeff]/g, '')
      .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function languageNames(entry) {
    var out = [];
    (entry.fa || []).forEach(function (name) { out.push(name); });
    (entry.en || []).forEach(function (name) { out.push(name); });
    return out;
  }

  function escapeRe(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  var PATTERNS = LANGUAGES.filter(function (l) { return l.code !== 'fa'; }).map(function (entry) {
    var names = languageNames(entry).map(escapeRe).join('|');
    /* «به انگلیسی»، «انگلیسی صحبت کن»، «reply in English»، «can you answer in English?» */
    var re = new RegExp(
      '(?:' + REQUEST + '\\s+(?:(?:زبان|language)\\s+)?(?:' + names + ')' + END + ')' +
      '|(?:(?:' + names + ')' + END + '\\s+(?:زبان\\s+)?' + VERB + ')' +
      '|(?:' + REQUEST + '\\s+(?:زبان\\s+)?(?:' + names + ')' + END + '\\s+' + VERB + ')',
      'i'
    );
    return { code: entry.code, re: re };
  });

  function isTranslationRequest(text) {
    return new RegExp(TRANSLATE_VERB, 'i').test(text) || new RegExp(QUOTE, 'i').test(text);
  }

  /* آخرین درخواست زبان در متن برنده است (کاربر ممکن است نظرش را عوض کند). */
  function detect(text) {
    var source = normalizeText(text);
    if (!source) return 'fa';
    var best = null;
    PATTERNS.forEach(function (entry) {
      var match = source.match(entry.re);
      if (match && (best === null || match.index >= best.index)) best = { code: entry.code, index: match.index };
    });
    if (!best) return 'fa';
    /* «به انگلیسی ترجمه کن» یا «معنی این جمله به انگلیسی چیه» درخواست تغییر زبان کل پاسخ نیست */
    if (isTranslationRequest(source)) return 'fa';
    return best.code;
  }

  /* برای پاسخ: زبان درخواستی، ولی عمداً محافظه‌کار — متن انگلیسیِ خالص زبان را عوض نمی‌کند. */
  function forReply(text) {
    return detect(text);
  }

  function wantsOtherLanguage(text) {
    return detect(text) !== 'fa';
  }

  function scriptPercent(text, re) {
    var chars = String(text || '').replace(/\s/g, '');
    if (!chars) return 0;
    var hits = 0;
    for (var i = 0; i < chars.length; i++) if (re.test(chars[i])) hits += 1;
    return hits / chars.length;
  }

  function stopwordHits(text, words) {
    var source = ' ' + normalizeText(text).replace(/[^\u0621-\u064aa-z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    var hits = 0;
    words.forEach(function (word) {
      if (source.indexOf(' ' + normalizeText(word) + ' ') >= 0) hits += 1;
    });
    return hits;
  }

  /* زبانِ واقعیِ یک متن — برای انتخاب صدا/زیرنویسِ همان پاسخ (نه درخواست کاربر). */
  function languageOf(text) {
    var source = String(text == null ? '' : text);
    if (!source.replace(/\s/g, '')) return 'fa';
    if (/[\u0600-\u06ff]/.test(source)) {
      /* عربی/اردو هم در همین بازه‌اند؛ حروف ویژهٔ فارسی برنده‌اند. */
      if (/[پچژگ]/.test(source)) return 'fa';
      var fa = stopwordHits(source, FA_STOPWORDS);
      if (fa >= 2) return 'fa';
      if (/[\u0660-\u0669]/.test(source) || /(ال|وال|بال|في|من|على|هذا|هذه)/.test(source)) return 'ar';
      return 'fa';
    }
    if (scriptPercent(source, /[\u0400-\u04ff]/) > 0.3) return 'ru';
    if (scriptPercent(source, /[\u3040-\u30ff]/) > 0.1) return 'ja';
    if (scriptPercent(source, /[\u4e00-\u9fff]/) > 0.1) return 'zh';
    if (scriptPercent(source, /[\u0900-\u097f]/) > 0.3) return 'hi';
    if (scriptPercent(source, /[a-zA-Z]/) > 0.35) {
      for (var i = 0; i < SCRIPT_HINTS.length; i++) {
        var hint = SCRIPT_HINTS[i];
        if (hint.code === 'ar' || hint.code === 'fa') continue;
        if (hint.re.test(source)) return hint.code;
      }
      var en = stopwordHits(source, EN_STOPWORDS);
      var words = source.replace(/[^a-zA-Z' ]+/g, ' ').split(/\s+/).filter(Boolean).length;
      return en >= 1 || words >= 2 ? 'en' : 'fa';
    }
    return 'fa';
  }

  function locale(code) {
    return LOCALES[normalize(code)] || normalize(code);
  }

  function policy() {
    return 'زبان پاسخ به کاربر به‌طور پیش‌فرض فارسی معیار (fa-IR) است، حتی اگر پیام کاربر ' +
      'به زبان دیگری نوشته شده باشد. فقط وقتی خودِ کاربر صریحاً درخواست پاسخ به زبان ' +
      'دیگری کرد، همان زبان را به کار ببر؛ صرفِ نوشتن پیام به انگلیسی یا آوردن واژهٔ ' +
      'خارجی درخواست تغییر زبان نیست. ساختار JSON، قرارداد ابزارها و قالب خروجی ' +
      'درخواستی را حفظ کن و متن طبیعیِ قابل‌نمایش به کاربر را فارسی بنویس، مگر آنکه ' +
      'تغییر زبان صریحاً خواسته شده باشد.';
  }

  var api = {
    detect: detect,
    forReply: forReply,
    languageOf: languageOf,
    normalize: normalize,
    locale: locale,
    policy: policy,
    wantsOtherLanguage: wantsOtherLanguage,
    _internals: { normalizeText: normalizeText, isTranslationRequest: isTranslationRequest },
  };

  if (root) {
    root.AopReplyLang = api;
    /* نام کوتاه‌تر برای ماژول‌های voice-control (ESM) */
    root.AopLang = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
