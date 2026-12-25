// Docktron connectors (Phase 3). Phone-only, BYO credentials, governed:
// reads are logged, writes need approval of the exact payload, destructive
// actions always ask. Honest limits are stated per connector — e.g. Gmail
// reading for a public app needs Google verification + CASA, so Docktron
// does send/draft hand-off and BYO-OAuth-client only; Spotify voice control
// is prohibited by Spotify, so it is a deep-link hand-off.
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";

export interface ConnectorDef {
  id: string; name: string; kind: "pat" | "oauth" | "token" | "intent" | "mcp";
  summary: string; limit: string;
}
export const CONNECTORS: ConnectorDef[] = [
  { id: "calendar", name: "Calendar", kind: "intent", summary: "Add events via Android calendar / .ics hand-off.", limit: "Reading your calendar needs the calendar permission flow; events are created in your calendar app." },
  { id: "github", name: "GitHub", kind: "pat", summary: "Fine-grained PAT: read repos/issues/PRs, prepare branches. Never auto-merge.", limit: "Push/PR always needs your approval; fine-grained PATs cannot call the Checks API." },
  { id: "drive", name: "Google Drive (drive.file)", kind: "oauth", summary: "Only files Docktron created or you picked.", limit: "Full-Drive access is a restricted scope — Docktron will not request it." },
  { id: "gmail", name: "Gmail send/draft", kind: "intent", summary: "Compose hand-off to Gmail with exact-payload approval.", limit: "Reading Gmail needs BYO OAuth client (public reading = verification + annual CASA). No silent sending, ever." },
  { id: "homeassistant", name: "Home Assistant", kind: "token", summary: "REST + long-lived token: read states, toggle with approval.", limit: "Locks/cameras/alarms always confirm. Your HA must be reachable from the phone." },
  { id: "maps", name: "Maps", kind: "intent", summary: "geo: hand-off to your maps app.", limit: "Places search needs a billed BYOK key; directions live in the maps app." },
  { id: "mcp", name: "Remote MCP servers", kind: "mcp", summary: "Streamable HTTP MCP with per-tool allowlist, read-only by default.", limit: "No stdio servers on Android. Tool output is untrusted data." },
];

const TOKENS_KEY = "docktron.connectorTokens";
export function getToken(id: string): string {
  try { return (JSON.parse(localStorage.getItem(TOKENS_KEY) || "{}") as Record<string, string>)[id] ?? ""; } catch { return ""; }
}
export function setToken(id: string, token: string): void {
  let all: Record<string, string> = {};
  try { all = JSON.parse(localStorage.getItem(TOKENS_KEY) || "{}") as Record<string, string>; } catch { all = {}; }
  if (token.trim()) all[id] = token.trim(); else delete all[id];
  localStorage.setItem(TOKENS_KEY, JSON.stringify(all));
}
export function connectorStatus(id: string): "connected" | "not set up" | "hand-off" {
  const def = CONNECTORS.find((c) => c.id === id);
  if (!def) return "not set up";
  if (def.kind === "intent") return "hand-off";
  return getToken(id) ? "connected" : "not set up";
}

function gateOnline(confirmed: boolean, what: string): string | null {
  const verdict = decision(getMode(), "browse");
  if (verdict === "deny") { audit("browse", `${what} blocked offline`, false); return "Offline mode blocks connector calls."; }
  if (verdict === "ask" && !confirmed) return "Ask-first mode: tick confirm to allow this connector call.";
  return null;
}

/** GitHub read: your repos. Write paths are prepared, never auto-merged. */
export async function githubRepos(confirmed: boolean): Promise<{ name: string; private: boolean; updatedAt: string }[]> {
  const blocked = gateOnline(confirmed, "github");
  if (blocked) throw new Error(blocked);
  const token = getToken("github");
  if (!token) throw new Error("Paste a fine-grained GitHub PAT first (stored on this phone only).");
  audit("browse", "github list repos", true);
  const r = await fetch("https://api.github.com/user/repos?per_page=30&sort=updated", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  if (!r.ok) throw new Error(`GitHub said ${r.status}. Check the PAT scopes/expiry.`);
  const data = (await r.json()) as { full_name: string; private: boolean; updated_at: string }[];
  return data.map((x) => ({ name: x.full_name, private: x.private, updatedAt: x.updated_at }));
}

/** Home Assistant read: entity states from your own instance. */
export async function homeAssistantStates(baseUrl: string, confirmed: boolean): Promise<{ entity: string; state: string }[]> {
  const blocked = gateOnline(confirmed, "homeassistant");
  if (blocked) throw new Error(blocked);
  const token = getToken("homeassistant");
  if (!token) throw new Error("Paste a Home Assistant long-lived token first.");
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("Enter your Home Assistant URL, e.g. http://homeassistant.local:8123");
  audit("browse", "home assistant states", true);
  const r = await fetch(`${base}/api/states`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Home Assistant said ${r.status}.`);
  const data = (await r.json()) as { entity_id: string; state: string }[];
  return data.slice(0, 100).map((x) => ({ entity: x.entity_id, state: x.state }));
}

// ------------------------------------------------------------------- OAuth
// Authorization Code + PKCE for BYO OAuth clients (Drive/Gmail-own-client).
// The user registers their own client; Docktron never ships a shared secret.
function base64Url(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function pkceVerifier(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}
export async function buildAuthUrl(opts: {
  authEndpoint: string; clientId: string; redirectUri: string; scope: string; verifier: string;
}): Promise<string> {
  const url = new URL(opts.authEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", opts.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("scope", opts.scope);
  url.searchParams.set("code_challenge", await pkceChallenge(opts.verifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", crypto.randomUUID());
  return url.toString();
}
export async function exchangeCode(opts: {
  tokenEndpoint: string; clientId: string; code: string; redirectUri: string; verifier: string;
}): Promise<{ accessToken: string; expiresIn: number }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code", client_id: opts.clientId, code: opts.code,
    redirect_uri: opts.redirectUri, code_verifier: opts.verifier,
  });
  const r = await fetch(opts.tokenEndpoint, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body,
  });
  if (!r.ok) throw new Error(`Token endpoint said ${r.status}.`);
  const data = (await r.json()) as { access_token: string; expires_in?: number };
  audit("browse", "oauth token exchange", true);
  return { accessToken: data.access_token, expiresIn: data.expires_in ?? 3600 };
}

/** Hand-off links (exact payload shown to the user before opening). */
export function gmailComposeUrl(to: string, subject: string, body: string): string {
  return `https://mail.google.com/mail/?view=cm&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(scrubSecrets(body))}`;
}
export function mapsUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
