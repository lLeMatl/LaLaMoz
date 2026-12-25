import {normalizeVoice, parseVoiceCommand} from './voice-commands.js?v=11';

// Alternatives are only a conservative fallback for non-destructive movement.
// Dictation, target clicks, edits and confirmations always use the first result.
const safeTypes=new Set(['route','up','down','left','right','top','bottom']);
function distance(a,b,limit){
  if(Math.abs(a.length-b.length)>limit)return limit+1;
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const row=[i];let minimum=row[0];
    for(let j=1;j<=b.length;j++){
      row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
      minimum=Math.min(minimum,row[j]);
    }
    if(minimum>limit)return limit+1;
    prev=row;
  }
  return prev[b.length];
}
export function safeSpeechAlternative(result){
  const original=normalizeVoice(result?.[0]?.transcript).slice(0,140);
  if(original.length<4||parseVoiceCommand(original))return null;
  const limit=Math.min(3,Math.max(1,Math.floor(original.length*.12)));
  let selected=null, signature='';
  for(let i=1;i<Math.min(result.length,3);i++){
    const item=result[i], confidence=Number(item?.confidence);
    if(!Number.isFinite(confidence)||confidence<.7)continue;
    const phrase=normalizeVoice(item.transcript).slice(0,140),command=parseVoiceCommand(phrase);
    if(!command||!safeTypes.has(command.type)||distance(original,phrase,limit)>limit)continue;
    const current=command.type+':'+(command.route||'');
    if(signature&&signature!==current)return null;
    signature=current;
    if(!selected||confidence>selected.confidence)selected={phrase,command,confidence};
  }
  return selected;
}
