// Docktron providers, Pals and model catalogue (Phase 4).
// Providers: one OpenAI-compatible client (OpenAI/OpenRouter/Ollama/LM
// Studio/llama.cpp /v1). Every call is gated + badged local/cloud; Offline
// mode blocks cloud endpoints. Pals: JSON personas layered over SOUL.md.
// Models: curated catalogue with RAM-fit badges. LiteRT-LM Gemma ships via
// BrainPlugin; GGUF models download from HuggingFace and run through the
// docktronextra native plugin (ggufDownload/ggufChat below).
// Keys (v0.3): provider API keys live in the native vault, not localStorage.
// listProviders() stays synchronous via the in-memory cache — call
// hydrateKeys() once at startup to fill it (and migrate any plaintext).
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";
import { buildSystemPrompt } from "./docktron-identity";
import {
  EXTRA_PLUGIN, cachedKey, hydrateKeys, isNativeApp, nativeInvoke,
  nativeVaultDelete, persistKey, providerVaultKey, setCachedKey,
} from "./docktron-native";

export { hydrateKeys };

export interface ProviderConfig {
  id: string; name: string; baseUrl: string; apiKey: string; model: string; local: boolean;
}
export interface Pal { id: string; name: string; persona: string; voiceLang: string }
export interface ModelEntry {
  name: string; engine: "LiteRT-LM" | "GGUF"; sizeGb: number; minRamGb: number;
  note: string; availableNow: boolean;
  /** Direct .gguf download (GGUF entries); fileName is the on-phone name. */
  downloadUrl?: string; fileName?: string;
}

export const MODEL_CATALOGUE: ModelEntry[] = [
  { name: "Gemma (phone, LiteRT-LM)", engine: "LiteRT-LM", sizeGb: 2.5, minRamGb: 6, note: "Built into this fork via BrainPlugin; downloads in-app, runs offline.", availableNow: true },
  {
    name: "Qwen2.5 1.5B Instruct Q4_K_M (GGUF)", engine: "GGUF", sizeGb: 1.0, minRamGb: 4,
    note: "Best small all-rounder; official Qwen GGUF. Downloads to the phone, runs offline.",
    availableNow: true,
    downloadUrl: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
    fileName: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
  },
  {
    name: "Llama 3.2 1B Instruct Q4_K_M (GGUF)", engine: "GGUF", sizeGb: 0.8, minRamGb: 3,
    note: "Fast, light English chat (bartowski quant). Downloads to the phone, runs offline.",
    availableNow: true,
    downloadUrl: "https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf",
    fileName: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
  },
  {
    name: "SmolLM2 360M Instruct Q4_K_M (GGUF)", engine: "GGUF", sizeGb: 0.3, minRamGb: 2,
    note: "Tiny + quick for simple tasks; limited reasoning (bartowski quant).",
    availableNow: true,
    downloadUrl: "https://huggingface.co/bartowski/SmolLM2-360M-Instruct-GGUF/resolve/main/SmolLM2-360M-Instruct-Q4_K_M.gguf",
    fileName: "SmolLM2-360M-Instruct-Q4_K_M.gguf",
  },
];
export function ramFit(entry: ModelEntry, deviceRamGb: number): "fits" | "tight" | "too big" {
  if (deviceRamGb >= entry.minRamGb + 2) return "fits";
  if (deviceRamGb >= entry.minRamGb) return "tight";
  return "too big";
}

const PROVIDERS_KEY = "docktron.providers";
const PALS_KEY = "docktron.pals";
const ACTIVE_PAL_KEY = "docktron.activePal";

export const PROVIDER_PRESETS: Omit<ProviderConfig, "id" | "apiKey">[] = [
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-2.5-flash", local: false },
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", local: false },
  { name: "Ollama (LAN)", baseUrl: "http://localhost:11434/v1", model: "llama3.2", local: true },
  { name: "LM Studio (LAN)", baseUrl: "http://localhost:1234/v1", model: "local-model", local: true },
];
function readStoredProviders(): ProviderConfig[] {
  try { return JSON.parse(localStorage.getItem(PROVIDERS_KEY) || "[]") as ProviderConfig[]; } catch { return []; }
}
/**
 * Synchronous provider list. apiKey comes from the in-memory key cache
 * (vault-hydrated) when present, else any not-yet-migrated plaintext.
 * Call hydrateKeys() at startup on the phone so keys are present.
 */
export function listProviders(): ProviderConfig[] {
  return readStoredProviders().map((p) => ({
    ...p,
    apiKey: cachedKey(providerVaultKey(p.id)) || p.apiKey || "",
  }));
}
/** Persist the provider list with keys stripped on native (vault holds them). */
function writeStoredProviders(providers: ProviderConfig[]): void {
  const stored = isNativeApp()
    ? providers.map((p) => ({ ...p, apiKey: "" }))
    : providers;
  localStorage.setItem(PROVIDERS_KEY, JSON.stringify(stored));
}
export function addProvider(p: Omit<ProviderConfig, "id">): ProviderConfig {
  const entry: ProviderConfig = { ...p, id: crypto.randomUUID(), baseUrl: p.baseUrl.replace(/\/+$/, "") };
  setCachedKey(providerVaultKey(entry.id), entry.apiKey);
  writeStoredProviders([...readStoredProviders(), entry]);
  if (entry.apiKey) void persistKey(providerVaultKey(entry.id), entry.apiKey);
  return entry;
}
/**
 * Upsert a provider (insert or replace by id), writing its API key to the
 * native vault and awaiting that write. Resolves with the saved config;
 * rejects only if the list itself can't be stored — a vault failure leaves
 * the key in the in-memory cache for this session and is reported via
 * `vaultStored: false` on the result wrapper below.
 */
export async function saveProvider(p: ProviderConfig): Promise<{ provider: ProviderConfig; vaultStored: boolean }> {
  const entry: ProviderConfig = { ...p, baseUrl: p.baseUrl.replace(/\/+$/, "") };
  setCachedKey(providerVaultKey(entry.id), entry.apiKey);
  const existing = readStoredProviders();
  const next = existing.some((x) => x.id === entry.id)
    ? existing.map((x) => (x.id === entry.id ? entry : x))
    : [...existing, entry];
  writeStoredProviders(next);
  const vaultStored = entry.apiKey ? await persistKey(providerVaultKey(entry.id), entry.apiKey) : true;
  audit("local", `provider saved ${entry.name} vault=${vaultStored}`, true);
  return { provider: entry, vaultStored };
}
export function removeProvider(id: string): void {
  writeStoredProviders(readStoredProviders().filter((p) => p.id !== id));
  setCachedKey(providerVaultKey(id), "");
  void nativeVaultDelete(providerVaultKey(id));
}
export function providerBadge(p: ProviderConfig): string {
  return p.local ? "ON-DEVICE/LAN" : "CLOUD";
}

function gateProvider(p: ProviderConfig, confirmed: boolean): string | null {
  if (p.local) return null;
  const verdict = decision(getMode(), "cloud-model");
  if (verdict === "deny") { audit("cloud-model", `${p.name} blocked offline`, false); return "Offline mode blocks cloud models. Use the on-device model or a LAN provider."; }
  if (verdict === "ask" && !confirmed) return "Ask-first mode: tick confirm to send this to the cloud model.";
  return null;
}

export async function providerModels(p: ProviderConfig, confirmed: boolean): Promise<string[]> {
  const blocked = gateProvider(p, confirmed);
  if (blocked) throw new Error(blocked);
  audit("cloud-model", `${p.name} list models`, true);
  const r = await fetch(`${p.baseUrl}/models`, {
    headers: p.apiKey ? { Authorization: `Bearer ${p.apiKey}` } : {},
  });
  if (!r.ok) throw new Error(`${p.name} said ${r.status}.`);
  const data = (await r.json()) as { data?: { id: string }[] };
  return (data.data ?? []).map((m) => m.id).slice(0, 50);
}

export async function providerChat(p: ProviderConfig, userText: string, confirmed: boolean): Promise<string> {
  const blocked = gateProvider(p, confirmed);
  if (blocked) throw new Error(blocked);
  audit("cloud-model", `${p.name}/${p.model}`, true);
  const r = await fetch(`${p.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(p.apiKey ? { Authorization: `Bearer ${p.apiKey}` } : {}) },
    body: JSON.stringify({
      model: p.model,
      messages: [
        { role: "system", content: activeSystemPrompt() },
        { role: "user", content: scrubSecrets(userText) },
      ],
    }),
  });
  if (!r.ok) throw new Error(`${p.name} said ${r.status}. Check key/model.`);
  const data = (await r.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? "(empty reply)";
}

// -------------------------------------------------------------------- Pals
export const DEFAULT_PALS: Pal[] = [
  { id: "pal-tutor", name: "Tutor Pal", persona: "Patient tutor. Ask one question at a time, explain simply, quiz gently.", voiceLang: "en-GB" },
  { id: "pal-shop", name: "Shopping Pal", persona: "Thrifty shopper. Compare total price including delivery, never buy without approval.", voiceLang: "en-GB" },
  { id: "pal-urdu", name: "Urdu Pal", persona: "Reply in simple Urdu (اردو) unless asked otherwise. Warm and clear.", voiceLang: "ur-PK" },
];
export function listPals(): Pal[] {
  try {
    const saved = JSON.parse(localStorage.getItem(PALS_KEY) || "[]") as Pal[];
    return [...DEFAULT_PALS, ...saved.filter((p) => !DEFAULT_PALS.some((d) => d.id === p.id))];
  } catch { return DEFAULT_PALS; }
}
export function addPal(name: string, persona: string, voiceLang = "en-GB"): Pal {
  const pal: Pal = { id: crypto.randomUUID(), name: name.trim() || "Pal", persona, voiceLang };
  const saved = listPals().filter((p) => !DEFAULT_PALS.some((d) => d.id === p.id));
  localStorage.setItem(PALS_KEY, JSON.stringify([...saved, pal]));
  return pal;
}
export function activePal(): Pal | null {
  const id = localStorage.getItem(ACTIVE_PAL_KEY);
  return listPals().find((p) => p.id === id) ?? null;
}
export function setActivePal(id: string | null): void {
  if (id) localStorage.setItem(ACTIVE_PAL_KEY, id); else localStorage.removeItem(ACTIVE_PAL_KEY);
  audit("local", `active pal ${id ?? "none"}`, true);
}
export function activeSystemPrompt(): string {
  const pal = activePal();
  return pal ? `${buildSystemPrompt()}\n\n# Active Pal: ${pal.name}\n${pal.persona}` : buildSystemPrompt();
}

// ------------------------------------------------------------ GGUF engine
// Native docktronextra plugin: downloads a .gguf to the phone and runs it
// on-device. All calls throw a clear error outside the Android app.
export interface GgufStatus {
  models: string[];
  loaded: string | null;
  downloading?: string; downloadedBytes?: number; totalBytes?: number;
}
export interface ModelDownloadOpts { sha256?: string; token?: string }

/** Download a catalogue GGUF model (or an explicit URL + file name). */
export async function ggufDownload(entry: ModelEntry, opts?: ModelDownloadOpts): Promise<void>;
export async function ggufDownload(url: string, name: string, opts?: ModelDownloadOpts): Promise<void>;
export async function ggufDownload(entryOrUrl: ModelEntry | string, name?: string | ModelDownloadOpts, opts?: ModelDownloadOpts): Promise<void> {
  const url = typeof entryOrUrl === "string" ? entryOrUrl : entryOrUrl.downloadUrl;
  const fileName = typeof entryOrUrl === "string" ? (name as string) : entryOrUrl.fileName;
  const o = (typeof name === "object" ? name : opts) ?? {};
  if (!url || !fileName) throw new Error("That catalogue entry has no GGUF download URL.");
  audit("browse", `gguf download ${fileName}`, true);
  await nativeInvoke(`${EXTRA_PLUGIN}|ggufDownload`, { url, name: fileName, sha256: o.sha256 ?? "", token: o.token ?? "" });
}

export async function ggufStatus(): Promise<GgufStatus> {
  const r = await nativeInvoke<{
    models?: (string | { name?: string; fileName?: string })[];
    loaded?: string | { name?: string } | null;
  }>(`${EXTRA_PLUGIN}|ggufStatus`);
  const models = (r?.models ?? [])
    .map((m) => (typeof m === "string" ? m : m.name ?? m.fileName ?? ""))
    .filter(Boolean);
  const loaded = typeof r?.loaded === "string" ? r.loaded : r?.loaded?.name ?? null;
  const x = r as unknown as Record<string, unknown>;
  return { models, loaded, downloading: String(x?.downloading ?? ""), downloadedBytes: Number(x?.downloadedBytes ?? 0), totalBytes: Number(x?.totalBytes ?? 0) };
}

/** One on-device GGUF completion. The prompt never leaves the phone. */
export async function ggufChat(prompt: string): Promise<string> {
  audit("local", "gguf chat", true);
  const r = await nativeInvoke<{ text?: string } | string>(`${EXTRA_PLUGIN}|ggufChat`, {
    prompt: scrubSecrets(prompt),
  });
  return typeof r === "string" ? r : r?.text ?? "";
}

export async function ggufDelete(name: string): Promise<void> {
  await nativeInvoke(`${EXTRA_PLUGIN}|ggufDelete`, { name });
  audit("local", `gguf delete ${name}`, true);
}

// ---------------------------------------------------------- LiteRT-LM any model
export interface LitertStatus { models: string[]; selected: string; downloading?: string; downloadedBytes?: number; totalBytes?: number }
export async function litertDownload(url: string, name: string, opts: ModelDownloadOpts = {}): Promise<void> {
  audit("browse", `litert download ${name}`, true);
  await nativeInvoke("plugin:docktronbrain|litertdownload", { url, name, sha256: opts.sha256 ?? "", token: opts.token ?? "" });
}
export async function litertStatus(): Promise<LitertStatus> {
  const r = await nativeInvoke<LitertStatus>("plugin:docktronbrain|litertstatus");
  return { models: r?.models ?? [], selected: r?.selected ?? "", downloading: r?.downloading ?? "", downloadedBytes: r?.downloadedBytes ?? 0, totalBytes: r?.totalBytes ?? 0 };
}
export async function litertSelect(name: string): Promise<void> {
  await nativeInvoke("plugin:docktronbrain|litertselect", { name });
}
export async function litertDelete(name: string): Promise<void> {
  await nativeInvoke("plugin:docktronbrain|litertdelete", { name });
}
