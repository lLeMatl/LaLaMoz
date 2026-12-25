/* LaLaMoz built-in agent skills.
 * Design adapted from the progressive discovery/activation pattern in
 * https://github.com/MrOsram/Api (apps/nexus/src/core/skills.ts).
 * This browser build intentionally ships only reviewed, first-party skill text:
 * no downloaded SKILL.md, eval, shell, third-party connectors, or dynamic tools.
 */
(function (root) {
  'use strict';
  if (root.AOPSkills) return;

  var SKILLS = [
    {
      id: 'goal-roadmap', title: 'تبدیل هدف به مسیر اجرایی', category: 'برنامه‌ریزی',
      description: 'هدف‌های موجود را به پروژه و گام‌های قابل‌پیگیری وصل می‌کند.',
      triggers: ['هدف‌هام', 'اهدافم', 'هدف های من', 'تبدیل هدف', 'مسیر رسیدن', 'پروژه برای هدف'],
      tools: ['read_site_section', 'current_datetime', 'search', 'web_search', 'create_goal', 'create_project', 'add_stage', 'create_quest', 'set_quest_difficulty'],
      prompt: 'هدف‌هام رو بررسی کن و برای مهم‌ترین هدفم یک پروژهٔ اجرایی با مرحله‌های قابل‌پیگیری بساز.',
      activation: 'اول هدف‌ها و پروژه‌های موجود را بخوان. اگر هدف مرتبط وجود دارد، از شناسهٔ واقعی آن استفاده کن و مورد تکراری نساز. پروژه را به چند مرحلهٔ روشن و قابل‌اندازه‌گیری بشکن؛ فقط اگر کاربر صریحاً خواسته، هدف یا پروژه را با ابزارهای همین مهارت ثبت کن. برای سختی ماموریت دلیل مبتنی بر داده بده. شناسه، پیشرفت یا مهلت را حدس نزن.'
    },
    {
      id: 'mission-planner', title: 'برنامه‌ریز ماموریت‌های امروز', category: 'برنامه‌ریزی',
      description: 'برنامهٔ امروز را با ماموریت‌ها و ظرفیت واقعی کاربر هماهنگ می‌کند.',
      triggers: ['ماموریت های امروز', 'ماموریت‌هام', 'برنامه امروز', 'کارهای امروز', 'سه ماموریت', 'ماموریت بساز'],
      tools: ['read_site_section', 'current_datetime', 'search', 'web_search', 'create_quest', 'set_quest_difficulty'],
      prompt: 'ماموریت‌های امروز و برنامه‌ام رو بررسی کن؛ برای امروز سه ماموریت واقع‌بینانه و مشخص بساز.',
      activation: 'پیش از پیشنهاد، ماموریت‌ها، هدف‌ها و پروژه‌های باز را بخوان تا کار تکراری نسازی. تعداد و دشواری را با زمان، فشار کاری و دادهٔ واقعی تنظیم کن. ماموریت را فقط با درخواست روشن کاربر بساز و سختی را همراه دلیل مشخص تعیین کن.'
    },
    {
      id: 'weekly-review', title: 'مرورگر هفتگی', category: 'بازبینی',
      description: 'مرور مبتنی بر دادهٔ واقعی و پیشنهاد گام بعدی؛ بدون ساختن آمار.',
      triggers: ['مرور هفتگی', 'گزارش هفتگی', 'مرور هفته', 'جمع بندی هفته', 'بازبینی هفتگی', 'عملکرد هفته ام', 'گزارش کوتاه ذخیره کن'],
      tools: ['read_site_section', 'current_datetime', 'search', 'web_search', 'save_report', 'add_suggestion'],
      prompt: 'مرور هفتگی: عملکرد هفته‌ام رو از داده‌های واقعی بررسی کن، یک گزارش کوتاه ذخیره کن و دو اقدام مشخص برای هفتهٔ بعد پیشنهاد بده.',
      activation: 'داده‌های موجود ماموریت، هدف، پروژه و سلامت را از ابزار بخوان. بازه و موارد ثبت‌نشده را شفاف کن؛ هیچ عددی نساز. گزارش را کوتاه و مستند بنویس و فقط وقتی کاربر ذخیرهٔ گزارش را خواسته از save_report استفاده کن. پیشنهادها را مشخص و قابل‌اجرا کن.'
    },
    {
      id: 'wellness-coach', title: 'راهنمای سلامت و ریکاوری', category: 'سلامت',
      description: 'خواب، آب و فعالیت ثبت‌شده را با احتیاط بررسی می‌کند.',
      triggers: ['سلامت امروز', 'داده های سلامت', 'سلامت‌م رو', 'ریکاوری', 'خوابم', 'آب امروز', 'خسته‌ام'],
      tools: ['read_site_section', 'current_datetime', 'search', 'web_search', 'log_health', 'add_suggestion'],
      prompt: 'داده‌های سلامت امروز و چند روز اخیرم رو بررسی کن؛ یک پیشنهاد امن برای خواب، آب یا ریکاوری بده. چیزی را ثبت یا تغییر نده.',
      activation: 'فقط داده‌های سلامت ثبت‌شده را بخوان و نبود داده را صریح بگو. توصیه باید ملایم، محتاطانه و غیرتشخیصی باشد؛ رژیم افراطی، هدف سخت‌تر یا توصیهٔ پزشکی قطعی نده. چیزی را ثبت یا تغییر نده مگر کاربر روشن و مستقیم درخواست ثبت کند؛ در آن صورت فقط فیلدهای مجاز log_health را استفاده کن.'
    },
    {
      id: 'mindmap-builder', title: 'سازمان‌دهندهٔ ایده‌ها', category: 'ایده‌پردازی',
      description: 'ایده‌های نقشهٔ ذهنی را به گره و هدف مرتبط تبدیل می‌کند.',
      triggers: ['نقشه ذهنی', 'ایده هام', 'ایده‌هام', 'تبدیل ایده', 'گره ذهنی'],
      tools: ['read_site_section', 'current_datetime', 'search', 'web_search', 'create_mind_node'],
      prompt: 'نقشهٔ ذهنی‌ام رو بررسی کن و ایده‌ها رو به چند خوشهٔ روشن و قابل‌اقدام مرتب کن.',
      activation: 'ابتدا نقشهٔ ذهنی را بخوان. فقط از شناسه‌های برگشتی ابزار استفاده کن؛ ایدهٔ جدید را به‌عنوان ایدهٔ کاربر جا نزن. برای نوشتن گره، درخواست روشن لازم است. هدف‌های مرتبط را فقط اگر ابزار read_site_section برگردانده باشد توصیف کن؛ شناسه‌ای را حدس نزن.'
    }
  ];

  var NAME = /^[a-z0-9][a-z0-9-]*$/;
  function normalize(text) {
    return String(text == null ? '' : text).toLowerCase()
      .replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[‌‍]/g, ' ')
      .replace(/[ً-ٰٟ]/g, '').replace(/\s+/g, ' ').trim();
  }
  function list() {
    return SKILLS.map(function (skill) {
      return { id: skill.id, title: skill.title, category: skill.category, description: skill.description, prompt: skill.prompt };
    });
  }
  function toolNames(tools) {
    return (Array.isArray(tools) ? tools : []).map(function (tool) {
      return tool && tool.function && typeof tool.function.name === 'string' ? tool.function.name
        : tool && typeof tool.name === 'string' ? tool.name : '';
    }).filter(Boolean);
  }
  function discover(text) {
    var normalized = normalize(text);
    return SKILLS.map(function (skill) {
      var matches = skill.triggers.filter(function (trigger) { return normalized.indexOf(normalize(trigger)) >= 0; });
      return { id: skill.id, title: skill.title, category: skill.category, description: skill.description,
        matched: matches.length > 0, score: matches.reduce(function (sum, trigger) { return sum + normalize(trigger).length; }, 0),
        requiredTools: skill.tools.slice() };
    }).sort(function (a, b) { return b.score - a.score || a.id.localeCompare(b.id); });
  }
  function activate(text, available) {
    var values = Array.isArray(available) ? available : [];
    var offered = new Set(values.map(function (item) {
      return typeof item === 'string' ? item : item && item.function && typeof item.function.name === 'string' ? item.function.name : item && typeof item.name === 'string' ? item.name : '';
    }).filter(Boolean));
    var match = discover(text).find(function (row) {
      return row.matched && row.requiredTools.every(function (id) { return offered.has(id); });
    });
    if (!match) return null;
    return SKILLS.find(function (skill) { return skill.id === match.id; }) || null;
  }
  function activationBlock(skill) {
    if (!skill || !NAME.test(skill.id)) return '';
    return '\n\n## مهارت فعال: ' + skill.title + '\n' +
      'این راهنمای داخلی فقط برای همین درخواست فعال شده است. ابزارهای مجاز این مهارت: ' + skill.tools.join('، ') + '.\n' +
      skill.activation + '\n' +
      'محدودیت اجرا: فقط همین ابزارهای مجاز؛ هیچ ابزار یا اتصال بیرونی را ادعا یا فراخوانی نکن.';
  }
  function starters() { return list(); }

  root.AOPSkills = { list: list, starters: starters, discover: discover, activate: activate, activationBlock: activationBlock };
})(typeof window !== 'undefined' ? window : globalThis);
