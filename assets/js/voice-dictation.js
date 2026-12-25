/* Dictation writes only to an explicitly selected, ordinary text field. */
export function canDictate(el){
  if(!el||!el.isConnected||el.disabled||el.readOnly||el.closest('[hidden],[inert],[aria-hidden="true"],#aop-voice-control'))return false;
  if(!(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement&&['text','search','number'].includes(el.type)))return false;
  if(/(?:password|passcode|credit-card|cc-|one-time-code|otp|secret|api.?key|access.?token|credential|private.?key|رمز|گذرواژه|کلید خصوصی)/i.test([el.autocomplete,el.name,el.id,el.getAttribute('aria-label'),el.getAttribute('placeholder')].join(' ')))return false;
  const style=getComputedStyle(el);return !!el.getClientRects().length&&style.visibility!=='hidden'&&style.display!=='none';
}
export function insertDictation(el,text){
  if(!canDictate(el))return {ok:false,reason:'field'};
  text=String(text||'').trim();if(!text)return {ok:false,reason:'empty'};
  if(el instanceof HTMLInputElement&&el.type==='number'){
    const digits=text.replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g,'.');
    if(!/^-?\d+(?:\.\d+)?$/.test(digits))return {ok:false,reason:'number'};
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;if(!setter)return {ok:false,reason:'field'};
    setter.call(el,digits);el.dispatchEvent(new Event('input',{bubbles:true}));return {ok:true,truncated:false};
  }
  const original=el.value,start=el.selectionStart??original.length,end=el.selectionEnd??original.length;
  const before=original.slice(0,start),after=original.slice(end);
  const prefix=before&&!/\s$/.test(before)?' ':'';
  const suffix=after&&!/^\s/.test(after)?' ':'';
  const available=el.maxLength>=0?el.maxLength-before.length-after.length-prefix.length-suffix.length:Infinity;
  if(available<=0)return {ok:false,reason:'limit'};
  const insert=text.slice(0,available),next=before+prefix+insert+suffix+after;
  const prototype=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  const setter=Object.getOwnPropertyDescriptor(prototype,'value')?.set;if(!setter)return {ok:false,reason:'field'};
  setter.call(el,next);el.dispatchEvent(new Event('input',{bubbles:true}));
  const cursor=before.length+prefix.length+insert.length;try{el.setSelectionRange(cursor,cursor)}catch(_){}
  return {ok:true,truncated:insert.length<text.length};
}
