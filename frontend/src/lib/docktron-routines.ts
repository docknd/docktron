// Docktron routines + notification triage rules (Phase 2).
// Routines are deterministic step lists (instant commands / reminders), not
// free-form model actions — safer and repeatable. Teach-a-task recordings
// from Pilot (Lessons.kt) can be referenced by name as a step.
// Exact reminders (v0.3) go through the docktronextra native plugin's
// AlarmManager scheduling, so a daily/weekly routine can fire on time even
// with the app closed — subject to Android's exact-alarm permission, which
// exactAlarmStatus()/allowExactAlarms() surface honestly. Without the native
// plugin (browser) only the inexact dueRoutines() check below exists.
import { audit } from "./docktron-safety";
import { parseInstant } from "./docktron-instant";
import { EXTRA_PLUGIN, nativeInvoke } from "./docktron-native";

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

// ------------------------------------------------- exact native reminders
export type AlarmRepeat = "none" | "daily" | "weekly";

/**
 * Next local occurrence of "HH:MM" strictly after `from`. With `weekday`
 * (0 = Sunday … 6 = Saturday) the occurrence is weekly on that day;
 * otherwise daily. Pure — DST is handled by local Date construction.
 */
export function nextOccurrence(time: string, opts: { weekday?: number; from?: Date } = {}): Date {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!m) throw new Error(`Time must be HH:MM (24-hour), got "${time}".`);
  const from = opts.from ?? new Date();
  const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate(), Number(m[1]), Number(m[2]), 0, 0);
  if (opts.weekday === undefined) {
    if (candidate.getTime() <= from.getTime()) candidate.setDate(candidate.getDate() + 1);
    return candidate;
  }
  if (!Number.isInteger(opts.weekday) || opts.weekday < 0 || opts.weekday > 6) {
    throw new Error(`Weekday must be 0 (Sunday) to 6 (Saturday), got ${opts.weekday}.`);
  }
  let addDays = (opts.weekday - candidate.getDay() + 7) % 7;
  if (addDays === 0 && candidate.getTime() <= from.getTime()) addDays = 7;
  candidate.setDate(candidate.getDate() + addDays);
  return candidate;
}

/** Next occurrence for a routine's trigger; null for manual routines. */
export function nextRoutineOccurrence(
  routine: Routine, opts: { weekday?: number; from?: Date } = {},
): Date | null {
  if (routine.trigger.kind !== "daily" || !routine.trigger.time) return null;
  return nextOccurrence(routine.trigger.time, opts);
}

export interface ExactAlarmStatus {
  /** null = native plugin unavailable (browser), so exactness is unknown. */
  exactAllowed: boolean | null;
}

/** Whether Android currently permits exact alarms for Docktron. */
export async function exactAlarmStatus(): Promise<ExactAlarmStatus> {
  try {
    const r = await nativeInvoke<{ exactAllowed?: boolean }>(`${EXTRA_PLUGIN}|alarmStatus`);
    return { exactAllowed: typeof r?.exactAllowed === "boolean" ? r.exactAllowed : null };
  } catch {
    return { exactAllowed: null };
  }
}

/** Open Android's "Alarms & reminders" permission screen (native only). */
export async function allowExactAlarms(): Promise<void> {
  await nativeInvoke(`${EXTRA_PLUGIN}|alarmAllow`);
  audit("local", "exact alarm permission requested", true);
}

export interface ScheduledReminder {
  id: string;
  atMillis: number;
  repeat: AlarmRepeat;
  /** Exact-alarm permission at schedule time; false = Android may defer it. */
  exactAllowed: boolean | null;
}

/**
 * Schedule a routine as an exact native reminder. Daily by default; pass
 * `weekday` for weekly, or `at` for a one-off at a specific instant.
 * Throws when the routine has no time or the native plugin is unavailable —
 * callers should show that, not pretend a reminder exists.
 */
export async function scheduleExactReminder(
  routine: Routine,
  opts: { body?: string; weekday?: number; at?: Date; from?: Date } = {},
): Promise<ScheduledReminder> {
  let at: Date;
  let repeat: AlarmRepeat;
  if (opts.at) {
    at = opts.at;
    repeat = "none";
  } else {
    const next = nextRoutineOccurrence(routine, { weekday: opts.weekday, from: opts.from });
    if (!next) throw new Error(`"${routine.name}" is a manual routine — give it a daily time before scheduling a reminder.`);
    at = next;
    repeat = opts.weekday === undefined ? "daily" : "weekly";
  }
  const body = (opts.body ?? routine.steps.join(" · ")).slice(0, 240) || routine.name;
  await nativeInvoke(`${EXTRA_PLUGIN}|alarmSchedule`, {
    id: routine.id,
    title: routine.name,
    body,
    atMillis: at.getTime(),
    repeat,
  });
  const { exactAllowed } = await exactAlarmStatus();
  audit("local", `exact reminder ${routine.name} ${repeat} ${at.toISOString()} exact=${exactAllowed}`, true);
  return { id: routine.id, atMillis: at.getTime(), repeat, exactAllowed };
}

/** Cancel a routine's native reminder. Safe when none was scheduled. */
export async function cancelExactReminder(id: string): Promise<void> {
  await nativeInvoke(`${EXTRA_PLUGIN}|alarmCancel`, { id });
  audit("local", `exact reminder cancelled ${id}`, true);
}
