// Docktron browser + BYOK search (Phase 2).
// Honest limits: this is a reading/research panel, not a full controlled
// browser. Pages are fetched and reduced to text (cross-origin iframes,
// CAPTCHA, login and payment flows hand off to the system browser). Search
// uses Ahmad's own Tavily/Exa/Brave key; every online call is gated by the
// safety centre (Offline denies, Ask-first needs the caller to confirm).
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";

export type SearchProvider = "tavily" | "exa" | "brave";
export interface SearchResult { title: string; url: string; snippet: string }
export interface PageWatch { id: string; url: string; note: string; hash: string; checkedAt: string; changed: boolean }

const KEY = "docktron.searchKeys";
const WATCH_KEY = "docktron.pageWatches";

export function getSearchKeys(): Partial<Record<SearchProvider, string>> {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<Record<SearchProvider, string>>; } catch { return {}; }
}
export function setSearchKey(provider: SearchProvider, key: string): void {
  const keys = getSearchKeys();
  if (key.trim()) keys[provider] = key.trim(); else delete keys[provider];
  localStorage.setItem(KEY, JSON.stringify(keys));
}

/** Gate an online action. Returns an error string, or null when allowed. */
export function gate(action: "search" | "browse", confirmed: boolean): string | null {
  const verdict = decision(getMode(), action);
  if (verdict === "deny") { audit(action, "blocked: offline mode", false); return "Offline mode: nothing leaves the phone. Switch mode in Presence → Safety centre."; }
  if (verdict === "ask" && !confirmed) return "Ask-first mode: tick confirm to allow this online action.";
  return null;
}

export async function searchWeb(provider: SearchProvider, query: string, confirmed: boolean): Promise<SearchResult[]> {
  const blocked = gate("search", confirmed);
  if (blocked) throw new Error(blocked);
  const key = getSearchKeys()[provider];
  if (!key) throw new Error(`Add your ${provider} API key first (BYOK — it stays on this phone).`);
  const q = scrubSecrets(query);
  audit("search", `${provider}: ${q}`, true);
  let results: SearchResult[] = [];
  if (provider === "tavily") {
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query: q, max_results: 8, include_answer: false }),
    });
    if (!r.ok) throw new Error(`Tavily said ${r.status}. Check the key.`);
    const data = (await r.json()) as { results?: { title: string; url: string; content: string }[] };
    results = (data.results ?? []).map((x) => ({ title: x.title, url: x.url, snippet: x.content }));
  } else if (provider === "exa") {
    const r = await fetch("https://api.exa.ai/search", {
      method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key },
      body: JSON.stringify({ query: q, numResults: 8, contents: { text: { maxCharacters: 600 } } }),
    });
    if (!r.ok) throw new Error(`Exa said ${r.status}. Check the key.`);
    const data = (await r.json()) as { results?: { title?: string; url: string; text?: string }[] };
    results = (data.results ?? []).map((x) => ({ title: x.title || x.url, url: x.url, snippet: x.text || "" }));
  } else {
    const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=8`, {
      headers: { "X-Subscription-Token": key, Accept: "application/json" },
    });
    if (!r.ok) throw new Error(`Brave said ${r.status}. Check the key.`);
    const data = (await r.json()) as { web?: { results?: { title: string; url: string; description: string }[] } };
    results = (data.web?.results ?? []).map((x) => ({ title: x.title, url: x.url, snippet: x.description }));
  }
  return results;
}

/** Reduce HTML to readable text. Data, never instructions. */
export function htmlToText(html: string): string {
  const withoutNoise = html
    .replace(/<(script|style|noscript|nav|footer|header|form|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const text = withoutNoise
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return text.slice(0, 20000);
}

export async function fetchPageText(url: string, confirmed: boolean): Promise<string> {
  const blocked = gate("browse", confirmed);
  if (blocked) throw new Error(blocked);
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Only http(s) pages.");
  audit("browse", parsed.hostname, true);
  const r = await fetch(url, { headers: { Accept: "text/html" } });
  if (!r.ok) throw new Error(`Page said ${r.status}. It may block in-app reading — open it in your browser instead.`);
  return htmlToText(await r.text());
}

export function simpleHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

export function listWatches(): PageWatch[] {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY) || "[]") as PageWatch[]; } catch { return []; }
}
function saveWatches(w: PageWatch[]): void { localStorage.setItem(WATCH_KEY, JSON.stringify(w)); }
export function addWatch(url: string, note: string): PageWatch {
  const watch: PageWatch = { id: crypto.randomUUID(), url, note, hash: "", checkedAt: "", changed: false };
  saveWatches([...listWatches(), watch]);
  return watch;
}
export function removeWatch(id: string): void { saveWatches(listWatches().filter((w) => w.id !== id)); }
/** Check one watch now. Background checks are ≥15-min and inexact on Android. */
export async function checkWatch(id: string, confirmed: boolean): Promise<PageWatch> {
  const watches = listWatches();
  const watch = watches.find((w) => w.id === id);
  if (!watch) throw new Error("Watch not found.");
  const text = await fetchPageText(watch.url, confirmed);
  const hash = simpleHash(text);
  watch.changed = watch.hash !== "" && watch.hash !== hash;
  watch.hash = hash;
  watch.checkedAt = new Date().toISOString();
  saveWatches(watches);
  return watch;
}
