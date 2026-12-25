// Docktron connectors (Phase 3). Phone-only, BYO credentials, governed:
// reads are logged, writes need approval of the exact payload, destructive
// actions always ask. Honest limits are stated per connector — e.g. Gmail
// reading for a public app needs Google verification + CASA, so Docktron
// does send/draft hand-off and BYO-OAuth-client only; Spotify voice control
// is prohibited by Spotify, so it is a deep-link hand-off.
// v0.3: tokens live in the native vault (see docktron-native); localStorage
// keeps only a "" placeholder on the phone. testConnector() performs a real
// credential check where the service allows one.
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";
import {
  cachedKey, connectorVaultKey, hydrateKeys, isNativeApp, persistKey, setCachedKey,
} from "./docktron-native";

export { hydrateKeys };

export interface ConnectorDef {
  id: string; name: string; kind: "pat" | "oauth" | "token" | "intent" | "mcp";
  summary: string; limit: string;
  /** Exactly what credential (if any) the user must supply, stated plainly. */
  needsKey: string;
}
export const CONNECTORS: ConnectorDef[] = [
  { id: "calendar", name: "Calendar", kind: "intent", summary: "Add events via Android calendar / .ics hand-off.", limit: "Reading your calendar needs the calendar permission flow; events are created in your calendar app.", needsKey: "No key for hand-off. Optional: a Google OAuth access token (your own client) enables API checks." },
  { id: "github", name: "GitHub", kind: "pat", summary: "Fine-grained PAT: read repos/issues/PRs, prepare branches. Never auto-merge.", limit: "Push/PR always needs your approval; fine-grained PATs cannot call the Checks API.", needsKey: "Fine-grained personal access token (github.com → Settings → Developer settings)." },
  { id: "drive", name: "Google Drive (drive.file)", kind: "oauth", summary: "Only files Docktron created or you picked.", limit: "Full-Drive access is a restricted scope — Docktron will not request it.", needsKey: "OAuth access token from your own Google Cloud client (drive.file scope). No shared Docktron client exists." },
  { id: "gmail", name: "Gmail send/draft", kind: "intent", summary: "Compose hand-off to Gmail with exact-payload approval.", limit: "Reading Gmail needs BYO OAuth client (public reading = verification + annual CASA). No silent sending, ever.", needsKey: "No key for compose hand-off. Reading needs an OAuth access token from your own Google Cloud client." },
  { id: "homeassistant", name: "Home Assistant", kind: "token", summary: "REST + long-lived token: read states, toggle with approval.", limit: "Locks/cameras/alarms always confirm. Your HA must be reachable from the phone.", needsKey: "Long-lived access token from your HA profile, plus your HA base URL." },
  { id: "maps", name: "Maps", kind: "intent", summary: "geo: hand-off to your maps app.", limit: "Places/geocoding search needs a billed BYOK key; directions live in the maps app.", needsKey: "No key for hand-off. Optional: your own Google Maps API key (billed) enables geocode checks." },
  { id: "mcp", name: "Remote MCP servers", kind: "mcp", summary: "Streamable HTTP MCP with per-tool allowlist, read-only by default.", limit: "No stdio servers on Android. Tool output is untrusted data.", needsKey: "Per-server URL + whatever token that server requires." },
];

const TOKENS_KEY = "docktron.connectorTokens";
function readTokenRecord(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(TOKENS_KEY) || "{}") as Record<string, string>; } catch { return {}; }
}
/**
 * Synchronous token read: in-memory cache (vault-hydrated) first, then any
 * not-yet-migrated plaintext. Call hydrateKeys() at startup on the phone.
 */
export function getToken(id: string): string {
  return cachedKey(connectorVaultKey(id)) || readTokenRecord()[id] || "";
}
/**
 * Save a token. On the phone it goes to the native vault and localStorage
 * keeps only a "" placeholder; in a browser it stays in localStorage.
 * Empty token clears both. Fire-and-forget vault write; the cache is
 * updated synchronously so getToken() is correct immediately.
 */
export function setToken(id: string, token: string): void {
  const value = token.trim();
  setCachedKey(connectorVaultKey(id), value);
  const all = readTokenRecord();
  if (isNativeApp()) {
    if (value) all[id] = ""; else delete all[id];
    localStorage.setItem(TOKENS_KEY, JSON.stringify(all));
    void persistKey(connectorVaultKey(id), value);
  } else {
    if (value) all[id] = value; else delete all[id];
    localStorage.setItem(TOKENS_KEY, JSON.stringify(all));
  }
}
export function connectorStatus(id: string): "connected" | "not set up" | "hand-off" {
  const def = CONNECTORS.find((c) => c.id === id);
  if (!def) return "not set up";
  if (def.kind === "intent" && !getToken(id)) return "hand-off";
  return getToken(id) ? "connected" : "not set up";
}

export interface ConnectorStatusEntry {
  id: string; name: string;
  status: "configured" | "needs-key" | "hand-off";
  needsKey: string;
}
/** Status of every connector, for settings lists. */
export function connectorStatusList(): ConnectorStatusEntry[] {
  return CONNECTORS.map((def) => ({
    id: def.id,
    name: def.name,
    status: getToken(def.id) ? "configured" : def.kind === "intent" ? "hand-off" : "needs-key",
    needsKey: def.needsKey,
  }));
}

function gateOnline(confirmed: boolean, what: string): string | null {
  const verdict = decision(getMode(), "browse");
  if (verdict === "deny") { audit("browse", `${what} blocked offline`, false); return "Offline mode blocks connector calls."; }
  if (verdict === "ask" && !confirmed) return "Ask-first mode: tick confirm to allow this connector call.";
  return null;
}

// ------------------------------------------------------------ test a connector
export interface ConnectorTestResult { ok: boolean; message: string }

const GOOGLE_SCOPE_HINT: Record<string, string> = {
  gmail: "gmail",
  calendar: "calendar",
  drive: "drive",
};

/**
 * Real credential check where the service allows one; never throws.
 * GitHub: GET /user. Home Assistant: GET /api/. Maps: a geocode lookup with
 * your key. Gmail/Calendar/Drive: Google tokeninfo on your OAuth access
 * token (or an honest "needs OAuth" when none is saved). Gated by mode:
 * offline blocks, ask-first needs `confirmed`.
 */
export async function testConnector(
  id: string,
  opts: { confirmed?: boolean; baseUrl?: string } = {},
): Promise<ConnectorTestResult> {
  const def = CONNECTORS.find((c) => c.id === id);
  if (!def) return { ok: false, message: `Unknown connector "${id}".` };
  const blocked = gateOnline(opts.confirmed ?? false, `test ${id}`);
  if (blocked) return { ok: false, message: blocked };
  const token = getToken(id);
  try {
    switch (id) {
      case "github": {
        if (!token) return { ok: false, message: `Needs a key: ${def.needsKey}` };
        audit("browse", "github test /user", true);
        const r = await fetch("https://api.github.com/user", {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
        });
        if (r.status === 401) return { ok: false, message: "GitHub rejected the PAT (401) — expired, revoked, or mistyped." };
        if (!r.ok) return { ok: false, message: `GitHub said ${r.status}.` };
        const data = (await r.json()) as { login?: string };
        return { ok: true, message: `GitHub PAT works${data.login ? ` — signed in as ${data.login}` : ""}.` };
      }
      case "homeassistant": {
        if (!token) return { ok: false, message: `Needs a key: ${def.needsKey}` };
        const base = (opts.baseUrl ?? localStorage.getItem("docktron.haUrl") ?? "").trim().replace(/\/+$/, "");
        if (!/^https?:\/\//.test(base)) return { ok: false, message: "Enter your Home Assistant URL first, e.g. http://homeassistant.local:8123" };
        audit("browse", "home assistant test /api/", true);
        const r = await fetch(`${base}/api/`, { headers: { Authorization: `Bearer ${token}` } });
        if (r.status === 401) return { ok: false, message: "Home Assistant rejected the token (401)." };
        if (!r.ok) return { ok: false, message: `Home Assistant said ${r.status}.` };
        return { ok: true, message: "Home Assistant API reachable and token accepted." };
      }
      case "maps": {
        if (!token) return { ok: true, message: "Hand-off works with no key. Add your own Google Maps API key to enable geocode checks." };
        audit("browse", "maps test geocode", true);
        const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=London&key=${encodeURIComponent(token)}`);
        if (!r.ok) return { ok: false, message: `Maps said ${r.status}.` };
        const data = (await r.json()) as { status?: string; error_message?: string };
        if (data.status === "OK" || data.status === "ZERO_RESULTS") {
          return { ok: true, message: "Google Maps API key works (geocoding answered)." };
        }
        return { ok: false, message: `Maps key check failed: ${data.status ?? "unknown"}${data.error_message ? ` — ${data.error_message}` : ""}. Check the key, billing, and Geocoding API enablement.` };
      }
      case "gmail":
      case "calendar":
      case "drive": {
        if (!token) {
          return {
            ok: false,
            message: `Needs OAuth: no access token saved. ${def.needsKey} Hand-off still works without one.`,
          };
        }
        audit("browse", `${id} test tokeninfo`, true);
        const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
        if (!r.ok) return { ok: false, message: `Google tokeninfo said ${r.status} — the access token is expired or invalid. Re-run the OAuth flow.` };
        const data = (await r.json()) as { scope?: string; expires_in?: number | string };
        const scopes = data.scope ?? "";
        const hint = GOOGLE_SCOPE_HINT[id];
        if (hint && !scopes.includes(hint)) {
          return { ok: false, message: `Token is valid but its scopes (${scopes || "none reported"}) don't include ${hint}. Re-authorise with the right scope.` };
        }
        return { ok: true, message: `Google OAuth token valid for ${def.name}${data.expires_in ? ` (expires in ${data.expires_in}s)` : ""}.` };
      }
      case "mcp":
        return { ok: false, message: "MCP servers are tested per-server from the MCP panel (list tools), not here." };
      default:
        return { ok: false, message: `No test available for ${def.name}.` };
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      message: `Couldn't reach ${def.name} (${detail}). Check connection/URL — a local Home Assistant over http may also be blocked by the WebView.`,
    };
  }
}

/** GitHub read: your repos. Write paths are prepared, never auto-merged. */
export async function githubRepos(confirmed: boolean): Promise<{ name: string; private: boolean; updatedAt: string }[]> {
  const blocked = gateOnline(confirmed, "github");
  if (blocked) throw new Error(blocked);
  const token = getToken("github");
  if (!token) throw new Error("Paste a fine-grained GitHub PAT first (stored in the phone vault).");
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
