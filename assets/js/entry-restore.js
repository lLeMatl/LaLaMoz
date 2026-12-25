/* Continue with existing data without an interrupting or destructive choice.
   ?fresh=1 → لینک «شروع دوبارهٔ هسته» در پیام بوت: ریدایرکت را رد می‌کند،
   ولی فقط با تأیید صریح خودِ کاربر. بدون این پارامتر رفتار قبلی دست‌نخورده می‌ماند. */
(function () {
  try {
    var state = JSON.parse(localStorage.getItem('aop.state.v1') || 'null');
    var onboarded = !!(state && ((state.settings && state.settings.onboarded) || (state.profile && state.profile.name)));
    if (!onboarded) return;
    var hash = /^#\/?[A-Za-z0-9_-]/.test(location.hash) ? location.hash : '';
    var backTo = new URL('./index.html', location.href).href.split('#')[0] + hash;
    var wantsFresh = /(?:\?|&)fresh=1(?:&|$)/.test(location.search);
    if (wantsFresh) {
      var ok = window.confirm('می‌خواهی از ابتدا وارد شوی؟ داده‌های فعلی - پاک نمی‌شود و هر لحظه می‌توانی برگردی.');
      if (ok) return;          /* ورود صریح به آنبوردینگ؛ ریدایرکت انجام نمی‌شود. */
      location.replace(backTo); /* انصراف → برگشت به همان‌جا که بودی. */
      return;
    }
    location.replace(backTo);
  } catch (error) { /* Preserve unreadable data; do not reset it. */ }
})();
