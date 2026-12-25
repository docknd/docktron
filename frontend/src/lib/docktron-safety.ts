// Docktron safety centre (Phase 1 foundation).
// Connection modes: online on Ahmad's conditions, never silent.
// Offline = nothing leaves the phone. Ask-first (default) = approve every
// online action. Online = allowed, but send/buy/post/delete always ask.
export type ConnectionMode = "offline" | "ask-first" | "online";
export type ActionKind =
  | "search" | "browse" | "cloud-model" | "pilot"
  | "send" | "buy" | "post" | "delete" | "local";

export interface AuditEntry {
  at: string; action: ActionKind; detail: string; allowed: boolean; mode: ConnectionMode;
}

const ALWAYS_ASK: ActionKind[] = ["send", "buy", "post", "delete"];
const ONLINE_ACTIONS: ActionKind[] = ["search", "browse", "cloud-model", "pilot", ...ALWAYS_ASK];

// Apps Pilot must never operate, whatever the mode.
const BLOCKED_APP_HINTS = [
  "bank", "pay", "wallet", "password", "authenticator", "monzo", "revolut",
  "barclays", "hsbc", "lloyds", "natwest", "santander", "halifax", "nationwide",
];

export function isBlockedApp(packageOrName: string): boolean {
  const s = packageOrName.toLowerCase();
  return BLOCKED_APP_HINTS.some((h) => s.includes(h));
}

export function decision(
  mode: ConnectionMode, action: ActionKind,
): "allow" | "ask" | "deny" {
  if (action === "local") return "allow";
  if (mode === "offline" && ONLINE_ACTIONS.includes(action)) return "deny";
  if (ALWAYS_ASK.includes(action)) return "ask";
  if (mode === "ask-first") return "ask";
  return "allow";
}

// Scrub secrets before any text leaves the phone.
export function scrubSecrets(text: string): string {
  return text
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[card]")
    .replace(/\b\d{6}\b/g, "[code]")
    .replace(/(password|pin|otp|secret|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[hidden]");
}

const MODE_KEY = "docktron.connectionMode";
const AUDIT_KEY = "docktron.auditLog";
const NAME_KEY = "docktron.assistantName";

export function getMode(): ConnectionMode {
  const v = localStorage.getItem(MODE_KEY);
  return v === "offline" || v === "online" ? v : "ask-first";
}
export function setMode(m: ConnectionMode): void {
  localStorage.setItem(MODE_KEY, m);
}
export function getAssistantName(): string {
  return localStorage.getItem(NAME_KEY) || "Docktron";
}
export function setAssistantName(name: string): void {
  localStorage.setItem(NAME_KEY, name.trim() || "Docktron");
}
export function audit(action: ActionKind, detail: string, allowed: boolean): void {
  const log: AuditEntry[] = JSON.parse(localStorage.getItem(AUDIT_KEY) || "[]");
  log.push({ at: new Date().toISOString(), action, detail: scrubSecrets(detail), allowed, mode: getMode() });
  localStorage.setItem(AUDIT_KEY, JSON.stringify(log.slice(-500)));
}
export function getAuditLog(): AuditEntry[] {
  return JSON.parse(localStorage.getItem(AUDIT_KEY) || "[]");
}
export function clearAuditLog(): void {
  localStorage.removeItem(AUDIT_KEY);
}
