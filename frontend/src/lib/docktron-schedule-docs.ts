// Docktron scheduled work + document generation + spaces (Phase 3).
// Scheduling honest limit: no server = no push. Jobs run when the app opens
// or on inexact background checks (≥15 min); exact reminders belong to the
// clock/calendar, so Docktron can hand them over as .ics.
// Docs honest limit: generated locally with no heavy deps — Markdown, HTML
// (opens in Word), CSV (opens in Sheets/Excel), slide HTML, .ics, and PDF
// via the system print sheet. Faithful editing of arbitrary DOCX is not
// promised; Docktron creates a new version instead.
import { audit } from "./docktron-safety";
import { parseInstant } from "./docktron-instant";

export interface ScheduledJob {
  id: string; name: string; kind: "brief" | "reminder" | "check";
  time: string; days: number[]; // 0=Sun..6=Sat, empty = every day
  payload: string; enabled: boolean; lastRun: string;
}
export interface Space {
  id: string; name: string; purpose: string; steps: string[]; createdAt: string;
}

const JOBS_KEY = "docktron.scheduledJobs";
const SPACES_KEY = "docktron.spaces";

export function listJobs(): ScheduledJob[] {
  try { return JSON.parse(localStorage.getItem(JOBS_KEY) || "[]") as ScheduledJob[]; } catch { return []; }
}
function saveJobs(j: ScheduledJob[]): void { localStorage.setItem(JOBS_KEY, JSON.stringify(j)); }
export function addJob(name: string, kind: ScheduledJob["kind"], time: string, payload: string, days: number[] = []): ScheduledJob {
  const job: ScheduledJob = {
    id: crypto.randomUUID(), name: name.trim() || "Job", kind, time,
    days, payload, enabled: true, lastRun: "",
  };
  saveJobs([...listJobs(), job]);
  return job;
}
export function removeJob(id: string): void { saveJobs(listJobs().filter((j) => j.id !== id)); }
export function dueJobs(now = new Date()): ScheduledJob[] {
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const today = now.toISOString().slice(0, 10);
  return listJobs().filter((j) =>
    j.enabled && j.time <= hhmm && !j.lastRun.startsWith(today) &&
    (j.days.length === 0 || j.days.includes(now.getDay())));
}
export function runJob(id: string): string {
  const jobs = listJobs();
  const job = jobs.find((j) => j.id === id);
  if (!job) return "Job not found.";
  job.lastRun = new Date().toISOString();
  saveJobs(jobs);
  audit("local", `scheduled ${job.kind} ${job.name}`, true);
  if (job.kind === "reminder") return `Reminder: ${job.payload}`;
  if (job.kind === "brief") return `Brief ready to compose: ${job.payload || "weather, calendar, notifications, news"}. Ask in chat or open Life admin.`;
  const r = parseInstant(job.payload);
  return r.handled ? r.reply : `Check noted: ${job.payload} (needs chat/model to evaluate).`;
}

// -------------------------------------------------------------------- docs
export function markdownDoc(title: string, body: string): string {
  return `# ${title}\n\n${body}\n\n---\nMade with Docktron on ${new Date().toISOString().slice(0, 10)}.\n`;
}
export function htmlDoc(title: string, body: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = body.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><h1>${esc(title)}</h1>${paragraphs}</body></html>`;
}
export function csvSheet(rows: string[][]): string {
  const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return rows.map((r) => r.map(cell).join(",")).join("\n");
}
export function slidesHtml(title: string, slides: string[]): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const sections = slides.map((s, i) => `<section><h2>${i === 0 ? esc(title) : `Slide ${i + 1}`}</h2><p>${esc(s)}</p></section>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>section{min-height:90vh;padding:2rem;font-family:sans-serif;border-bottom:2px solid #ccc}</style></head><body>${sections}</body></html>`;
}
export function icsEvent(title: string, start: Date, minutes: number, description = ""): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const end = new Date(start.getTime() + minutes * 60000);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Docktron//EN", "BEGIN:VEVENT",
    `UID:${crypto.randomUUID()}@docktron`, `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
    `SUMMARY:${title.replace(/\n/g, " ")}`, `DESCRIPTION:${description.replace(/\n/g, "\\n")}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
}
/** PDF via the system print sheet (user picks “Save as PDF”). */
export function printAsPdf(title: string, body: string): void {
  const w = window.open("", "_blank");
  if (!w) throw new Error("Pop-up blocked — allow it to print/save PDF.");
  w.document.write(htmlDoc(title, body));
  w.document.close();
  w.focus();
  w.print();
}

// ------------------------------------------------------------------ spaces
export function listSpaces(): Space[] {
  try { return JSON.parse(localStorage.getItem(SPACES_KEY) || "[]") as Space[]; } catch { return []; }
}
export function addSpace(name: string, purpose: string, steps: string[]): Space {
  const space: Space = {
    id: crypto.randomUUID(), name: name.trim() || "Space", purpose,
    steps: steps.map((s) => s.trim()).filter(Boolean).slice(0, 20),
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(SPACES_KEY, JSON.stringify([...listSpaces(), space]));
  return space;
}
export function removeSpace(id: string): void {
  localStorage.setItem(SPACES_KEY, JSON.stringify(listSpaces().filter((s) => s.id !== id)));
}
/** A space is a saved custom tool: deterministic steps + a purpose prompt. */
export function runSpace(id: string): string[] {
  const space = listSpaces().find((s) => s.id === id);
  if (!space) return ["Space not found."];
  audit("local", `space ${space.name}`, true);
  return space.steps.map((step) => {
    const r = parseInstant(step);
    return r.handled ? `${step} → ${r.reply}` : `${step} → ask in chat (purpose: ${space.purpose})`;
  });
}
