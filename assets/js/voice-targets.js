import {equivalentLabels} from './voice-vocabulary.js?v=3';
import {normalizeVoice, cleanVoiceRequest} from './voice-commands.js?v=13';
const selector='button, a[href], [role="button"], [role="tab"], [role="link"], summary, input[type="button"], input[type="submit"], input:not([type]), input[type="text"], input[type="email"], input[type="number"], input[type="search"], input[type="date"], textarea, select, label';
export function spokenLabel(text){
  return normalizeVoice(text).replace(/[\p{S}\p{P}]/gu,' ').replace(/\s+/g,' ').trim();
}
export function targetPhrase(text){
  let p=spokenLabel(cleanVoiceRequest(text));
  p=p.replace(/^(?:روی|روى)\s+(?:(?:دکمه|کلید|گزینه|لینک)\s+)?/, '').replace(/^(?:دکمه|کلید|گزینه|لینک)\s+/, '');
  return p.replace(/\s+(?:(?:را|رو)\s+)?(?:بزن|بزنم|فشار بده|کلیک کن|انتخاب کن|باز کن|بازش کن)$/, '').trim();
}
function visible(el){
  if(!el.isConnected||el.closest('[hidden],[inert],[aria-hidden="true"],#aop-voice-control'))return false;
  if(el.matches(':disabled,[aria-disabled="true"]'))return false;
  if(el.tagName==='LABEL'&&(!el.control||!['checkbox','radio'].includes(el.control.type)||el.control.disabled))return false;
  let r=el.getBoundingClientRect();if(!r.width||!r.height)return false;
  for(let p=el;p&&p.nodeType===1;p=p.parentElement){let style=getComputedStyle(p);if(style.visibility==='hidden'||style.display==='none'||Number(style.opacity)===0)return false;}
  return true;
}
export function currentScope(){
  const dialogs=[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(e=>!e.closest('[hidden],[inert],#aop-voice-control,.vc-toast')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
  if(dialogs.length)return dialogs.at(-1);
  const expanded=document.querySelector('.aop-mindmap-card.is-expanded');
  return expanded&&visible(expanded)?expanded:document.body;
}
export function candidates(phrase){
  const query=targetPhrase(phrase);if(!query||query.length>140)return [];
  const scope=currentScope();
  const queries=equivalentLabels(query,spokenLabel);
  return [...scope.querySelectorAll(selector)].filter(el=>{
    if(el.tagName==='LABEL'&&el.closest('button,a,[role="button"]'))return false;
    const texts=[el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('placeholder'),el.innerText];
    if(el.matches('input[type=button],input[type=submit]'))texts.push(el.value);
    if(el.labels)[...el.labels].forEach(label=>{texts.push(label.innerText);const primary=label.querySelector('b, strong')||label.querySelector('.aop-meal-label-text');if(primary)texts.push(primary.innerText)});
    const labelled=el.getAttribute('aria-labelledby');if(labelled)texts.push(labelled.split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' '));
    return texts.some(t=>t&&queries.has(spokenLabel(t)))&&visible(el);
  }).map(el=>({el,label:labelFor(el,query),context:contextFor(el)}));
}
export function discoverTargets(){
  return [...currentScope().querySelectorAll(selector)].filter(visible).map(el=>({
    label:labelFor(el,''), context:contextFor(el), confirmation:needsConfirmation(el)
  })).filter(item=>item.label);
}
export function isAvailable(el,scope){return visible(el)&&currentScope()===scope&&scope.contains(el);}
function labelFor(el,fallback){return (el.innerText||el.getAttribute('aria-label')||el.getAttribute('title')||el.getAttribute('placeholder')||fallback).replace(/\s+/g,' ').trim().slice(0,100);}
function contextFor(el){
  for(let p=el.parentElement;p&&p!==document.body;p=p.parentElement){
    if(p.matches('article, section, li, [role="dialog"], .frame')){
      const text=p.getAttribute('aria-label')||p.querySelector('h1,h2,h3,h4,legend')?.innerText;
      if(text)return text.replace(/\s+/g,' ').trim().slice(0,80);
    }
  }
  return '';
}
export function isTextControl(el){return el.matches('input:not([type]),input[type="text"],input[type="email"],input[type="number"],input[type="search"],input[type="date"],textarea,select');}
export function needsConfirmation(el){
  if(isTextControl(el))return false;
  const text=spokenLabel([el.innerText,el.getAttribute('aria-label'),el.getAttribute('title'),el.value].filter(Boolean).join(' '));
  if(el.matches('input[type="submit"],button[type="submit"]')||el.closest('form')&&el.tagName==='BUTTON'&&(!el.type||el.type==='submit'))return true;
  if(el.tagName==='A'&&(el.hasAttribute('download')||el.target==='_blank'||el.origin!==location.origin))return true;
  if(/(?:حذف|پاک\s*(?:کن|کردن|سازی)|خرید|پرداخت|ارسال|تکمیل|اتمام|تایید|ثبت|افزودن|افزایش|کاهش|ذخیره|مصرف|شروع|فعال سازی|خاموش|خروج|بازنشانی|ناموفق|ویرایش)/.test(text))return !(el.matches('.aop-health-actions .btn-primary')&&text==='ثبت خوراک');
  if(el.matches('[role="tab"],summary')||el.tagName==='A'||el.closest('nav')||el.matches('.aop-menu-item'))return false;
  // Unknown buttons and toggles can change data; do not guess that they are safe.
  return true;
}
