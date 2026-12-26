/**
 * About Me profile + privacy lock + encrypted backup + Voice ID owner lock.
 * Everything stays on this phone: no cloud backend. The encrypted backup is
 * a file Ahmad controls (password-encrypted, share/save it himself).
 * Voice ID is a convenience lock, not bank-grade: PIN/fingerprint unlock
 * remains the gate for sensitive/business areas.
 */
export interface Profile {
  name: string; business: string; services: string; rates: string;
  hours: string; preferences: string; voiceStyle: string; updatedAt: string;
}
export const EMPTY_PROFILE: Profile = {
  name: "", business: "", services: "", rates: "", hours: "",
  preferences: "", voiceStyle: "", updatedAt: "",
};
export const PROFILE_QUESTIONS: { key: keyof Profile; ask: string; hint: string }[] = [
  { key: "name", ask: "What should Docktron call you?", hint: "e.g. Ahmad" },
  { key: "business", ask: "What is your business called, and what does it do?", hint: "e.g. Lasaki Repairs — phone and car diagnostics" },
  { key: "services", ask: "What services do you offer?", hint: "e.g. screen repair, diagnostics, call-outs" },
  { key: "rates", ask: "What are your rates?", hint: "e.g. diagnostics £40, call-out £25" },
  { key: "hours", ask: "When are you open?", hint: "e.g. Mon–Sat 9–6" },
  { key: "preferences", ask: "Any preferences Docktron should remember?", hint: "e.g. short answers, no calls after 9pm" },
  { key: "voiceStyle", ask: "How should Docktron sound when it writes for you?", hint: "e.g. friendly, plain, professional sign-off" },
];

const PROFILE_KEY = "docktron.profile";
const PIN_KEY = "docktron.profilePinHash";
const VOICE_KEY = "docktron.voiceId";
const GUEST_KEY = "docktron.guestMode";

export function loadProfile(): Profile {
  try { return { ...EMPTY_PROFILE, ...(JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}") as Partial<Profile>) }; }
  catch { return { ...EMPTY_PROFILE }; }
}
export function saveProfile(p: Profile): Profile {
  const next = { ...p, updatedAt: new Date().toISOString() };
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return next;
}
export function deleteProfile(): void {
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* ignore */ }
}
export function profileSummary(p: Profile): string {
  const bits = [p.name && `Name: ${p.name}`, p.business && `Business: ${p.business}`,
    p.services && `Services: ${p.services}`, p.rates && `Rates: ${p.rates}`,
    p.hours && `Hours: ${p.hours}`, p.preferences && `Preferences: ${p.preferences}`,
    p.voiceStyle && `Voice style: ${p.voiceStyle}`].filter(Boolean);
  return bits.join(". ");
}

// ---- PIN lock (hash only, never the PIN itself) ----
export async function hashPin(pin: string): Promise<string> {
  const data = new TextEncoder().encode(`docktron-pin:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function setPin(pin: string): Promise<void> {
  try {
    if (!pin) localStorage.removeItem(PIN_KEY);
    else localStorage.setItem(PIN_KEY, await hashPin(pin));
  } catch { /* ignore */ }
}
export function pinSet(): boolean {
  try { return !!localStorage.getItem(PIN_KEY); } catch { return false; }
}
export async function verifyPin(pin: string): Promise<boolean> {
  try {
    const stored = localStorage.getItem(PIN_KEY);
    if (!stored) return true;
    return (await hashPin(pin)) === stored;
  } catch { return false; }
}
export const mask = (value: string, unlocked: boolean): string =>
  unlocked || !value ? value : "•••••• (locked)";

// ---- Encrypted backup (AES-GCM, PBKDF2 password) ----
const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function backupKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 150_000, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}
export async function encryptBackup(plain: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await backupKey(password, salt);
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(plain),
  ));
  return JSON.stringify({ app: "docktron-encrypted-backup", version: 1, salt: b64(salt), iv: b64(iv), data: b64(cipher) });
}
export async function decryptBackup(fileText: string, password: string): Promise<string> {
  const parsed = JSON.parse(fileText) as { app?: string; salt: string; iv: string; data: string };
  if (parsed.app !== "docktron-encrypted-backup") throw new Error("That isn't a Docktron encrypted backup file.");
  const key = await backupKey(password, unb64(parsed.salt));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(parsed.iv) as BufferSource }, key, unb64(parsed.data) as BufferSource,
  );
  return new TextDecoder().decode(plain);
}

// ---- Voice ID owner lock (on-device template, never uploaded) ----
export interface VoiceId {
  template: number[]; samples: number; threshold: number; enrolledAt: string;
}
export function loadVoiceId(): VoiceId | null {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) || "null") as VoiceId | null;
    return v && Array.isArray(v.template) && v.template.length ? v : null;
  } catch { return null; }
}
export function saveVoiceId(v: VoiceId | null): void {
  try {
    if (v) localStorage.setItem(VOICE_KEY, JSON.stringify(v));
    else localStorage.removeItem(VOICE_KEY);
  } catch { /* ignore */ }
}
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
/** Average enrolment samples into one template. */
export function enrolTemplate(samples: number[][]): number[] {
  if (!samples.length) return [];
  const n = samples[0].length;
  const out = new Array<number>(n).fill(0);
  for (const s of samples) for (let i = 0; i < n; i++) out[i] += (s[i] ?? 0) / samples.length;
  return out;
}
/** Adaptive update only on confident matches, small step (guardrail). */
export function adaptTemplate(template: number[], sample: number[], score: number, threshold: number): number[] {
  if (score < Math.max(threshold + 0.12, 0.9)) return template;
  return template.map((v, i) => v * 0.92 + (sample[i] ?? 0) * 0.08);
}
export function guestMode(): boolean {
  try { return localStorage.getItem(GUEST_KEY) === "on"; } catch { return false; }
}
export function setGuestMode(on: boolean): void {
  try { localStorage.setItem(GUEST_KEY, on ? "on" : "off"); } catch { /* ignore */ }
}

const PERSONAL = /\b(call|text|whatsapp|email|invoice|lead|booking|business|note|remember|what do you remember|my notes|clipboard|screen|bank|pay|send)\b/i;
/**
 * Guest/voice policy: public info (time, weather, general) is allowed for
 * anyone; personal/business actions need the owner (voice match, guest mode
 * off, or PIN approval).
 */
export function voicePolicy(command: string, opts: {
  enrolled: boolean; score: number | null; threshold: number; guest: boolean;
}): { allowed: boolean; reason: string } {
  if (!PERSONAL.test(command)) return { allowed: true, reason: "Public information — allowed for anyone." };
  if (opts.guest) return { allowed: false, reason: "Guest mode is on, so personal and business actions are locked. The owner can turn guest mode off or approve with PIN." };
  if (!opts.enrolled) return { allowed: true, reason: "Voice ID not enrolled yet — PIN lock still protects Business/Profile." };
  if (opts.score === null) return { allowed: true, reason: "Typed command — voice check applies to spoken commands." };
  return opts.score >= opts.threshold
    ? { allowed: true, reason: `Voice matched the owner (${Math.round(opts.score * 100)}%).` }
    : { allowed: false, reason: `That voice doesn't match the owner (${Math.round(opts.score * 100)}% match). Personal and business actions are refused; public info still works.` };
}
