// Docktron offline commands (v0.7.0): a deterministic router checked before
// any model, key or network. Plain wording first, then phrases Ahmad taught
// it. Anything that calls, sends, shares or deletes waits for his approval;
// banking/password work is refused; every command is audit-logged.
import { invoke } from "@tauri-apps/api/core";
import { parseCommand, runCommand, type Command } from "./commands";
import { audit, getMode, isBlockedApp, scrubSecrets } from "./docktron-safety";
import { appendMemory } from "./docktron-identity";
import { addFact, deleteFact, listFacts, searchFacts } from "./docktron-memory";
import { cachedWeather, fetchWeatherText, memoryCommand } from "./skills";
import { guestMode, loadVoiceId, voicePolicy } from "./docktron-profile";

export interface OfflineOption { label: string; command: string }
export interface OfflineRoute {
  kind: "command" | "clarify" | "refuse" | "teach";
  action: string;
  confidence: number;
  label: string;
  text?: string;
  to?: string;
  number?: number;
  command?: Command;
  options?: OfflineOption[];
  reply?: string;
  /** Original phrase, so a clarification choice can be learned. */
  phrase?: string;
}
export interface OfflineResult { handled: true; reply: string }
export interface LearnedPhrase { phrase: string; command: string; at: string }
export interface DockNote { id: string; text: string; at: string }

const LEARNED_KEY = "docktron.learnedPhrases";
const NOTES_KEY = "docktron.notes";
const PENDING_KEY = "docktron.offlinePending";
const LAST_KEY = "docktron.offlineLast";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full */ }
}

export const normalisePhrase = (s: string): string =>
  s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(hey |ok |okay )?(docktron )?(please |can you |could you )*/, "")
    .replace(/ (please|docktron)$/, "").trim();

const clean = (s: string): string =>
  s.trim().replace(/^(?:(?:hey|ok|okay)\s+)?(?:docktron[\s,.!]+)?(?:(?:please|can you|could you)\s+)*/i, "")
    .replace(/[\s,]+(?:please|docktron)[.!?]*$/i, "").trim();

// ------------------------------------------------------------------ learned
export function listLearnedPhrases(): LearnedPhrase[] {
  const list = readJson<LearnedPhrase[]>(LEARNED_KEY, []);
  return Array.isArray(list) ? list.filter((x) => x?.phrase && x?.command) : [];
}
/** Save phrase -> command. Only commands the router itself understands. */
export function learnPhrase(phrase: string, command: string): LearnedPhrase | null {
  const p = normalisePhrase(phrase);
  const target = clean(command).replace(/[.!?]+$/, "");
  if (p.length < 2 || !target || p === normalisePhrase(target)) return null;
  const route = parseOfflineRoute(target, { skipLearned: true });
  if (!route || route.kind === "refuse" || route.kind === "teach") return null;
  const entry = { phrase: p, command: target, at: new Date().toISOString() };
  writeJson(LEARNED_KEY, [...listLearnedPhrases().filter((x) => x.phrase !== p), entry].slice(-200));
  audit("local", `learned phrase -> ${route.action}`, true);
  return entry;
}
export function deleteLearnedPhrase(phrase: string): boolean {
  const p = normalisePhrase(phrase);
  const before = listLearnedPhrases();
  const after = before.filter((x) => x.phrase !== p);
  writeJson(LEARNED_KEY, after);
  if (after.length !== before.length) audit("delete", "learned phrase deleted in Essentials", true);
  return after.length !== before.length;
}

// -------------------------------------------------------------------- notes
export function listNotes(): DockNote[] {
  const list = readJson<DockNote[]>(NOTES_KEY, []);
  return Array.isArray(list) ? list.filter((x) => x?.text) : [];
}
export function addNote(text: string): DockNote {
  const note = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: text.trim().slice(0, 2000), at: new Date().toISOString() };
  writeJson(NOTES_KEY, [...listNotes(), note].slice(-500));
  return note;
}
export function searchNotes(query: string): DockNote[] {
  const terms = normalisePhrase(query).split(" ").filter((w) => w.length > 2);
  if (!terms.length) return listNotes();
  return listNotes().filter((n) => terms.every((t) => n.text.toLowerCase().includes(t)));
}
export function deleteNote(id: string): boolean {
  const before = listNotes();
  writeJson(NOTES_KEY, before.filter((n) => n.id !== id));
  return before.length !== listNotes().length;
}

// ------------------------------------------------------------------ catalog
export interface CommandCatalogItem {
  group: string; label: string; example: string; detail: string;
  verdict: "yes" | "partial";
}
export const COMMAND_CATALOG: CommandCatalogItem[] = [
  { group: "v0.7 — offline commands", label: "Call by name or number (asks first)", example: "Call Mum", detail: "Finds the contact if you allow Contacts, shows the number, and waits for your yes before opening the dialler. You still press call.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Text draft (never silent send)", example: "Text Mum saying I am on my way", detail: "Opens your messages app with the draft ready after your approval. Docktron never sends it.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "WhatsApp draft / share", example: "WhatsApp Mum saying I am on my way", detail: "Opens WhatsApp with the words ready after your approval; you press send. Android does not allow silent personal WhatsApp sending.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Alarms, timers & reminders", example: "Set a timer for 10 minutes", detail: "Handed to your clock app, which rings on time even after a restart. Try “alarm for 7” or “remind me in 20 minutes to check the oven”.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Torch, volume & brightness", example: "Torch on", detail: "Torch and volume change at once. Brightness changes once you allow “Modify system settings”; otherwise Docktron opens that page.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Wi-Fi, Bluetooth & settings pages", example: "Turn Wi-Fi on", detail: "Android no longer lets apps flip Wi-Fi/Bluetooth themselves, so Docktron opens the right panel/page for one tap. Honest limit, not a silent failure.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Open apps by name", example: "Open WhatsApp", detail: "Opens the installed app with that name. Banking and password apps are refused.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Read my screen (Pilot)", example: "Read my screen", detail: "Summarises the visible words via Pilot accessibility, with codes, cards and passwords hidden. Banking/password screens are refused; switch to the app first.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Clipboard read & write", example: "What's copied?", detail: "Android only lets the app in front use the clipboard, so this works while Docktron is open. “Copy … to the clipboard” writes it.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Notes: create, list, search", example: "Note down buy milk", detail: "Notes stay on this phone. Try “show my notes” or “search my notes for milk”. Deleting a note asks first.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Cached weather with timestamp", example: "What's the weather?", detail: "Shows the last fetched weather and when it was fetched, offline. Refreshing asks first in Ask-first mode and never happens in Offline mode.", verdict: "partial" },
  { group: "v0.7 — offline commands", label: "Time, date, battery & storage", example: "How much storage is left?", detail: "Instant, offline, no brain needed. Also “what's the time”, “what day is it” and “battery”.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Remember & recall facts", example: "Remember that my keys are in the blue drawer", detail: "Saved on this phone; ask “what do you remember?” or “what do you remember about keys?”. Passwords and codes are never stored.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Learn my phrasing", example: "When I say lights out, I mean torch off", detail: "Teach your own words, or correct Docktron (“no, I meant torch off”) and it learns. View or delete learned phrases in Essentials.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Approvals, clarification & audit log", example: "Turn it up", detail: "Ambiguous commands ask with tap chips instead of guessing. Call/send/share/delete always ask first; every command is audit-logged.", verdict: "yes" },
  { group: "v0.7 — offline commands", label: "Offline mode: local commands still work", example: "Go offline", detail: "In Offline mode nothing leaves the phone, and every command above still works. Weather shows its cached copy with its timestamp.", verdict: "yes" },
];

// ------------------------------------------------------------------- safety
const SECRET_ASK = /\b(password|passcode|pin code|otp|one[- ]time code|verification code|card number|cvv)\b/i;
export function offlineRefusal(text: string): string | null {
  const s = clean(text).toLowerCase();
  if (/\b(send|transfer|pay)\b.*\b(money|£|\$|rent|bill|bank)\b/.test(s) || /\bpay (my|the)\b/.test(s))
    return "I won't move money or pay bills for you — that stays yours to do in your bank app. I can set a reminder instead.";
  if (SECRET_ASK.test(s) && /\b(remember|save|store|type|enter|fill|tell|show|read|what|open|log ?in)\b/.test(s))
    return "I don't store, type or read out passwords, PINs or codes. Those stay only with you.";
  const open = s.match(/^(?:open|launch|start|log ?in to)\s+(?:the\s+|my\s+)?(.+)$/);
  if (open && isBlockedApp(open[1].replace(/ app$/, "")))
    return "I stay out of banking, payment and password apps. Please open that one yourself.";
  if (/\b(bank|banking)\b/.test(s) && /\b(open|log ?in|check my balance|read|show)\b/.test(s))
    return "I stay out of banking apps and screens. Please open your bank yourself; I can help with everything around it.";
  return null;
}

/** Hide codes/cards/password-looking text before showing screen/clipboard text. */
export function scrubVisibleText(text: string): string {
  return scrubSecrets(text)
    .replace(/\b\d(?:[ -]?\d){3,9}\b/g, (m) => (m.replace(/\D/g, "").length >= 4 ? "[hidden]" : m))
    .replace(/\b(password|passcode|pin|otp|code|secret)\b(?:\s*[:=]\s*|\s+)\S+/gi, "$1 [hidden]");
}

// -------------------------------------------------------------------- parse
const cmd = (action: string, label: string, extra: Partial<OfflineRoute> = {}): OfflineRoute =>
  ({ kind: "command", action, confidence: 0.98, label, ...extra });
const clarify = (label: string, options: OfflineOption[], phrase: string): OfflineRoute =>
  ({ kind: "clarify", action: "clarify", confidence: 0.5, label, options, phrase });

export function parseOfflineRoute(
  raw: string,
  opts: { skipLearned?: boolean; now?: Date } = {},
): OfflineRoute | null {
  const text = clean(raw).replace(/\s+/g, " ");
  if (!text) return null;
  const s = text.replace(/[.!?]+$/, "");
  const lower = s.toLowerCase();

  const refusal = offlineRefusal(s);
  if (refusal) return { kind: "refuse", action: "refuse", confidence: 1, label: "Refused for safety", reply: refusal };

  // Teach: "when I say X, I mean Y" / "learn: X means Y"
  const teach = s.match(/^(?:when i say|if i say)\s+["“]?(.{2,60}?)["”]?\s*,?\s*(?:i mean|it means|means)\s+(.{2,120})$/i)
    ?? s.match(/^learn(?: my phrasing)?[: ]\s*["“]?(.{2,60}?)["”]?\s+(?:means|is)\s+(.{2,120})$/i);
  if (teach) return { kind: "teach", action: "teach", confidence: 1, label: "Learn phrasing", phrase: teach[1], text: teach[2] };

  if (!opts.skipLearned) {
    const hit = listLearnedPhrases().find((x) => x.phrase === normalisePhrase(s));
    if (hit) {
      const route = parseOfflineRoute(hit.command, { skipLearned: true, now: opts.now });
      if (route) return { ...route, confidence: 1, label: `${route.label} (your phrasing)` };
    }
  }

  // Ambiguous on purpose: ask with chips, never guess.
  if (/^(turn|put|make) it up$/.test(lower))
    return clarify("Volume or brightness?", [
      { label: "Volume up", command: "volume up" }, { label: "Brightness up", command: "brightness up" },
    ], s);
  if (/^(turn|put|make) it down$/.test(lower))
    return clarify("Volume or brightness?", [
      { label: "Volume down", command: "volume down" }, { label: "Brightness down", command: "brightness down" },
    ], s);
  if (/^(lights?|light)$/.test(lower) || /^turn (the )?lights? (on|off)$/.test(lower))
    return clarify("Torch or screen brightness?", [
      { label: "Torch on", command: "torch on" }, { label: "Torch off", command: "torch off" },
      { label: "Brightness up", command: "brightness up" },
    ], s);
  if (/^(call|ring|phone|dial)$/.test(lower))
    return clarify("Who should I call?", [{ label: "Call Mum", command: "call Mum" }], s);
  if (/^(text|message|whatsapp)$/.test(lower))
    return clarify("Who, and what should it say? Try “Text Mum saying …”.", [
      { label: "Text Mum saying I'm on my way", command: "text Mum saying I am on my way" },
    ], s);
  if (/^(set )?(an )?alarm$/.test(lower))
    return clarify("What time?", [
      { label: "Alarm for 7", command: "set alarm for 7" }, { label: "Alarm for 8", command: "set alarm for 8" },
    ], s);
  if (/^(open|launch|start)$/.test(lower))
    return clarify("Open which app?", [
      { label: "Open WhatsApp", command: "open WhatsApp" }, { label: "Open Settings", command: "open settings" },
    ], s);

  // Calls: name or number. Approval happens before the dialler opens.
  let m = s.match(/^(?:call|ring|phone|dial)\s+(.+)$/i);
  if (m && !/^(me|it|that|this|back|out|in sick)\b/i.test(m[1])) {
    const who = m[1].replace(/\s+please$/i, "").trim();
    if (/^\+?[\d ()-]{3,20}$/.test(who))
      return cmd("call-number", `Call ${who}`, { to: who.replace(/[^+\d]/g, "") });
    if (who.split(/\s+/).length <= 4 && /^[\p{L}\p{M} .'-]+$/u.test(who))
      return cmd("call-name", `Call ${who}`, { to: who });
    return null;
  }

  // Message drafts: text / WhatsApp. Never sent silently.
  m = s.match(/^(?:send\s+)?(?:a\s+)?whatsapp(?:\s+message)?\s+(?:to\s+)?([\p{L}\p{M} .'-]{1,40}?)(?:\s+(?:saying|:)\s*(.{1,500}))?$/iu)
    ?? s.match(/^message\s+([\p{L}\p{M} .'-]{1,40}?)\s+on\s+whatsapp(?:\s+(?:saying|:)\s*(.{1,500}))?$/iu);
  if (m) return cmd("whatsapp-draft", `WhatsApp ${m[1].trim()}`, { to: m[1].trim(), text: (m[2] ?? "").trim() });
  m = s.match(/^(?:draft\s+)?(?:a\s+)?(?:text|sms|message)\s+(?:to\s+)?([\p{L}\p{M} .'-]{1,40}?)(?:\s+(?:saying|that says|:)\s*(.{1,500}))?$/iu)
    ?? s.match(/^(?:send\s+)?(?:a\s+)?(?:text|sms)\s+to\s+([\p{L}\p{M} .'-]{1,40}?)(?:\s+(?:saying|:)\s*(.{1,500}))?$/iu)
    ?? s.match(/^text\s+([\p{L}\p{M} .'-]{1,40}?)(?:\s+(?:saying|:)\s*(.{1,500}))?$/iu);
  if (m && !/^(me|the|a|an)$/i.test(m[1].trim()))
    return cmd("sms-draft", `Text ${m[1].trim()}`, { to: m[1].trim(), text: (m[2] ?? "").trim() });
  m = s.match(/^share\s+(?:this\s*:\s*)?(.{1,500})$/i);
  if (m && !/^(my location|screen)$/i.test(m[1])) return cmd("share", "Share text", { text: m[1].trim() });

  // Settings toggles / deep links (honest Android limits in the reply).
  m = lower.match(/^(?:turn|switch)\s+(wi-?fi|bluetooth|airplane mode|flight mode|mobile data|location|do not disturb)\s+(on|off)$/)
    ?? lower.match(/^(wi-?fi|bluetooth|airplane mode|flight mode|mobile data|location|do not disturb)\s+(on|off)$/);
  if (m) return cmd("setting-toggle", `${m[1]} ${m[2]}`, { text: m[1].replace("wi-fi", "wifi"), number: m[2] === "on" ? 1 : 0 });
  m = lower.match(/^(?:set\s+)?brightness\s+(?:to\s+)?(\d{1,3})\s*(?:%|percent)?$/);
  if (m && Number(m[1]) <= 100) return cmd("brightness", `Brightness ${m[1]}%`, { number: Number(m[1]) });
  if (/^brightness up$/.test(lower)) return cmd("brightness", "Brightness up", { number: -2 });
  if (/^brightness down$/.test(lower)) return cmd("brightness", "Brightness down", { number: -3 });
  if (/^volume up$/.test(lower)) return { ...cmd("native", "Volume up"), command: { action: "louder" } };
  if (/^volume down$/.test(lower)) return { ...cmd("native", "Volume down"), command: { action: "quieter" } };

  // Screen reading via Pilot.
  if (/^(read|what'?s on|summarise|summarize|describe)\s+(my\s+|the\s+)?screen$/.test(lower)
    || /^what (is|does) (my|the) screen (say|show)$/.test(lower))
    return cmd("screen-read", "Read my screen");

  // Clipboard (foreground only — Android's rule, said plainly).
  if (/^(what'?s copied|read (my |the )?clipboard|what'?s on (my |the )?clipboard|paste)$/.test(lower))
    return cmd("clipboard-read", "Read clipboard");
  m = s.match(/^copy\s+(.{1,500}?)(?:\s+to\s+(?:the\s+)?clipboard)?$/i);
  if (m && !/^(that|this|it)$/i.test(m[1])) return cmd("clipboard-write", "Copy to clipboard", { text: m[1].trim() });

  // Notes.
  m = s.match(/^(?:note down|take a note|make a note|add a note|jot down|write down)[: ]\s*(.{1,1000})$/i);
  if (m) return cmd("note-add", "Add note", { text: m[1].trim() });
  if (/^(show|list|read)( me)? (my )?notes$/.test(lower) || /^my notes$/.test(lower))
    return cmd("note-list", "Show notes");
  m = s.match(/^(?:search|find)(?: my)? notes?(?: for| about)?\s+(.{1,80})$/i);
  if (m) return cmd("note-search", "Search notes", { text: m[1].trim() });
  m = s.match(/^delete (?:the )?note(?: about| saying)?\s+(.{1,120})$/i);
  if (m) return cmd("note-delete", "Delete note", { text: m[1].trim() });

  // Weather (cached; refresh rules by mode at execution time).
  if (/\b(weather|forecast)\b/.test(lower) || /^will it rain/.test(lower)) {
    const place = s.match(/\b(?:in|for|at)\s+([\p{L}\p{M} .'-]{2,40}?)(?:\s+(?:today|tomorrow|tonight|now))?$/iu);
    return cmd("weather", "Weather", { text: place?.[1]?.trim() ?? "" });
  }

  // Time / date / storage (battery is in the existing grammar below).
  if (/^(what('s| is) the time|what time is it|time)$/.test(lower)) return cmd("time", "Time");
  if (/^(what('s| is) (the )?(date|day)|what day is it|today'?s date)$/.test(lower)) return cmd("date", "Date");
  if (/\b(storage|space (left|free)|how much space)\b/.test(lower)) return cmd("storage", "Storage");
  if (/^(how much )?(juice|charge) (is )?(left|have i got)$/.test(lower) || /^battery( level)?$/.test(lower))
    return { ...cmd("native", "Battery"), command: { action: "battery" } };

  // Remember / recall / forget.
  m = s.match(/^remember(?: that| this:?)?\s+(.{3,300})$/i);
  if (m && !/^(me|when|how|what|who|where|it|this|that)\b/i.test(m[1]))
    return cmd("remember", "Remember fact", { text: m[1].trim() });
  m = s.match(/^what do you remember(?: about\s+(.{1,80}))?$/i)
    ?? s.match(/^recall(?: what i said)?(?: about\s+(.{1,80}))?$/i);
  if (m) return cmd("recall", "Recall facts", { text: (m[1] ?? "").trim() });
  if (/^(delete all my memories|forget everything)$/.test(lower))
    return cmd("forget-all", "Forget everything");
  m = s.match(/^forget\s+(?:that\s+|about\s+)?(.{3,120})$/i);
  if (m) return cmd("forget", "Forget fact", { text: m[1].trim() });

  // Existing instant grammar: alarms, timers, torch, volume, settings, open app…
  const existing = parseCommand(s, false, opts.now ?? new Date());
  if (existing) {
    if (existing.action === "call")
      return cmd("call-number", `Call ${existing.text}`, { to: existing.text });
    return { ...cmd("native", existing.action), command: existing, confidence: 0.97 };
  }
  return null;
}

// ------------------------------------------------------------------ pending
interface Pending {
  kind: "approve" | "clarify" | "awaiting";
  at: number;
  label: string;
  /** Command text to run on approval / chosen option commands. */
  command?: string;
  options?: OfflineOption[];
  phrase?: string;
  awaiting?: { action: string; to?: string };
}
function setPending(p: Pending | null): void {
  if (p) writeJson(PENDING_KEY, p);
  else try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("docktron-offline-pending"));
}
export function pendingChips(): OfflineOption[] {
  const p = readJson<Pending | null>(PENDING_KEY, null);
  if (!p || Date.now() - p.at > 5 * 60_000) return [];
  if (p.kind === "approve") return [{ label: `Yes — ${p.label}`, command: "yes" }, { label: "No, cancel", command: "no" }];
  if (p.kind === "clarify") return p.options ?? [];
  return [];
}

const native = async (action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
  try { return await invoke<Record<string, unknown>>("plugin:docktroncommand|offline", { action, text: "", to: "", number: -1, ...args }); }
  catch { return {}; }
};
const saidOf = (r: Record<string, unknown>, fallback: string): string =>
  typeof r.said === "string" && r.said ? r.said : fallback;

function approval(label: string, command: string, reply: string): OfflineResult {
  setPending({ kind: "approve", at: Date.now(), label, command });
  return { handled: true, reply: `${reply}\nTap “Yes — ${label}” below, or say yes. Say no to cancel.` };
}

/** Run one routed command. Returns null only when the phone cannot do it and
 *  the sentence should fall through (e.g. “open the door” — no such app). */
async function runRoute(route: OfflineRoute, original: string): Promise<OfflineResult | null> {
  const done = (reply: string, allowed = true): OfflineResult => {
    audit("local", `offline:${route.action}`, allowed);
    writeJson(LAST_KEY, { phrase: original, action: route.action, at: Date.now() });
    return { handled: true, reply };
  };
  switch (route.action) {
    case "refuse":
      audit("send", "offline:refused sensitive command", false);
      return { handled: true, reply: route.reply ?? "I can't do that one." };
    case "teach": {
      const learned = learnPhrase(route.phrase ?? "", route.text ?? "");
      return done(learned
        ? `Learned: when you say “${learned.phrase}”, I'll do “${learned.command}”. See or delete it in Essentials, Offline commands.`
        : `I couldn't learn that — “${route.text}” isn't a command I know yet. Try “when I say lights out, I mean torch off”.`);
    }
    case "clarify": {
      setPending({ kind: "clarify", at: Date.now(), label: route.label, options: route.options, phrase: route.phrase });
      const list = (route.options ?? []).map((o, i) => `${i + 1}. ${o.label}`).join("\n");
      return done(`${route.label}\n${list}\nTap one below, or say the number.`);
    }
    case "call-number": {
      const number = route.to ?? "";
      if (["999", "112", "911"].includes(number)) {
        const r = await native("dial", { to: number });
        return done(saidOf(r, "Opening the dialler — press call."));
      }
      return approval(`Call ${number}`, `__dial:${number}`, `Ready to call ${number}. I won't dial until you approve, and you'll still press call in the dialler.`);
    }
    case "call-name": {
      const r = await native("contact", { text: route.to ?? "" });
      if (r.status === "needpermission") {
        await native("requestcontacts");
        return done(`To call ${route.to} by name I need the Contacts permission — Android should be asking now. Allow it, then say “call ${route.to}” again. Or just say the number.`);
      }
      if (r.status === "many" && typeof r.matches === "string") {
        const options = r.matches.split(";").filter(Boolean).slice(0, 5).map((pair) => {
          const [name, number] = pair.split("|");
          return { label: `${name} ${number}`, command: `call ${number}` };
        });
        setPending({ kind: "clarify", at: Date.now(), label: `Which ${route.to}?`, options, phrase: original });
        return done(`I found more than one ${route.to}:\n${options.map((o, i) => `${i + 1}. ${o.label}`).join("\n")}\nTap one, or say the number.`);
      }
      if (r.status === "ok" && typeof r.number === "string")
        return approval(`Call ${r.name ?? route.to}`, `__dial:${r.number}`,
          `Found ${r.name ?? route.to}: ${r.number}. I won't dial until you approve, and you'll still press call in the dialler.`);
      return done(`I couldn't find ${route.to} in your contacts. Check the name, allow Contacts, or say the number instead.`);
    }
    case "sms-draft":
    case "whatsapp-draft": {
      const kind = route.action === "sms-draft" ? "Text" : "WhatsApp";
      if (!route.text) {
        setPending({ kind: "awaiting", at: Date.now(), label: `${kind} ${route.to}`, awaiting: { action: route.action, to: route.to } });
        return done(`What should the ${kind.toLowerCase()} to ${route.to} say?`);
      }
      // Resolve a contact number when we can, so the draft opens addressed.
      let number = "";
      const contact = await native("contact", { text: route.to ?? "" });
      if (contact.status === "ok" && typeof contact.number === "string") number = contact.number;
      const payload = JSON.stringify({ action: route.action, to: route.to, number, text: route.text });
      return approval(`Open ${kind} draft`, `__draft:${payload}`,
        `${kind} draft for ${route.to}${number ? ` (${number})` : ""}: “${route.text}”\nI'll open it ready to send — I never send it myself.`);
    }
    case "share":
      return approval("Share", `__share:${route.text ?? ""}`, `Ready to share: “${route.text}”`);
    case "setting-toggle": {
      const r = await native("settingtoggle", { text: route.text ?? "", number: route.number ?? -1 });
      return done(saidOf(r, "Opening the right settings page — Android asks you to flip that switch yourself."));
    }
    case "brightness": {
      const r = await native("brightness", { number: route.number ?? -1 });
      return done(saidOf(r, "I couldn't change brightness here — Android needs “Modify system settings” allowed for Docktron."));
    }
    case "screen-read": {
      const r = await native("screenread");
      if (typeof r.text === "string" && r.text) {
        const lines = scrubVisibleText(r.text).split("\n").map((x) => x.trim()).filter(Boolean);
        const shown = lines.slice(0, 12).join("\n• ");
        return done(`On your screen${r.app ? ` (${r.app})` : ""}:\n• ${shown}${lines.length > 12 ? `\n…and ${lines.length - 12} more lines.` : ""}\nCodes, cards and passwords are hidden.`);
      }
      return done(saidOf(r, "Pilot needs to be on to read the screen: Essentials, Presence & safety, then switch Docktron Pilot on in Android Accessibility. Then open the app you want read and ask again."));
    }
    case "clipboard-read": {
      const r = await native("clipboardread");
      if (typeof r.text === "string" && r.text)
        return done(`Copied text: “${scrubVisibleText(r.text).slice(0, 500)}”`);
      return done(saidOf(r, "The clipboard is empty, or Android won't share it right now — it only works while Docktron is in front."));
    }
    case "clipboard-write": {
      const r = await native("clipboardwrite", { text: route.text ?? "" });
      return done(saidOf(r, `Copied: “${route.text}”`));
    }
    case "note-add": {
      addNote(route.text ?? "");
      return done(`Noted: “${route.text}”. Say “show my notes” any time.`);
    }
    case "note-list": {
      const notes = listNotes();
      return done(notes.length
        ? `Your notes (${notes.length}):\n${notes.slice(-20).map((n) => `• ${n.text}`).join("\n")}`
        : "No notes yet. Say “note down …” to add one.");
    }
    case "note-search": {
      const hits = searchNotes(route.text ?? "");
      return done(hits.length
        ? `Notes matching “${route.text}”:\n${hits.map((n) => `• ${n.text}`).join("\n")}`
        : `No notes match “${route.text}”.`);
    }
    case "note-delete": {
      const hits = searchNotes(route.text ?? "");
      if (!hits.length) return done(`No note matches “${route.text}”, so nothing was deleted.`);
      if (hits.length > 1) return done(`That matches ${hits.length} notes:\n${hits.map((n) => `• ${n.text}`).join("\n")}\nSay it more exactly and I'll ask before deleting.`);
      return approval("Delete note", `__deletenote:${hits[0].id}`, `Delete this note? “${hits[0].text}”`);
    }
    case "weather": {
      const mode = getMode();
      const cached = cachedWeather();
      const stamp = cached ? `Last fetched ${new Date(cached.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.` : "";
      if (mode === "offline")
        return done(cached ? `${cached.text}\n${stamp} You're in Offline mode, so I didn't refresh it.`
          : "No cached weather yet, and you're in Offline mode. Switch to Ask-first or Online once so I can fetch it, then it works offline.");
      if (mode === "ask-first")
        return approval("Refresh weather", `__weather:${route.text ?? ""}`,
          cached ? `${cached.text}\n${stamp} Refresh it now? That goes online once.`
            : "No cached weather yet. Fetch it now? That goes online once, then it works offline.");
      try {
        const fresh = await fetchWeatherText(route.text ?? "");
        return done(fresh);
      } catch {
        return done(cached ? `${cached.text}\n${stamp} I couldn't refresh it just now.`
          : "I couldn't fetch the weather just now, and there's no cached copy yet. Tell me a town, like “weather in Southend”.");
      }
    }
    case "time":
      return done(`It's ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
    case "date":
      return done(`Today is ${new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`);
    case "storage": {
      const r = await native("storage");
      return done(saidOf(r, "I couldn't read storage on this phone just now."));
    }
    case "remember": {
      if (SECRET_ASK.test(route.text ?? "") || /\b(?:\d[ -]?){12,}\b/.test(route.text ?? ""))
        return done("I don't keep passwords, codes or card numbers.", false);
      addFact(route.text ?? "");
      appendMemory(route.text ?? "");
      memoryCommand(`remember ${route.text}`);
      return done(`Saved on this phone: “${route.text}”. Ask “what do you remember?” any time.`);
    }
    case "recall": {
      const facts = route.text ? searchFacts(route.text).map((f) => f.fact) : listFacts().map((f) => f.fact);
      const phone = memoryCommand("what do you remember") ?? "";
      const extra = phone.replace(/^You asked me to remember: /, "").replace(/\.$/, "")
        .split("; ").filter((x) => x && !facts.includes(x) && (!route.text || x.toLowerCase().includes(route.text.toLowerCase())));
      const all = [...facts, ...extra].filter(Boolean);
      return done(all.length
        ? `You asked me to remember:\n${all.slice(-20).map((f) => `• ${f}`).join("\n")}`
        : route.text ? `Nothing saved about “${route.text}” yet.` : "You haven't asked me to remember anything yet.");
    }
    case "forget-all":
      return approval("Forget everything", "__forgetall:", "That deletes everything you asked me to remember on this phone.");
    case "forget": {
      const hits = searchFacts(route.text ?? "");
      if (!hits.length) return done(`Nothing saved matches “${route.text}”, so nothing was deleted.`);
      return approval("Forget that", `__forget:${route.text}`, `Forget: “${hits[0].fact}”${hits.length > 1 ? ` and ${hits.length - 1} more like it` : ""}?`);
    }
    case "native": {
      if (!route.command) return null;
      const reply = await runCommand(route.command);
      if (reply === null) return null; // no such app etc: let the brain try
      return done(reply);
    }
    default:
      return null;
  }
}

/** Approved payloads (__dial:, __draft:, …) run only after Ahmad says yes. */
async function runApproved(command: string): Promise<OfflineResult> {
  const finish = (reply: string, action = "send"): OfflineResult => {
    audit(action as "send" | "delete" | "search" | "local", `offline:approved ${command.split(":")[0]}`, true);
    return { handled: true, reply };
  };
  if (command.startsWith("__dial:")) {
    const r = await native("dial", { to: command.slice(7) });
    return finish(saidOf(r, "Opening the dialler — press call when you're ready."), "send");
  }
  if (command.startsWith("__draft:")) {
    const draft = JSON.parse(command.slice(8)) as { action: string; to: string; number: string; text: string };
    const r = await native(draft.action === "sms-draft" ? "smsdraft" : "whatsappdraft",
      { to: draft.number, text: draft.text });
    return finish(saidOf(r, "Draft opened — check it and press send yourself."));
  }
  if (command.startsWith("__share:")) {
    const r = await native("share", { text: command.slice(8) });
    return finish(saidOf(r, "Share sheet opened — pick where it goes."));
  }
  if (command.startsWith("__deletenote:")) {
    deleteNote(command.slice(13));
    return finish("Note deleted.", "delete");
  }
  if (command === "__forgetall:") {
    listFacts().forEach((f) => deleteFact(f.id));
    memoryCommand("delete all my memories");
    return finish("Done. I've forgotten everything you asked me to remember.", "delete");
  }
  if (command.startsWith("__forget:")) {
    const query = command.slice(9);
    searchFacts(query).forEach((f) => deleteFact(f.id));
    memoryCommand(`forget ${query}`);
    return finish("Forgotten.", "delete");
  }
  if (command.startsWith("__weather:")) {
    try { return finish(await fetchWeatherText(command.slice(10)), "search"); }
    catch { return finish("I couldn't refresh the weather just now — the cached copy above is still the latest I have.", "search"); }
  }
  const route = parseOfflineRoute(command);
  if (route) {
    const result = await runRoute(route, command);
    if (result) return result;
  }
  return finish("I couldn't do that one after all.");
}

/**
 * The router entry point, checked before the model. Null = not an offline
 * command; the sentence carries on to instant replies / Pilot / the brain.
 */
export async function executeOfflineCommand(
  raw: string,
  opts: { linked?: boolean } = {},
): Promise<OfflineResult | null> {
  const text = clean(raw);
  if (!text) return null;
  // Guest mode: public info only; personal/business actions refused.
  if (guestMode()) {
    const policy = voicePolicy(text, {
      enrolled: !!loadVoiceId(), score: null, threshold: loadVoiceId()?.threshold ?? 0.75, guest: true,
    });
    if (!policy.allowed) {
      audit("local", "offline:guest-refused", false);
      return { handled: true, reply: `Sorry — ${policy.reason}` };
    }
  }
  const lower = text.toLowerCase().replace(/[.!?]+$/, "");

  // 1. A pending approval / clarification / awaiting answer comes first.
  const pending = readJson<Pending | null>(PENDING_KEY, null);
  if (pending && Date.now() - pending.at <= 5 * 60_000) {
    if (pending.kind === "approve" && /^(yes|yeah|yep|ok|okay|go ahead|do it|approve|confirmed?)$/.test(lower)) {
      setPending(null);
      return runApproved(pending.command ?? "");
    }
    if (/^(no|nope|cancel|stop|never mind|forget it)$/.test(lower)) {
      setPending(null);
      audit("local", "offline:cancelled by user", false);
      return { handled: true, reply: "Cancelled — nothing was sent, shared or deleted." };
    }
    if (pending.kind === "clarify" && pending.options?.length) {
      const byNumber = lower.match(/^(?:option\s*)?([1-9])$/);
      const chosen = byNumber
        ? pending.options[Number(byNumber[1]) - 1]
        : pending.options.find((o) => normalisePhrase(o.label) === normalisePhrase(text)
          || normalisePhrase(o.command) === normalisePhrase(text));
      if (chosen) {
        setPending(null);
        // Confirming a clarification teaches the phrasing for next time.
        if (pending.phrase && normalisePhrase(pending.phrase) !== normalisePhrase(chosen.command))
          learnPhrase(pending.phrase, chosen.command);
        const route = parseOfflineRoute(chosen.command);
        if (route) return runRoute(route, chosen.command);
      }
    }
    if (pending.kind === "awaiting" && pending.awaiting) {
      setPending(null);
      const route: OfflineRoute = {
        kind: "command", action: pending.awaiting.action, confidence: 1,
        label: pending.label, to: pending.awaiting.to, text: text.slice(0, 500),
      };
      return runRoute(route, text);
    }
  } else if (pending) setPending(null);

  // 2. Correction: "no, I meant torch off" teaches the last phrase.
  const correction = text.match(/^(?:no,?\s*)?(?:i meant|i mean|actually)\s+(.{2,120})$/i);
  if (correction) {
    const last = readJson<{ phrase: string; at: number } | null>(LAST_KEY, null);
    const route = parseOfflineRoute(correction[1]);
    if (route && route.kind === "command") {
      if (last && Date.now() - last.at < 10 * 60_000) learnPhrase(last.phrase, correction[1]);
      const result = await runRoute(route, correction[1]);
      if (result) return { handled: true, reply: `Got it — learned that phrasing. ${result.reply}` };
    }
  }

  // 3. Linked to the PC: phone hardware commands stay with the PC unless
  //    Ahmad says "on my phone" (existing behaviour, kept).
  const route = parseOfflineRoute(text);
  if (!route) return null;
  if (opts.linked && !/\bon (my|the) phone\b/i.test(text)
    && !["teach", "refuse", "note-add", "note-list", "note-search", "remember", "recall"].includes(route.action))
    return null;
  return runRoute(route, text.replace(/\s+on (my|the) phone$/i, ""));
}
