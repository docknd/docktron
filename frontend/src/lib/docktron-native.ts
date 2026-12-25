// Docktron native bridge (v0.3): thin wrappers over the docktronextra Tauri
// plugin (alarms, wake word, GGUF, key/value vault, widget brief) plus the
// in-memory API-key cache shared by providers/connectors/life.
//
// Key handling contract:
// - On the Android app, API keys live in the native vault
//   (plugin:docktronextra|vaultSet/vaultGet/vaultDelete), NOT in localStorage.
//   localStorage keeps only a "" placeholder so we know which keys to hydrate.
// - Synchronous getters (listProviders, getToken, jobKey) read the in-memory
//   cache filled by hydrateKeys() at startup and by every save.
// - In a plain browser / tests there is no native vault, so keys stay in
//   localStorage exactly as before (honest fallback, no silent data loss).
// - Migration is scrub-after-success: plaintext is removed from localStorage
//   only once the vault write has succeeded.
import { invoke } from "@tauri-apps/api/core";

export const EXTRA_PLUGIN = "plugin:docktronextra";
export const BUBBLE_PLUGIN = "plugin:docktronbubble";

/** True when running inside the Tauri shell (Android app or desktop). */
export function isNativeApp(): boolean {
  return (
    typeof window !== "undefined" &&
    !!(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );
}

/** Raw invoke against a native plugin command. Throws when unavailable. */
export async function nativeInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isNativeApp()) throw new Error("Native plugin unavailable outside the Docktron app.");
  return invoke<T>(command, args);
}

// ------------------------------------------------------------- native vault
/**
 * Read one vault value. Returns "" when the key is absent, and null when the
 * vault itself is unavailable (browser, plugin missing, error) — callers must
 * not scrub localStorage on null.
 */
export async function nativeVaultGet(key: string): Promise<string | null> {
  if (!isNativeApp()) return null;
  try {
    const r = await invoke<{ value?: string | null } | string | null>(
      `${EXTRA_PLUGIN}|vaultGet`, { key },
    );
    if (typeof r === "string") return r;
    return r?.value ?? "";
  } catch {
    return null;
  }
}

/** Write one vault value. False = vault unavailable / write failed. */
export async function nativeVaultSet(key: string, value: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await invoke(`${EXTRA_PLUGIN}|vaultSet`, { key, value });
    return true;
  } catch {
    return false;
  }
}

/** Delete one vault value. False = vault unavailable / delete failed. */
export async function nativeVaultDelete(key: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await invoke(`${EXTRA_PLUGIN}|vaultDelete`, { key });
    return true;
  } catch {
    return false;
  }
}

// -------------------------------------------------------------- key cache
// Vault key namespaces. The cache uses the same names so there is exactly
// one identifier per secret across cache, vault and migration.
export const providerVaultKey = (providerId: string) => `provider:${providerId}`;
export const connectorVaultKey = (connectorId: string) => `connector:${connectorId}`;
export const jobVaultKey = (provider: string) => `jobkey:${provider}`;

const keyCache = new Map<string, string>();

export function cachedKey(vaultKey: string): string {
  return keyCache.get(vaultKey) ?? "";
}
export function setCachedKey(vaultKey: string, value: string): void {
  if (value) keyCache.set(vaultKey, value);
  else keyCache.delete(vaultKey);
}
/** Test helper: drop the in-memory key cache. */
export function resetKeyCache(): void {
  keyCache.clear();
  hydrated = false;
}

/**
 * Persist one secret: cache immediately (sync getters keep working), then
 * write through to the native vault. Resolves true when the vault holds it
 * (safe to scrub plaintext), false in browser / on failure.
 */
export async function persistKey(vaultKey: string, value: string): Promise<boolean> {
  setCachedKey(vaultKey, value);
  if (!value) return nativeVaultDelete(vaultKey);
  return nativeVaultSet(vaultKey, value);
}

// -------------------------------------------------------------- hydration
const PROVIDERS_KEY = "docktron.providers";
const TOKENS_KEY = "docktron.connectorTokens";
const JOBS_KEY = "docktron.jobKeys";
/** Connector ids whose tokens hydrateKeys always probes in the vault. */
export const KNOWN_CONNECTOR_IDS = [
  "calendar", "github", "drive", "gmail", "homeassistant", "maps", "mcp",
];
export const KNOWN_JOB_PROVIDERS = ["reed", "adzuna"];

export interface HydrateResult {
  /** True when the native vault answered (Android app). */
  vault: boolean;
  /** Secrets moved from localStorage plaintext into the vault this run. */
  migrated: number;
  /** Secrets now available from the in-memory cache. */
  loaded: number;
}

let hydrated = false;
export function keysHydrated(): boolean {
  return hydrated;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Startup hydration + one-time migration. Call once when the app/panel
 * mounts, before relying on listProviders()/getToken()/job keys:
 * 1. Any plaintext key still in localStorage is copied into the cache, then
 *    (native only) written to the vault and scrubbed from localStorage.
 * 2. Every known key slot is read back from the vault into the cache.
 * Safe to call repeatedly; later calls just refresh from the vault.
 */
export async function hydrateKeys(): Promise<HydrateResult> {
  const vault = isNativeApp();
  let migrated = 0;

  // --- collect slots: [vaultKey, plaintext found in localStorage] ---------
  const providers = readJson<{ id: string; apiKey?: string }[]>(PROVIDERS_KEY, []);
  const tokens = readJson<Record<string, string>>(TOKENS_KEY, {});
  const jobKeys = readJson<Record<string, string>>(JOBS_KEY, {});

  const slots = new Map<string, string>(); // vaultKey -> plaintext ("" if none)
  for (const p of providers) if (p?.id) slots.set(providerVaultKey(p.id), p.apiKey ?? "");
  for (const id of KNOWN_CONNECTOR_IDS) slots.set(connectorVaultKey(id), tokens[id] ?? "");
  for (const id of Object.keys(tokens)) slots.set(connectorVaultKey(id), tokens[id] ?? "");
  for (const id of KNOWN_JOB_PROVIDERS) slots.set(jobVaultKey(id), jobKeys[id] ?? "");
  for (const id of Object.keys(jobKeys)) slots.set(jobVaultKey(id), jobKeys[id] ?? "");

  // Plaintext always lands in the cache first so nothing is ever lost.
  for (const [vaultKey, plain] of slots) if (plain) setCachedKey(vaultKey, plain);

  if (vault) {
    // Migrate plaintext -> vault; scrub localStorage only after success.
    let providersDirty = false;
    let tokensDirty = false;
    let jobKeysDirty = false;
    for (const [vaultKey, plain] of slots) {
      if (!plain) continue;
      if (await nativeVaultSet(vaultKey, plain)) {
        migrated += 1;
        const colon = vaultKey.indexOf(":");
        const kind = vaultKey.slice(0, colon);
        const id = vaultKey.slice(colon + 1);
        if (kind === "provider") {
          const p = providers.find((x) => x.id === id);
          if (p) { p.apiKey = ""; providersDirty = true; }
        } else if (kind === "connector") {
          tokens[id] = ""; tokensDirty = true; // "" placeholder = configured, in vault
        } else if (kind === "jobkey") {
          jobKeys[id] = ""; jobKeysDirty = true;
        }
      }
    }
    try {
      if (providersDirty) localStorage.setItem(PROVIDERS_KEY, JSON.stringify(providers));
      if (tokensDirty) localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
      if (jobKeysDirty) localStorage.setItem(JOBS_KEY, JSON.stringify(jobKeys));
    } catch { /* storage full/blocked: cache + vault still hold the keys */ }

    // Read every slot back from the vault (covers keys saved in past runs).
    for (const vaultKey of slots.keys()) {
      if (keyCache.has(vaultKey)) continue;
      const value = await nativeVaultGet(vaultKey);
      if (value) setCachedKey(vaultKey, value);
    }
  }

  hydrated = true;
  return { vault, migrated, loaded: keyCache.size };
}

// ------------------------------------------------------------- widget brief
/** Push a one-line brief to the home-screen widget (native only). */
export async function widgetBrief(name: string, brief: string): Promise<boolean> {
  try {
    await nativeInvoke(`${EXTRA_PLUGIN}|widgetBrief`, { name, brief });
    return true;
  } catch {
    return false;
  }
}
