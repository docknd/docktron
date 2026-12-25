// Docktron voice (Phase 4). Push-to-talk STT/TTS via the phone's own
// VoicePlugin (Android SpeechRecognizer/TextToSpeech) with Web Speech
// fallback in a browser. Wake word is opt-in and honest: a true always-on
// "Hey <name>" needs a keyword-spotting model + mic foreground service and
// cannot start from boot on Android 14+; until that lands, the bubble/QS
// tile + push-to-talk are the entry points. Voice ID is never authentication.
import { invoke } from "@tauri-apps/api/core";
import { audit, getAssistantName } from "./docktron-safety";

export interface VoiceSettings {
  lang: string; rate: number; male: boolean; voiceName: string; // '' = standard UK/US voice, auto
  wakeEnabled: boolean; wakePhrase: string; handsFree: boolean;
}
const KEY = "docktron.voice";
const DEFAULTS: VoiceSettings = {
  lang: "en-GB", rate: 1, male: true, voiceName: "", wakeEnabled: false, wakePhrase: "", handsFree: false,
};
export function getVoiceSettings(): VoiceSettings {
  try {
    const v = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<VoiceSettings>) };
    // v0.2.2 migration: a stored en-IN from the old default becomes en-GB.
    if (v.lang === "en-IN" && !v.voiceName) v.lang = "en-GB";
    if (!v.wakePhrase) v.wakePhrase = `Hey ${getAssistantName()}`;
    return v;
  } catch { return { ...DEFAULTS, wakePhrase: `Hey ${getAssistantName()}` }; }
}
export function setVoiceSettings(patch: Partial<VoiceSettings>): VoiceSettings {
  const next = { ...getVoiceSettings(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  audit("local", `voice settings wake=${next.wakeEnabled}`, true);
  return next;
}

export async function speak(text: string): Promise<void> {
  const s = getVoiceSettings();
  try {
    await invoke("plugin:docktronvoice|speak", { text, lang: s.lang, male: s.male, rate: s.rate, voiceName: s.voiceName });
    return;
  } catch { /* fall through to Web Speech */ }
  await new Promise<void>((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = s.lang; u.rate = s.rate;
    const vs = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)).sort((a, b) => voiceRank(a.lang) - voiceRank(b.lang));
    const chosen = vs.find((v) => v.name === s.voiceName) ?? vs.find((v) => v.lang.toLowerCase() === s.lang.toLowerCase()) ?? vs[0];
    if (chosen) u.voice = chosen;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}
export interface NativeVoice { name: string; lang: string }
/** UK first, then US, then other English. */
export const voiceRank = (lang: string) => (/en[-_]GB/i.test(lang) ? 0 : /en[-_]US/i.test(lang) ? 1 : 2);
export async function listNativeVoices(): Promise<NativeVoice[]> {
  try {
    const r = await invoke<{ voices?: NativeVoice[] }>("plugin:docktronvoice|voices");
    return (r.voices ?? []).sort((a, b) => voiceRank(a.lang) - voiceRank(b.lang) || a.name.localeCompare(b.name));
  } catch { return []; }
}
export const resetVoiceToDefault = (): VoiceSettings => setVoiceSettings({ lang: "en-GB", voiceName: "", male: true, rate: 1 });

export async function stopSpeaking(): Promise<void> {
  await invoke("plugin:docktronvoice|stop").catch(() => undefined);
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

/** One push-to-talk sentence. Returns "" when nothing was heard. */
export async function listenOnce(): Promise<string> {
  const s = getVoiceSettings();
  try {
    const r = await invoke<{ text?: string; said?: string } | string>("plugin:docktronvoice|listen", { lang: s.lang });
    if (typeof r === "string") return r;
    return r.text ?? r.said ?? "";
  } catch { /* fall through */ }
  type Rec = {
    lang: string; interimResults: boolean;
    onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
    onerror: (() => void) | null; start: () => void;
  };
  const Ctor = (window as unknown as { webkitSpeechRecognition?: new () => Rec; SpeechRecognition?: new () => Rec })
    .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition;
  if (!Ctor) throw new Error("No speech recogniser here — use the Android app, or type instead.");
  return new Promise<string>((resolve) => {
    const rec = new Ctor();
    rec.lang = s.lang; rec.interimResults = false;
    rec.onresult = (e) => resolve(e.results[0][0].transcript);
    rec.onerror = () => resolve("");
    rec.start();
  });
}

// ------------------------------------------------------------- transcripts
export interface Transcript { id: string; title: string; text: string; createdAt: string }
const TKEY = "docktron.transcripts";
export function listTranscripts(): Transcript[] {
  try { return JSON.parse(localStorage.getItem(TKEY) || "[]") as Transcript[]; } catch { return []; }
}
export function addTranscriptLine(text: string): Transcript[] {
  const all = listTranscripts();
  const today = new Date().toISOString().slice(0, 10);
  const current = all.find((t) => t.createdAt.startsWith(today));
  if (current) current.text += (current.text ? "\n" : "") + text;
  else all.unshift({ id: crypto.randomUUID(), title: `Voice notes ${today}`, text, createdAt: new Date().toISOString() });
  localStorage.setItem(TKEY, JSON.stringify(all.slice(0, 50)));
  return listTranscripts();
}
export function transcriptToSrt(t: Transcript): string {
  return t.text.split("\n").filter(Boolean).map((line, i) => {
    const fmt = (sec: number) => `00:${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")},000`;
    return `${i + 1}\n${fmt(i * 4)} --> ${fmt(i * 4 + 4)}\n${line}\n`;
  }).join("\n");
}
