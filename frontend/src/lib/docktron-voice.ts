// Docktron voice (Phase 4). Push-to-talk STT/TTS via the phone's own
// VoicePlugin (Android SpeechRecognizer/TextToSpeech) with Web Speech
// fallback in a browser. Wake word (v0.3) is opt-in via the docktronextra
// native plugin's mic foreground service; Android still cannot start it
// from boot on 14+, and it stops if the user force-stops the app — the
// bubble/QS tile + push-to-talk remain the reliable entry points.
// Voice ID is never authentication.
import { invoke } from "@tauri-apps/api/core";
import { audit, getAssistantName, getMode } from "./docktron-safety";
import { BUBBLE_PLUGIN, EXTRA_PLUGIN, isNativeApp, nativeInvoke } from "./docktron-native";
import { humanMicError } from "./mic-errors";
import { listProviders } from "./docktron-providers-pals";

export interface VoiceSettings {
  lang: string; rate: number; male: boolean; voiceName: string; // '' = standard UK/US voice, auto
  wakeEnabled: boolean; wakePhrase: string; handsFree: boolean;
  wakeEngine: "kws" | "recogniser"; wakeSensitivity: number; wakeAutoOffMinutes: number;
  wakeGreeting: boolean; wakeAutoListen: boolean; userName: string;
}
const KEY = "docktron.voice";
const DEFAULTS: VoiceSettings = {
  lang: "en-GB", rate: 1, male: true, voiceName: "", wakeEnabled: true, // on by default; first-launch consent gates mic + model download wakePhrase: "", handsFree: false,
  wakeEngine: "kws", wakeSensitivity: 0.5, wakeAutoOffMinutes: 0,
  wakeGreeting: true, wakeAutoListen: true, userName: "",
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
  } catch (e) {
    // In the Android app the native message is already plain English;
    // never mask it by falling through to a second recogniser.
    if (isNativeApp()) throw new Error(humanMicError(e));
  }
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

export interface MicStatus {
  owner?: string; ownerStatus?: string; wakeState?: string; wakeEngine?: string;
  wakePaused?: boolean; permission?: string; recogniserAvailable?: boolean;
  offlineReady?: boolean; offlineDownloadState?: string;
  offlineDownloadDone?: number; offlineDownloadTotal?: number;
}
/** Who owns the mic right now (single-owner arbitration, v0.7.0). */
export async function micStatus(): Promise<MicStatus | null> {
  try { return await invoke<MicStatus>("plugin:docktronvoice|micStatus"); }
  catch { return null; }
}
/** Self-test mic test: heard text, or a plain-English error. */
export async function micTest(): Promise<string> {
  const s = getVoiceSettings();
  try {
    const r = await invoke<{ text?: string }>("plugin:docktronvoice|micTest", { lang: s.lang });
    return r.text?.trim() ? `Heard: “${r.text.trim()}”` : "I didn't hear any words. Tap Mic test and speak a little closer.";
  } catch (e) {
    return humanMicError(e);
  }
}
export async function openMicSettings(): Promise<string> {
  try {
    const r = await invoke<{ said?: string }>("plugin:docktronvoice|openMicSettings");
    return r.said ?? "Opened Android settings — Permissions, Microphone, Allow.";
  } catch (e) { return humanMicError(e); }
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

// ------------------------------------------------- wake word (native, v0.3)
export interface WakeStatus {
  /** Native state: "listening" / "stopped" / "model-needed" / "unavailable". */
  state: string;
  engine?: string; level?: number; detections?: number;
  lastDetectionAt?: number; lastKeyword?: string;
  modelReady?: boolean; modelState?: string; modelDone?: number;
  modelTotal?: number; modelError?: string;
}

/** Sensitivity 0..1 -> keyword boost/threshold (mirrors WakeKws.kt). */
export function wakeKeywordParams(sensitivity: number): { boost: number; threshold: number } {
  const v = Math.min(1, Math.max(0, sensitivity));
  return { boost: 1 + v * 1.5, threshold: 0.4 - v * 0.25 };
}

/** Wake/assist summon waiting for the app ("" when none). Reading clears it. */
export async function wakePending(): Promise<{ action: string; at: number }> {
  try {
    const r = await nativeInvoke<{ action?: string; at?: number }>(`${EXTRA_PLUGIN}|wakePending`);
    return { action: r?.action ?? "", at: r?.at ?? 0 };
  } catch { return { action: "", at: 0 }; }
}

export interface AssistantRole { held: boolean; available: boolean }
export async function assistantStatus(): Promise<AssistantRole> {
  try {
    const r = await nativeInvoke<AssistantRole>(`${EXTRA_PLUGIN}|assistantStatus`);
    return { held: !!r?.held, available: !!r?.available };
  } catch { return { held: false, available: false }; }
}
/** Ask Android to make Docktron the default assistant (system dialog). */
export async function assistantRequest(): Promise<AssistantRole> {
  try {
    const r = await nativeInvoke<AssistantRole>(`${EXTRA_PLUGIN}|assistantRequest`);
    return { held: !!r?.held, available: !!r?.available };
  } catch { return { held: false, available: false }; }
}

/** Download the on-device wake-word model (~16 MB, one time). Native only. */
export async function wakeModelDownload(): Promise<WakeStatus> {
  await nativeInvoke(`${EXTRA_PLUGIN}|wakeModelDownload`);
  return wakeStatus();
}

/**
 * Start wake-word listening for `phrase` (default: the saved wake phrase,
 * "Hey <assistant name>"). Native only — throws in a browser so the UI can
 * say so instead of pretending to listen. Persists wakeEnabled on success.
 */
export async function wakeStart(phrase?: string): Promise<WakeStatus> {
  const settings = getVoiceSettings();
  const wakePhrase = (phrase ?? settings.wakePhrase).trim() || `Hey ${getAssistantName()}`;
  await nativeInvoke(`${EXTRA_PLUGIN}|wakeStart`, {
    phrase: wakePhrase,
    engine: settings.wakeEngine,
    sensitivity: settings.wakeSensitivity,
    autoOffMinutes: settings.wakeAutoOffMinutes,
    greeting: settings.wakeGreeting
      ? `Yes${settings.userName.trim() ? `, ${settings.userName.trim()}` : ""}?`
      : "",
  });
  setVoiceSettings({ wakeEnabled: true, wakePhrase });
  audit("local", `wake word start "${wakePhrase}"`, true);
  return wakeStatus();
}

export async function wakeStop(): Promise<WakeStatus> {
  await nativeInvoke(`${EXTRA_PLUGIN}|wakeStop`);
  setVoiceSettings({ wakeEnabled: false });
  audit("local", "wake word stop", true);
  return wakeStatus();
}

/** Current wake-word state; never throws ("unavailable" outside the app). */
export async function wakeStatus(): Promise<WakeStatus> {
  try {
    const r = await nativeInvoke<WakeStatus | string>(`${EXTRA_PLUGIN}|wakeStatus`);
    return typeof r === "string" ? { state: r } : { ...r, state: r?.state ?? "unknown" };
  } catch {
    return { state: "unavailable" };
  }
}

// ------------------------------------------------------- floating bubble
/**
 * Show the floating chat bubble, handing the native side the assistant
 * name, connection mode, and the first configured provider (key included —
 * it stays on the phone, passed straight to the bubble plugin). With no
 * provider configured the bubble opens with empty endpoint fields and can
 * only explain that setup is needed. Native only; throws in a browser.
 */
export async function showBubble(): Promise<void> {
  const provider = listProviders().find((p) => p.apiKey || p.local) ?? listProviders()[0];
  await nativeInvoke(`${BUBBLE_PLUGIN}|show`, {
    name: getAssistantName(),
    mode: getMode(),
    baseUrl: provider?.baseUrl ?? "",
    apiKey: provider?.apiKey ?? "",
    model: provider?.model ?? "",
  });
  audit("local", `bubble show provider=${provider?.name ?? "none"} mode=${getMode()}`, true);
}
