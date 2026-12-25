/* Local vocabulary. Never maps a phrase to arbitrary code or a hidden selector. */
export const vocabulary = {
  version: 1,
  aliases: [
    ['ورزش با وزن بدن', 'برنامه تمرین در خانه'],
    ['ذخیره', 'سیو'], ['بستن', 'ببند'], ['بازگشت', 'برگرد'],
    ['ستون تازه', 'ستون جدید', 'افزودن ستون'], ['خانه تازه', 'سلول جدید'],
    ['ثبت خوراک', 'ثبت غذا', 'افزودن غذا'],
    ['ماموریت‌ها', 'ماموریت ها', 'مأموریت‌ها'],
    ['فرمان صوتی', 'کنترل صوتی'], ['Chat', 'چت'],
  ],
  patterns: [
    'برو به {بخش}', 'دکمه {نام دکمه} را بزن',
    'برو به {بخش} سپس {نام دکمه} را بزن',
    'برو به سلامت و دیروز', 'برو به ماموریت ها و فیلتر در انتظار',
    'ماموریت با عنوان {عنوان} بساز', 'عنوان {متن}', 'توضیح {متن}',
    'سختی {آسان|متوسط|سخت|افسانه ای}', 'مهلت {تاریخ}',
    'شروع دیکته', 'پایان دیکته', 'گزینه {نام یا شماره}',
    'تایید فرمان', 'لغو فرمان', 'تایید ثبت ماموریت', 'انصراف از ماموریت',
    'اسکرول {بالا|پایین|چپ|راست}', 'توقف شنیدن',
  ],
  policy: 'Local exact matching only; visible enabled targets; disambiguation; separate confirmation for writes; no AI calls.'
};
export function equivalentLabels(query, normalize) {
  const labels = new Set([normalize(query)]);
  for (const group of vocabulary.aliases) {
    const normalized = group.map(normalize);
    if (normalized.includes(normalize(query))) normalized.forEach(label => labels.add(label));
  }
  return labels;
}
// A live catalog supplements the generated static inventory with user-created names.
export function visibleVocabulary(items) {
  return [...new Set(items.map(item => item.label).filter(Boolean))].sort();
}
