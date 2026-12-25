/* Deterministic allow-list. No arbitrary clicks, generated actions, or data changes. */
export function normalizeVoice(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g,'')
    .replace(/ي|ى/g,'ی').replace(/ك/g,'ک').replace(/أ|إ/g,'ا').replace(/\u200c/g,' ').replace(/[\u200b\u200d\u200e\u200f\u061c\ufeff]/g,'')
    .replace(/[،,.!؟?؛:؛\/\\()[\]{}«»"'\-]+/g,' ').replace(/\s+/g,' ').trim();
}
// Remove only familiar polite/request prefixes, never arbitrary words or action suffixes.
export function cleanVoiceRequest(text) {
  return normalizeVoice(text).replace(/^(?:(?:لطفا|میشه|میتونی|میتونید|خواهش میکنم|میخوام|میخواهم)\s+)+/, '').replace(/\s+(?:لطفا|خواهش میکنم)$/, '').trim();
}
export const routes={
  'جعبه ی جادویی':'magicbox','جعبه جادوئی':'magicbox','جعبه جادویی':'magicbox','جعبه':'magicbox',
  'خانه':'home','صفحه اصلی':'home','داشبورد':'home','بازیکن':'player','پروفایل':'player',
  'مهارت ها':'skills','مهارت':'skills','ماموریت ها':'quests','ماموریت':'quests',
  'اهداف و نقشه':'goals','اهداف':'goals','هدف ها':'goals','هدف':'goals',
  'نقشه ذهنی':'mind','نقشه':'mind','سلامت':'health','تغذیه':'health',
  'ورزش با وزن بدن':'workout','تمرین':'workout','تمرین ها':'workout','تناسب اندام':'workout','ورزش':'workout',
  'انبار و آمار':'inventory','انبار':'inventory','آمار':'stats','تنظیمات':'settings',
  'هوش مصنوعی':'ai','هسته هوش مصنوعی':'ai','گفتگو':'ai','چت':'ai'
};
export const actions={
  'صفحه را ببر پایین':'down','صفحه رو ببر پایین':'down','برو پایین صفحه':'down','اسکرول پایین':'down','اسکرول کن پایین':'down','صفحه را پایین ببر':'down','صفحه رو پایین ببر':'down','برو پایین':'down','برو به پایین':'down','صفحه پایین':'down','پایین':'down',
  'صفحه را ببر بالا':'up','صفحه رو ببر بالا':'up','برو بالای صفحه':'up','اسکرول بالا':'up','اسکرول کن بالا':'up','صفحه را بالا ببر':'up','صفحه رو بالا ببر':'up','برو بالا':'up','برو به بالا':'up','صفحه بالا':'up','بالا':'up',
  'اسکرول چپ':'left','برو چپ':'left','برو به چپ':'left','چپ':'left',
  'اسکرول راست':'right','برو راست':'right','برو به راست':'right','راست':'right',
  'ابتدای صفحه':'top','اول صفحه':'top','برو اول صفحه':'top','برو به ابتدای صفحه':'top',
  'انتهای صفحه':'bottom','آخر صفحه':'bottom','برو آخر صفحه':'bottom','برو به انتهای صفحه':'bottom',
  'گوش دادن را متوقف کن':'stop','گوش دادن رو متوقف کن':'stop','میکروفون رو خاموش کن':'stop','توقف شنیدن':'stop','توقف صدا':'stop','قطع صدا':'stop','میکروفون خاموش':'stop','خاموش کردن میکروفون':'stop','میکروفون را خاموش کن':'stop','قطع میکروفون':'stop',
  'امروز':'today','روز امروز':'today','دیروز':'yesterday','روز دیروز':'yesterday',
  'فیلتر همه':'quest-all','همه ماموریت ها':'quest-all','ماموریت های در انتظار':'quest-todo',
  'فیلتر در انتظار':'quest-todo','ماموریت های تکمیل شده':'quest-done','فیلتر تکمیل شده':'quest-done',
  'ماموریت های ناموفق':'quest-failed','فیلتر ناموفق':'quest-failed',
  'ماموریت های آسان':'quest-diff-easy','ماموریت های متوسط':'quest-diff-medium','ماموریت های سخت':'quest-diff-hard','ماموریت های افسانه ای':'quest-diff-legendary','همه سختی ها':'quest-diff-all',
  'راهنمای صوتی':'guide','راهنمای فرمان صوتی':'guide','بستن پنل صوتی':'close-panel'
};
export const subroutes={'مینی اکسل':{route:'magicbox',view:'region'},'جعبه جادویی و مینی اکسل':{route:'magicbox',view:'region'},'فیوچرسایت':{route:'magicbox',view:'region'}};
export function parseVoiceCommand(text) {
  let phrase=cleanVoiceRequest(text);
  // عبارت فعال‌سازی آزمایشی «تعهد روزانه» (allow-list دقیق — مأموریت: فرمان صوتی)
  if(['موز قرمز را بردم','موز قرمز بردم','من موز قرمز را بردم'].includes(phrase))return {type:'commitment-open'};
  // Only explicit create phrases are accepted. Captured title is a draft, not a save.
  const prefix='(?:(?:برو(?: به)?|رفتن به|ببرم به) (?:بخش |صفحه )?(?:ماموریت(?: ها)?|مامورت)(?: و)? )?';
  const request='(?:(?:برام|برای من) )?(?:(?:یک|یه) )?ماموریت(?: جدید)?';
  const verb='(?:ثبت کن|ایجاد کن|بساز|درست کن|اضافه کن|باز کن)';
  const combined=new RegExp('^'+prefix+request+' '+verb+'$');
  const named=new RegExp('^'+prefix+request+' (?:با (?:عنوان|نام|اسم)|به نام|به اسم) (.+?) '+verb+'$');
  const namedAfter=new RegExp('^'+prefix+request+' '+verb+' (?:با (?:عنوان|نام|اسم)|به نام|به اسم) (.+)$');
  let match=phrase.match(named)||phrase.match(namedAfter);
  if(match && match[1].trim().length<=120)return {type:'quest-create',title:match[1].trim()};
  match=phrase.match(/^برای (.+?) (?:یک|یه) ماموریت(?: جدید)? (?:بساز|بسازم|ثبت کن|ایجاد کن)$/);
  if(match && match[1].trim().length<=120)return {type:'quest-create',title:match[1].trim()};
  if(combined.test(phrase)||['ساخت ماموریت','ایجاد ماموریت','ثبت ماموریت','ماموریت جدید','باز کردن فرم ماموریت'].includes(phrase))return {type:'quest-create',title:''};
  match=phrase.match(/^(?:عنوان ماموریت|عنوانش|عنوان) (.+)$/);
  if(match && match[1].trim().length<=120)return {type:'quest-title',title:match[1].trim()};
  match=phrase.match(/^(?:توضیح ماموریت|توضیح) (.+)$/);
  if(match)return {type:'quest-field',field:'note',value:match[1].trim().slice(0,400)};
  match=phrase.match(/^(?:مهلت ماموریت|مهلت) (.+)$/);
  if(match && match[1].trim().length<=40)return {type:'quest-field',field:'due',value:match[1].trim()};
  match=phrase.match(/^(?:سختی ماموریت|سختی) (آسان|متوسط|سخت|افسانه ای)$/);
  if(match)return {type:'quest-field',field:'difficulty',value:{'آسان':'easy','متوسط':'medium','سخت':'hard','افسانه ای':'legendary'}[match[1]]};
  if(['تایید ثبت ماموریت','تایید و ثبت ماموریت'].includes(phrase))return {type:'quest-confirm'};
  if(['انصراف از ماموریت','لغو ثبت ماموریت'].includes(phrase))return {type:'quest-cancel'};
  // A single safe navigation followed by a contextual selection; never chain writes.
  const parts=phrase.split(' و ');
  if(parts.length===2){
    const first=parseVoiceCommand(parts[0]),second=parseVoiceCommand(parts[1]);
    if(first?.type==='route'&&second && ((first.route==='health'&&['today','yesterday'].includes(second.type))||(first.route==='quests'&&['quest-all','quest-todo','quest-done','quest-failed','quest-diff-all','quest-diff-easy','quest-diff-medium','quest-diff-hard','quest-diff-legendary'].includes(second.type))))return {type:'navigate-action',route:first.route,action:second.type};
  }
  // Explicit separator avoids splitting names such as «اهداف و نقشه».
  if(phrase.length<=140){
    const chain=phrase.match(/^(.+?) (?:سپس|بعد|بعدش) (.+)$/);
    if(chain && !/(?: سپس | بعد | بعدش | و |تایید|تأیید)/.test(chain[2])){
      const first=parseVoiceCommand(chain[1]);
      if(first?.type==='route' && !parseVoiceCommand(chain[2]))return {type:'navigate-target',route:first.route,target:chain[2]};
    }
  }
  if(actions[phrase])return {type:actions[phrase]};
  const naturalScroll=phrase.match(/^(?:(?:صفحه|این صفحه) (?:را |رو )?)?(?:یکم |کمی |یه کم )?(?:اسکرول کن(?: به)?|اسکرول بده(?: به)?|ببر|برو|بریم)(?: به)? (بالا|پایین|چپ|راست)$/);
  if(naturalScroll)return {type:{'بالا':'up','پایین':'down','چپ':'left','راست':'right'}[naturalScroll[1]]};
  if(subroutes[phrase])return {type:'subroute',...subroutes[phrase]};
  if(routes[phrase])return {type:'route',route:routes[phrase]};
  const place=phrase.replace(/^(?:برو به|برم به|بریم به|منو ببر به|من را ببر به|رفتن به|ببرم به|برو|بریم|برم|باز کن|باز کردن|نمایش)\s+/, '').replace(/^(?:بخش|قسمت|صفحه)\s+(?!اصلی$)/, '')
    .replace(/\s+(?:را باز کن|رو باز کن|را نشان بده|رو نشان بده|را نشون بده|رو نشون بده|باز کن|نشان بده|نشون بده)$/, '');
  if(subroutes[place])return {type:'subroute',...subroutes[place]};
  if(routes[place])return {type:'route',route:routes[place]};
  return null;
}
