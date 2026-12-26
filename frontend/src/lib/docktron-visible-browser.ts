// Visible browser (v0.4.1): chat intents, pending-task handoff, step/result
// store and the BROWSING / PAUSED / STOPPED badge. Pure helpers + localStorage
// only — the page itself is the native WebView placed inside the Browser tab
// (see AgentBrowserPanel + BrowserPlugin), never a hidden overlay.
import { audit, scrubSecrets } from "./docktron-safety";

export type BrowserBadge = "BROWSING" | "PAUSED" | "STOPPED" | "BROWSER READY";

export function browserBadge(s: {
  stopped?: boolean; paused?: boolean; visible?: boolean; running?: boolean;
} | null | undefined): BrowserBadge {
  if (s?.stopped) return "STOPPED";
  if (s?.paused) return "PAUSED";
  if (s?.visible || s?.running) return "BROWSING";
  return "BROWSER READY";
}

export interface BrowserIntent {
  kind: "search" | "open" | "task";
  /** What Ahmad asked, scrubbed of anything secret-looking. */
  task: string;
  /** Search words (kind=search) or the address to open (kind=open). */
  query?: string;
}

const SENSITIVE_TASK =
  /\b(bank|banking|password|passcode|otp|one[- ]time code|verification code|card number|cvv|cvc|pin code|log ?in to (my )?(bank|paypal|monzo|revolut)|pay (my|the) (bill|rent|card)|checkout and pay)\b/i;

/** Refusal for tasks Docktron must never automate, or null when fine. */
export function sensitiveTaskRefusal(text: string): string | null {
  if (!SENSITIVE_TASK.test(text)) return null;
  audit("browse", "refused sensitive browsing task from chat", false);
  return "I won't browse banking, payment, password or code pages for you — those stay yours to open and type yourself. I can search for public information instead.";
}

const DOMAIN = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)\b/i;

/**
 * Does this home-chat message ask Docktron to browse? Conservative on
 * purpose: explicit browse/search/open/check-price/fill wording only, so
 * ordinary chat still goes to the brain. Returns null for normal chat.
 */
export function parseBrowserIntent(raw: string): BrowserIntent | null {
  const text = scrubSecrets(raw.trim().replace(/\s+/g, " "));
  if (!text) return null;
  const lower = text.toLowerCase();

  const open = text.match(/^(?:please )?(?:open|go to|visit|browse to|take me to)\s+(.+)$/i);
  if (open) {
    const target = open[1].replace(/[?.!]+$/, "");
    const domain = target.match(DOMAIN);
    if (domain) return { kind: "open", task: text, query: domain[1] };
    if (/\b(website|site|page|browser)\b/.test(target) ||
        (target.split(" ").length >= 2 && !/^(the|my|a|an)\b/.test(target)))
      return { kind: "search", task: text, query: target.replace(/\b(website|site|page)\b/g, "").trim() || target };
    if (target.split(" ").length >= 5) return { kind: "task", task: text };
    return null; // "open the door" / "open settings" are not browsing
  }

  const search = text.match(
    /^(?:please )?(?:search(?: the web| online| for)?|google|look up|find online|browse for)\s+(.+)$/i,
  );
  if (search) return { kind: "search", task: text, query: search[1].replace(/[?.!]+$/, "") };

  if (/\b(check|compare|find|what(?:'s| is)) the (cheapest |best )?price\b/.test(lower) ||
      /\bhow much (is|does|for)\b.*\b(cost|online|at|on)\b/.test(lower) ||
      /\bprice (of|for|check)\b/.test(lower))
    return { kind: "task", task: text };

  if (/^(?:please )?(?:fill|complete)\b.*\b(form|application|fields?)\b/.test(lower) ||
      /\bon the (website|site|page)\b/.test(lower) ||
      /\b(browse|check online|look online|search online)\b/.test(lower))
    return { kind: "task", task: text };

  return null;
}

// ------------------------------------------------------- pending task handoff
export interface PendingBrowserTask { id: string; intent: BrowserIntent; at: string }
const PENDING_KEY = "docktron.browser.pendingTask";
export const BROWSER_TASK_EVENT = "docktron-browser-task";
export const BROWSER_RESULT_EVENT = "docktron-browser-result";

/** Queue a chat browsing task; the Browser tab picks it up and runs it visibly. */
export function queueBrowserTask(intent: BrowserIntent): PendingBrowserTask {
  const pending: PendingBrowserTask = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    intent, at: new Date().toISOString(),
  };
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(pending)); } catch { /* storage full */ }
  audit("browse", `chat task queued: ${intent.task.slice(0, 100)}`, true);
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(BROWSER_TASK_EVENT, { detail: pending }));
  return pending;
}

export function takePendingBrowserTask(): PendingBrowserTask | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_KEY);
    const pending = JSON.parse(raw) as PendingBrowserTask;
    // A stale queue (app restarted hours later) must not browse by surprise.
    if (Date.now() - Date.parse(pending.at) > 10 * 60 * 1000) return null;
    return pending;
  } catch { return null; }
}

// ------------------------------------------------------------ step/result log
export interface BrowserResult {
  id: string; task: string; answer: string; sources: string[]; at: string;
}
const STEPS_KEY = "docktron.browser.steps";
const RESULT_KEY = "docktron.browser.lastResult";

export function recordBrowserSteps(task: string, steps: string[]): void {
  try {
    localStorage.setItem(STEPS_KEY, JSON.stringify(
      { task: scrubSecrets(task), steps: steps.slice(-60).map(scrubSecrets), at: new Date().toISOString() }));
  } catch { /* ignore */ }
}
export function lastBrowserSteps(): { task: string; steps: string[] } | null {
  try { return JSON.parse(localStorage.getItem(STEPS_KEY) || "null"); } catch { return null; }
}

/** Save the finished answer so home chat can show it with its sources. */
export function recordBrowserResult(result: BrowserResult): void {
  const clean: BrowserResult = {
    ...result, task: scrubSecrets(result.task), answer: scrubSecrets(result.answer),
  };
  try { localStorage.setItem(RESULT_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  audit("browse", `task finished: ${clean.task.slice(0, 80)} (${clean.sources.length} sources)`, true);
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(BROWSER_RESULT_EVENT, { detail: clean }));
}
export function lastBrowserResult(): BrowserResult | null {
  try { return JSON.parse(localStorage.getItem(RESULT_KEY) || "null"); } catch { return null; }
}

/** Answer + numbered sources, exactly as shown back in home chat. */
export function resultForChat(r: BrowserResult): string {
  const sources = r.sources.length
    ? `\n\nSources:\n${r.sources.map((s, i) => `[${i + 1}] ${s}`).join("\n")}`
    : "";
  return `${r.answer}${sources}`;
}
