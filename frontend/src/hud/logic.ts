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

// Speculative pre-dispatch (Jarvis speed): only safe Layer-0 intents may
// pre-warm on a partial transcript. Never gated/destructive/send/buy/delete.
export type Speculative = { kind:'timer'|'torch'|'volume'|'battery'|'search'|'settings'; label:string } | null;
export function speculative(partial:string):Speculative{
  const t=partial.toLowerCase().trim();
  if(/\b(send|post|delete|buy|pay|call|text|whatsapp|message|bank)\b/.test(t)) return null;
  if(/timer/.test(t)) return {kind:'timer',label:'Timer ready…'};
  if(/torch|flashlight/.test(t)) return {kind:'torch',label:'Torch ready…'};
  if(/volume|louder|quieter|mute/.test(t)) return {kind:'volume',label:'Volume ready…'};
  if(/battery/.test(t)) return {kind:'battery',label:'Battery…'};
  if(/^(search|look up|google)/.test(t)) return {kind:'search',label:'Browser warming…'};
  if(/settings/.test(t)) return {kind:'settings',label:'Settings ready…'};
  return null;
}
export const CUES = { onIt:'On it.', done:'Done.', paused:'Paused.' } as const;

// Persona Vault: per-site fake identity, real identity never leaves vault.
export type Persona={site:string;name:string;email:string;password:string;created:string};
const FIRST=['Alex','Jamie','Sam','Robin','Taylor','Jordan','Casey','Morgan','Riley','Avery'];
const LAST=['Reed','Hayes','Brooks','Ward','Cole','Frost','Lane','Webb','Shaw','Price'];
export function makePersona(site:string,email:string,rand:()=>number=Math.random):Persona{
  const pick=(a:string[])=>a[Math.floor(rand()*a.length)%a.length];
  const bytes=new Uint8Array(18); crypto.getRandomValues(bytes);
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%*';
  const password=[...bytes].map(b=>chars[b%chars.length]).join('');
  return {site,name:`${pick(FIRST)} ${pick(LAST)}`,email,password,created:new Date().toISOString()};
}
export const personaAllowed=(site:string)=>!isBanking(site)&&!/password|1password|bitwarden|lastpass/i.test(site);

// Industrial Command Dock: deterministic queue, highlight-before-tap, tiers.
export type DockStep={id:number;label:string;tier:'safe'|'ask'|'never';status:'queued'|'highlight'|'running'|'paused'|'done'|'blocked'};
export const dockTier=(label:string):DockStep['tier']=>isBanking(label)||/captcha|password|verification code/i.test(label)?'never':/send|submit|post|delete|buy|pay|sign ?up/i.test(label)?'ask':'safe';
// Zero-secret prompts: model sees placeholders, values injected only at fill time.
export const VAULT_PLACEHOLDERS=['{{VAULT_ALIAS}}','{{VAULT_NAME}}','{{VAULT_PASSWORD}}'] as const;
export function injectPersona(template:string,p:Persona):string{
  return template.split('{{VAULT_ALIAS}}').join(p.email).split('{{VAULT_NAME}}').join(p.name)
    .split('{{VAULT_PASSWORD}}').join('[password stays in vault — paste it yourself]');
}
export type AliasProvider='manual'|'simplelogin'|'addy'|'catch-all';

export type Autonomy='supervised'|'trusted-persona'|'locked';
export function autonomyAllows(level:Autonomy,label:string,usingPersona:boolean):boolean{
  const tier=dockTier(label); if(tier==='never') return false;
  if(level==='locked') return tier==='safe';
  if(level==='trusted-persona') return usingPersona; // alias tasks end-to-end within his instruction; real identity stays supervised
  return tier==='safe';
}
