// Docktron life admin (Phase 5): goals, negotiation limits, price tracking,
// jobs (BYOK), tutor, news, podcast briefings. Guardrails throughout:
// Docktron prepares and drafts; the human sends/applies/buys. No auto-apply,
// no silent purchases, negotiation never exceeds your stated limit.
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";
import { fetchPageText, gate } from "./docktron-browser";

export interface Goal { id: string; title: string; target: string; progress: number; createdAt: string; done: boolean }
export interface Negotiation {
  id: string; item: string; askingPrice: number; maxPrice: number;
  walkAway: string; notes: string; status: "draft" | "sent-by-you" | "agreed" | "walked-away";
}
export interface PriceWatch {
  id: string; name: string; url: string; targetPrice: number;
  history: { at: string; price: number }[];
}
export interface JobResult { title: string; company: string; location: string; salary: string; url: string }
export interface QuizQuestion { question: string; answer: string }

const GOALS_KEY = "docktron.goals";
const NEG_KEY = "docktron.negotiations";
const PRICE_KEY = "docktron.priceWatches";
const JOBS_KEY = "docktron.jobKeys";

function load<T>(key: string): T[] {
  try { return JSON.parse(localStorage.getItem(key) || "[]") as T[]; } catch { return []; }
}
function save<T>(key: string, value: T[]): void { localStorage.setItem(key, JSON.stringify(value)); }

// ------------------------------------------------------------------- goals
export function listGoals(): Goal[] { return load<Goal>(GOALS_KEY); }
export function addGoal(title: string, target: string): Goal {
  const goal: Goal = { id: crypto.randomUUID(), title: title.trim(), target, progress: 0, createdAt: new Date().toISOString(), done: false };
  save(GOALS_KEY, [...listGoals(), goal]);
  return goal;
}
export function setGoalProgress(id: string, progress: number): void {
  save(GOALS_KEY, listGoals().map((g) => g.id === id
    ? { ...g, progress: Math.min(100, Math.max(0, progress)), done: progress >= 100 } : g));
}
export function removeGoal(id: string): void { save(GOALS_KEY, listGoals().filter((g) => g.id !== id)); }

// ------------------------------------------------------------- negotiation
export function listNegotiations(): Negotiation[] { return load<Negotiation>(NEG_KEY); }
export function addNegotiation(item: string, askingPrice: number, maxPrice: number, walkAway: string): Negotiation {
  if (maxPrice <= 0) throw new Error("Set a maximum price — Docktron will not negotiate without a limit.");
  const n: Negotiation = {
    id: crypto.randomUUID(), item, askingPrice, maxPrice, walkAway,
    notes: "", status: "draft",
  };
  save(NEG_KEY, [...listNegotiations(), n]);
  return n;
}
/** Suggested offer ladder, never above maxPrice. Draft only — you send it. */
export function offerLadder(n: Negotiation): number[] {
  const start = Math.min(n.maxPrice, Math.round(n.askingPrice * 0.8));
  const mid = Math.min(n.maxPrice, Math.round((start + n.maxPrice) / 2));
  return [...new Set([start, mid, n.maxPrice])].filter((x) => x > 0);
}
export function draftOffer(n: Negotiation, offer: number): string {
  if (offer > n.maxPrice) throw new Error(`£${offer} is above your £${n.maxPrice} limit. Docktron will not draft that.`);
  audit("local", `negotiation draft ${n.item} £${offer}`, true);
  return `Hi, thanks for listing the ${n.item}. Would you accept £${offer}? I can collect/pay promptly. If not, what's your best price? (Walk-away note for you: ${n.walkAway})`;
}
export function setNegotiationStatus(id: string, status: Negotiation["status"]): void {
  save(NEG_KEY, listNegotiations().map((n) => (n.id === id ? { ...n, status } : n)));
}

// ------------------------------------------------------------ price tracking
export function listPriceWatches(): PriceWatch[] { return load<PriceWatch>(PRICE_KEY); }
export function addPriceWatch(name: string, url: string, targetPrice: number): PriceWatch {
  const w: PriceWatch = { id: crypto.randomUUID(), name, url, targetPrice, history: [] };
  save(PRICE_KEY, [...listPriceWatches(), w]);
  return w;
}
export function removePriceWatch(id: string): void { save(PRICE_KEY, listPriceWatches().filter((w) => w.id !== id)); }
/** First £ price in page text. Honest limit: JS-rendered prices may be missed. */
export function extractPrice(text: string): number | null {
  const m = text.match(/£\s?([\d,]+(?:\.\d{2})?)/);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}
export async function checkPrice(id: string, confirmed: boolean): Promise<PriceWatch> {
  const watches = listPriceWatches();
  const watch = watches.find((w) => w.id === id);
  if (!watch) throw new Error("Price watch not found.");
  const text = await fetchPageText(watch.url, confirmed);
  const price = extractPrice(text);
  if (price == null) throw new Error("No £ price found in the readable page text (it may be JS-rendered).");
  watch.history = [...watch.history, { at: new Date().toISOString(), price }].slice(-50);
  save(PRICE_KEY, watches);
  audit("browse", `price check ${watch.name} £${price}`, true);
  return watch;
}
export function priceVerdict(w: PriceWatch): string {
  const last = w.history[w.history.length - 1];
  if (!last) return "not checked yet";
  return last.price <= w.targetPrice
    ? `£${last.price} — at/under your £${w.targetPrice} target. Re-verify at checkout; you buy, Docktron doesn't.`
    : `£${last.price} — above your £${w.targetPrice} target.`;
}

// -------------------------------------------------------------------- jobs
export function setJobKey(provider: "reed" | "adzuna", key: string): void {
  let all: Record<string, string> = {};
  try { all = JSON.parse(localStorage.getItem(JOBS_KEY) || "{}") as Record<string, string>; } catch { all = {}; }
  if (key.trim()) all[provider] = key.trim(); else delete all[provider];
  localStorage.setItem(JOBS_KEY, JSON.stringify(all));
}
function jobKey(provider: "reed" | "adzuna"): string {
  try { return (JSON.parse(localStorage.getItem(JOBS_KEY) || "{}") as Record<string, string>)[provider] ?? ""; } catch { return ""; }
}
/** Reed (UK) job search with your free API key. You apply; never auto-apply. */
export async function searchJobsReed(keywords: string, location: string, confirmed: boolean): Promise<JobResult[]> {
  const blocked = gate("search", confirmed);
  if (blocked) throw new Error(blocked);
  const key = jobKey("reed");
  if (!key) throw new Error("Add your free Reed API key first (reed.co.uk/developers).");
  audit("search", `reed jobs ${scrubSecrets(keywords)}`, true);
  const url = `https://www.reed.co.uk/api/1.0/search?keywords=${encodeURIComponent(keywords)}&locationName=${encodeURIComponent(location)}&resultsToTake=15`;
  const r = await fetch(url, { headers: { Authorization: `Basic ${btoa(key + ":")}` } });
  if (!r.ok) throw new Error(`Reed said ${r.status}. Check the key.`);
  const data = (await r.json()) as { results?: { jobTitle: string; employerName: string; locationName: string; minimumSalary?: number; maximumSalary?: number; jobUrl: string }[] };
  return (data.results ?? []).map((j) => ({
    title: j.jobTitle, company: j.employerName, location: j.locationName,
    salary: j.minimumSalary ? `£${j.minimumSalary}–£${j.maximumSalary ?? j.minimumSalary}` : "not stated",
    url: j.jobUrl,
  }));
}
/** CV tailoring guardrail: flag invented-looking claims, never add credentials. */
export function cvCheck(original: string, tailored: string): string[] {
  const warnings: string[] = [];
  const years = (s: string) => [...s.matchAll(/(\d+)\+?\s*years?/gi)].map((m) => Number(m[1]));
  const maxOriginal = Math.max(0, ...years(original));
  if (Math.max(0, ...years(tailored)) > maxOriginal) warnings.push("Tailored CV claims more years than your original — check this is true.");
  for (const word of ["degree", "certified", "licence", "license", "qualified"]) {
    if (tailored.toLowerCase().includes(word) && !original.toLowerCase().includes(word)) {
      warnings.push(`Tailored CV mentions “${word}” but your original doesn't — only keep it if it's true.`);
    }
  }
  return warnings;
}

// ------------------------------------------------------------------- tutor
/** Cloze quiz from your own text: blanks key terms, answers kept separately. */
export function makeQuiz(text: string, count = 5): QuizQuestion[] {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.split(" ").length >= 6);
  const questions: QuizQuestion[] = [];
  for (const sentence of sentences) {
    if (questions.length >= count) break;
    const words = sentence.match(/[\p{L}]{6,}/gu) ?? [];
    if (!words.length) continue;
    const answer = words.sort((a, b) => b.length - a.length)[0] ?? ""; if (!answer) continue;
    questions.push({ question: sentence.replace(answer, "_____"), answer });
  }
  return questions;
}
export function scoreQuiz(questions: QuizQuestion[], answers: string[]): { correct: number; total: number } {
  const correct = questions.filter((q, i) => (answers[i] ?? "").trim().toLowerCase() === q.answer.toLowerCase()).length;
  return { correct, total: questions.length };
}

// -------------------------------------------------------------------- news
export interface NewsItem { title: string; link: string; summary: string }
export function parseRss(xml: string): NewsItem[] {
  const tag = (block: string, name: string) => {
    const m = block.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${name}>`, "i"));
    return (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").trim();
  };
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 15).map((m) => ({
    title: tag(m[1], "title"),
    link: tag(m[1], "link"),
    summary: tag(m[1], "description").slice(0, 240),
  })).filter((n) => n.title);
}
export async function fetchNews(feedUrl: string, confirmed: boolean): Promise<NewsItem[]> {
  const blocked = gate("browse", confirmed);
  if (blocked) throw new Error(blocked);
  audit("browse", `news ${new URL(feedUrl).hostname}`, true);
  const r = await fetch(feedUrl);
  if (!r.ok) throw new Error(`Feed said ${r.status}.`);
  return parseRss(await r.text());
}

// ----------------------------------------------------------------- podcast
/** Audio-briefing script from sections; spoken with on-phone TTS. No voice cloning. */
export function podcastScript(title: string, sections: { heading: string; body: string }[]): string[] {
  const lines = [`${title}. Your Docktron briefing for ${new Date().toLocaleDateString("en-GB")}.`];
  sections.forEach((s) => { lines.push(s.heading + "."); lines.push(s.body); });
  lines.push("That's your briefing. Have a good day.");
  return lines.filter((l) => l.trim().length > 1);
}
export function modeAllowsOnline(): boolean {
  return decision(getMode(), "browse") !== "deny";
}
