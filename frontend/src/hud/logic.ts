// Pure HUD logic (unit-tested). No microphone or speech APIs live in JS:
// Kotlin VoiceEngine is the single source of truth for hardware.
export type CoreState = 'idle'|'listening'|'thinking'|'acting'|'speaking'|'wake'|'error';
export type Layout = 'phone'|'tablet-portrait'|'tablet-landscape';
export function layoutFor(w:number,h:number):Layout{
  const dp=Math.min(w,h); // CSS px ~= dp in WebView
  if(dp<600) return 'phone';
  return w>=h ? 'tablet-landscape' : 'tablet-portrait';
}
export function splitSentences(text:string):string[]{
  const parts=text.replace(/\s+/g,' ').match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)||[];
  return parts.map(s=>s.trim()).filter(Boolean);
}
const BANK=/\b(bank|banking|monzo|revolut|barclays|hsbc|lloyds|natwest|santander|halifax|nationwide|paypal|wallet|password manager|authenticator)\b/i;
export const isBanking=(t:string)=>BANK.test(t);
export const BANK_REFUSAL="I stay out of banking, payment and password apps and pages. Please open that yourself — I'll wait here.";
export function parseTimer(text:string):number|null{
  const m=text.toLowerCase().match(/timer (?:for )?(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)/);
  if(!m) return null; const n=+m[1];
  return n*(m[2].startsWith('h')?3600:m[2].startsWith('m')?60:1);
}
export function fmtClock(totalSec:number):string{
  const s=Math.max(0,Math.ceil(totalSec));
  const h=Math.floor(s/3600),m=Math.floor(s%3600/60),ss=s%60;
  return h?`${h}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`:`${m}:${String(ss).padStart(2,'0')}`;
}
export function ramTier(gb:number):string{
  if(gb<6) return 'Small phone: instant commands + free key recommended; on-device model may be slow.';
  if(gb<10) return 'Mid phone: on-device Gemma works; keep context short.';
  return 'Big phone: on-device Gemma with room to spare.';
}
export function teachParse(text:string):{phrase:string;meaning:string}|null{
  const m=text.match(/when i say (.+?),? i mean (.+)/i);
  return m?{phrase:m[1].trim().toLowerCase(),meaning:m[2].trim()}:null;
}
