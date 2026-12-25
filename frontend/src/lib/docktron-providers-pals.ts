// Docktron providers, Pals and model catalogue (Phase 4).
// Providers: one OpenAI-compatible client (OpenAI/OpenRouter/Ollama/LM
// Studio/llama.cpp /v1). Every call is gated + badged local/cloud; Offline
// mode blocks cloud endpoints. Pals: JSON personas layered over SOUL.md.
// Models: curated catalogue with RAM-fit badges. Honest state: the fork
// ships LiteRT-LM Gemma on-device (BrainPlugin); a GGUF engine is not in
// the tree yet, so GGUF entries are catalogue-only until that plugin lands.
import { audit, decision, getMode, scrubSecrets } from "./docktron-safety";
import { buildSystemPrompt } from "./docktron-identity";

export interface ProviderConfig {
  id: string; name: string; baseUrl: string; apiKey: string; model: string; local: boolean;
}
export interface Pal { id: string; name: string; persona: string; voiceLang: string }
export interface ModelEntry {
  name: string; engine: "LiteRT-LM" | "GGUF"; sizeGb: number; minRamGb: number;
  note: string; availableNow: boolean;
}

export const MODEL_CATALOGUE: ModelEntry[] = [
  { name: "Gemma (phone, LiteRT-LM)", engine: "LiteRT-LM", sizeGb: 2.5, minRamGb: 6, note: "Built into this fork via BrainPlugin; downloads in-app, runs offline.", availableNow: true },
  { name: "Gemma 3 1B IT Q4 (GGUF)", engine: "GGUF", sizeGb: 0.8, minRamGb: 4, note: "Catalogue only — GGUF engine plugin not in tree yet.", availableNow: false },
  { name: "Qwen 2.5 3B Instruct Q4 (GGUF)", engine: "GGUF", sizeGb: 2.0, minRamGb: 6, note: "Catalogue only — GGUF engine plugin not in tree yet.", availableNow: false },
  { name: "Llama 3.2 3B Instruct Q4 (GGUF)", engine: "GGUF", sizeGb: 2.0, minRamGb: 6, note: "Catalogue only — GGUF engine plugin not in tree yet.", availableNow: false },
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
export function listProviders(): ProviderConfig[] {
  try { return JSON.parse(localStorage.getItem(PROVIDERS_KEY) || "[]") as ProviderConfig[]; } catch { return []; }
}
export function addProvider(p: Omit<ProviderConfig, "id">): ProviderConfig {
  const entry: ProviderConfig = { ...p, id: crypto.randomUUID(), baseUrl: p.baseUrl.replace(/\/+$/, "") };
  localStorage.setItem(PROVIDERS_KEY, JSON.stringify([...listProviders(), entry]));
  return entry;
}
export function removeProvider(id: string): void {
  localStorage.setItem(PROVIDERS_KEY, JSON.stringify(listProviders().filter((p) => p.id !== id)));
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
