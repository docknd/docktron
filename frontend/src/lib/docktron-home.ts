// Docktron home + brain status (v0.4.0 Phase 1).
// Pure helpers so the chat-first home, the brain wizard and the self-test
// all say the same thing about whether Docktron can answer, and so simple
// things work instantly with no brain at all. No network, no model here.
import { cloudNames, type GemmaState } from "./brain";
import type { PhoneLink } from "./phone";

export type BrainStatus = {
  /** A brain is configured and should answer. */
  ready: boolean;
  /** Short label for the home header, e.g. "OpenRouter · ready". */
  label: string;
  /** Plain-words explanation, shown in the banner and the wizard. */
  detail: string;
  clouds: string[];
  gemma: GemmaState["state"] | "unknown";
};

/**
 * What will answer right now, in plain words. `linked` = the PC answered.
 * Never a dead end: when nothing is ready, detail says exactly what to do.
 */
export function brainStatus(
  link: PhoneLink,
  gemma: GemmaState | null,
  linked: boolean,
  ggufModels: string[] = [],
): BrainStatus {
  const clouds = cloudNames(link);
  const gemmaState = gemma?.state ?? "unknown";
  if (linked)
    return { ready: true, label: "Linked to your PC", detail: "Your PC is answering, with its AI keys and tools.", clouds, gemma: gemmaState };
  if (clouds.length && gemmaState === "ready")
    return { ready: true, label: `${clouds[0]} · ready`, detail: `${clouds.join(", ")} can answer, and Gemma on this phone steps in offline.`, clouds, gemma: gemmaState };
  if (clouds.length)
    return { ready: true, label: `${clouds[0]} · ready`, detail: `${clouds.join(", ")} can answer. Add a small on-device model to also work offline.`, clouds, gemma: gemmaState };
  if (gemmaState === "ready")
    return { ready: true, label: "Gemma on this phone", detail: "Gemma runs on this phone: private, no key, works offline.", clouds, gemma: gemmaState };
  if (gemmaState === "loading" || gemmaState === "waiting" || gemmaState === "checking")
    return {
      ready: false,
      label: "Brain downloading",
      detail: "Gemma is still downloading. Instant commands work now; chat answers start when the download finishes. You can also add a free AI key to answer straight away.",
      clouds, gemma: gemmaState,
    };
  if (ggufModels.length)
    return {
      ready: true,
      label: "On-device model ready",
      detail: `${ggufModels.join(", ")} downloaded on this phone — Chat answers offline with no key. If a model fails, Docktron falls back to the smallest one, then instant commands.`,
      clouds, gemma: gemmaState,
    };
  return {
    ready: false,
    label: "No brain yet",
    detail: "Docktron has no AI to answer with yet. Tap Fix: the model tier that fits this phone is suggested first (small download, offline), or add a free AI key. Instant commands (alarms, timers, torch, volume, remember…) already work with no brain.",
    clouds, gemma: gemmaState,
  };
}

/** Why a chat turn failed, with the way out. Replaces any dead-end message. */
export function failureExplanation(reasons: string[]): string {
  const why = [...new Set(reasons.filter(Boolean))].join(" ");
  return `${why ? `${why} ` : "That did not get an answer. "}Tap Fix to check your brain setup — download the small model tier for this phone, add a free key, or link your PC. Instant commands still work meanwhile.`;
}

const GREETING = /^(hi|hello|hey|yo|good (morning|afternoon|evening)|salaam|salam|assalamu alaikum)[!. ]*$/i;
const THANKS = /^(thanks|thank you|cheers|nice one|great|perfect)[!. ]*$/i;
const BYE = /^(bye|goodbye|see you|good night)[!. ]*$/i;

/**
 * Instant local replies: no brain, no network, no waiting.
 * Returns null when the message needs a real brain (or a phone command,
 * which lib/commands.ts handles). `now` is injectable for tests.
 */
export function localReply(raw: string, assistantName = "Docktron", now = new Date()): string | null {
  const text = raw.trim().replace(/\s+/g, " ");
  const s = text.toLowerCase().replace(/[?.!]+$/, "");
  if (!text) return null;
  if (GREETING.test(text)) {
    const h = now.getHours();
    const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    return `${part}. I'm ${assistantName}. Ask me anything, or tap a suggestion below.`;
  }
  if (THANKS.test(text)) return "You're welcome.";
  if (BYE.test(text)) return "Bye for now. I'll be here when you need me.";
  if (/^(what('s| is) the time|what time is it|time|the time)$/.test(s))
    return `It's ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`;
  if (/^(what('s| is) (the )?(date|day)|what day is it|today's date)$/.test(s))
    return `Today is ${now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`;
  if (/^(help|what can you do|what do you do|commands|show help)$/.test(s))
    return [
      "Here's what I can do:",
      "• Chat and answer questions (needs a brain: Fix button above if I have none yet)",
      "• Instant commands (offline), no brain needed: “call Mum”, “text Mum saying…”, “set a timer for 10 minutes”, “torch on”, “note down…”, “read my screen”, “what's the weather?”, “remember that…” — call/send/share/delete ask first",
      "• Browser: say “search for…”, “open…” or “check the price of…” and watch me browse in the Browser tab — Take over any time",
      "• Essentials tab: self-test, bubble chat, wake word, models, connectors, reminders, widget",
      "• Tap the mic to talk, the camera to ask about what you see, or + to add a photo or document",
    ].join("\n");
  if (/^(are you (online|offline)|am i online|internet)$/.test(s))
    return typeof navigator !== "undefined" && navigator.onLine
      ? "This phone is online."
      : "This phone looks offline. Instant commands and an on-device model still work.";
  return null;
}

export type SelfTestVerdict = "yes" | "no" | "partial";
export const verdictLabel = (v: SelfTestVerdict): string =>
  v === "yes" ? "Yes" : v === "partial" ? "Partial" : "No";
