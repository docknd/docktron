// Docktron routines + notification triage rules (Phase 2).
// Routines are deterministic step lists (instant commands / reminders), not
// free-form model actions — safer and repeatable. Teach-a-task recordings
// from Pilot (Lessons.kt) can be referenced by name as a step.
// Honest limit: while the app is closed Android only guarantees inexact
// ≥15-minute background checks; exact times belong to the clock/calendar.
import { audit } from "./docktron-safety";
import { parseInstant } from "./docktron-instant";

export interface Routine {
  id: string; name: string; steps: string[];
  trigger: { kind: "manual" | "daily"; time: string }; // time = "HH:MM" for daily
  enabled: boolean; lastRun: string;
}
export interface TriageRule { id: string; appContains: string; action: "surface" | "digest" | "mute"; }
export interface TriagedNotification { app: string; title: string; text: string; at: string; bucket: "surface" | "digest" | "mute" }

const ROUTINES_KEY = "docktron.routines";
const TRIAGE_KEY = "docktron.triageRules";

export function listRoutines(): Routine[] {
  try { return JSON.parse(localStorage.getItem(ROUTINES_KEY) || "[]") as Routine[]; } catch { return []; }
}
function saveRoutines(r: Routine[]): void { localStorage.setItem(ROUTINES_KEY, JSON.stringify(r)); }
export function addRoutine(name: string, steps: string[], time = ""): Routine {
  const routine: Routine = {
    id: crypto.randomUUID(), name: name.trim() || "Routine",
    steps: steps.map((s) => s.trim()).filter(Boolean).slice(0, 20),
    trigger: time ? { kind: "daily", time } : { kind: "manual", time: "" },
    enabled: true, lastRun: "",
  };
  saveRoutines([...listRoutines(), routine]);
  return routine;
}
export function removeRoutine(id: string): void { saveRoutines(listRoutines().filter((r) => r.id !== id)); }
export function setRoutineEnabled(id: string, enabled: boolean): void {
  saveRoutines(listRoutines().map((r) => (r.id === id ? { ...r, enabled } : r)));
}

/** Run steps through the instant-command grammar; unknown steps are reported, never improvised. */
export function runRoutine(id: string): string[] {
  const routines = listRoutines();
  const routine = routines.find((r) => r.id === id);
  if (!routine) return ["Routine not found."];
  const out = routine.steps.map((step) => {
    const r = parseInstant(step);
    return r.handled ? `${step} → ${r.reply}` : `${step} → skipped (not a deterministic step; ask in chat instead)`;
  });
  routine.lastRun = new Date().toISOString();
  saveRoutines(routines);
  audit("local", `routine ${routine.name}`, true);
  return out;
}

/** Daily routines due at `now` that have not run today. Caller runs + notifies. */
export function dueRoutines(now = new Date()): Routine[] {
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const today = now.toISOString().slice(0, 10);
  return listRoutines().filter(
    (r) => r.enabled && r.trigger.kind === "daily" && r.trigger.time <= hhmm && !r.lastRun.startsWith(today),
  );
}

// ---------------------------------------------------------- triage rules
export function listTriageRules(): TriageRule[] {
  try { return JSON.parse(localStorage.getItem(TRIAGE_KEY) || "[]") as TriageRule[]; } catch { return []; }
}
export function addTriageRule(appContains: string, action: TriageRule["action"]): TriageRule {
  const rule: TriageRule = { id: crypto.randomUUID(), appContains: appContains.toLowerCase(), action };
  localStorage.setItem(TRIAGE_KEY, JSON.stringify([...listTriageRules(), rule]));
  return rule;
}
export function removeTriageRule(id: string): void {
  localStorage.setItem(TRIAGE_KEY, JSON.stringify(listTriageRules().filter((r) => r.id !== id)));
}
const URGENT = /\b(urgent|asap|emergency|fraud|security alert|delivery|arriving|otp|code)\b/i;
/** Bucket one notification. OTPs/codes are never surfaced with their digits. */
export function triage(app: string, title: string, text: string, at = new Date().toISOString()): TriagedNotification {
  const rule = listTriageRules().find((r) => app.toLowerCase().includes(r.appContains));
  const bucket = rule?.action ?? (URGENT.test(`${title} ${text}`) ? "surface" : "digest");
  const safeText = text.replace(/\b\d{4,8}\b/g, "[code]");
  return { app, title, text: safeText, at, bucket };
}
