// Docktron small-model tiers (v0.6.0 Phase 1): pick a model that fits this
// phone, show download size + RAM needed before any tap, and never dead-end
// when a model fails — fall back to the smallest downloaded model, then to
// instant commands. Device RAM comes from the native plugin (ActivityManager
// totalMem); the manual picker is the fallback when that is unavailable.
import {
  MODEL_CATALOGUE, ggufChat, ggufStatus, type ModelEntry,
} from "./docktron-providers-pals";
import { EXTRA_PLUGIN, nativeInvoke } from "./docktron-native";

export interface DeviceInfo {
  /** Total device RAM in GB (0 = unknown). */
  ramGb: number;
  availRamGb: number;
  /** Installed APK size in bytes (0 = unknown). */
  appBytes: number;
  freeBytes: number;
}

const MANUAL_RAM_KEY = "docktron.manualRamGb";
export const LAST_ERROR_KEY = "docktron.lastError";

export function recordLastError(message: string): void {
  try {
    localStorage.setItem(LAST_ERROR_KEY, `${new Date().toISOString()} ${message}`.slice(0, 600));
  } catch { /* storage full/blocked: the chat message still shows */ }
}

export function manualRamGb(): number {
  try {
    const v = Number(localStorage.getItem(MANUAL_RAM_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch { return 0; }
}
export function setManualRamGb(gb: number): void {
  try {
    if (gb > 0) localStorage.setItem(MANUAL_RAM_KEY, String(gb));
    else localStorage.removeItem(MANUAL_RAM_KEY);
  } catch { /* ignore */ }
}

/** Real device RAM from Android; navigator.deviceMemory / manual picker as fallback. */
export async function deviceInfo(): Promise<DeviceInfo> {
  try {
    const r = await nativeInvoke<{
      totalRamBytes?: number; availRamBytes?: number; appBytes?: number; freeBytes?: number;
    }>(`${EXTRA_PLUGIN}|deviceInfo`);
    const ramGb = (r?.totalRamBytes ?? 0) / 1e9;
    if (ramGb > 0) {
      return {
        ramGb,
        availRamGb: (r?.availRamBytes ?? 0) / 1e9,
        appBytes: r?.appBytes ?? 0,
        freeBytes: r?.freeBytes ?? 0,
      };
    }
  } catch { /* desktop/web: fall through */ }
  const nav = (navigator as { deviceMemory?: number }).deviceMemory;
  return { ramGb: nav && nav > 0 ? nav : manualRamGb(), availRamGb: 0, appBytes: 0, freeBytes: 0 };
}

export type RamBadge = "Fits your phone" | "Might be slow" | "Too big" | "Check your RAM";

/** Plain-words RAM-fit badge shown on every model before download. */
export function ramBadge(entry: ModelEntry, ramGb: number): RamBadge {
  if (!ramGb || ramGb <= 0) return "Check your RAM";
  // Phones sold as "6 GB" report a little less; allow that slack.
  const ram = ramGb * 1.08;
  if (ram >= entry.minRamGb + 1) return "Fits your phone";
  if (ram >= entry.minRamGb - 0.5) return "Might be slow";
  return "Too big";
}

/**
 * The tier to suggest first for this phone. Gemma (flagship) is never the
 * default suggestion — it stays an optional extra even on 8 GB+ phones.
 */
export function recommendedModel(ramGb: number): ModelEntry {
  const byTier = (t: ModelEntry["tier"]) => MODEL_CATALOGUE.find((m) => m.tier === t)!;
  if (ramGb > 0 && ramGb * 1.08 < 3.5) return byTier("small");
  if (ramGb * 1.08 >= 6) return byTier("balanced");
  return byTier("recommended");
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "size unknown";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

/** "Download 491 MB · needs about 0.8 GB RAM while answering" — before the tap. */
export function modelSizeLine(entry: ModelEntry): string {
  const size = entry.sizeBytes > 0 ? formatBytes(entry.sizeBytes) : `about ${entry.sizeGb} GB`;
  return `Download ${size} · needs about ${entry.ramNeededGb} GB RAM while answering · best on ${entry.suggestMinRamGb > 0 ? `${entry.suggestMinRamGb} GB+` : "any"} phones`;
}

const sizeOf = (fileName: string): number =>
  MODEL_CATALOGUE.find((m) => m.fileName === fileName)?.sizeBytes || Number.MAX_SAFE_INTEGER;

/** Downloaded GGUF file names, smallest first (the crash-fallback order). */
export function smallestFirst(models: string[]): string[] {
  return [...models].sort((a, b) => sizeOf(a) - sizeOf(b));
}

export interface GgufAnswer { text: string; model: string; fellBack: boolean }

/**
 * Ask a downloaded GGUF model. If the preferred (largest downloaded) model
 * fails to load or runs out of memory, automatically try the smallest
 * downloaded one. Throws a plain-words error only when nothing downloaded
 * can answer — callers then offer instant commands, never a dead end.
 */
export async function ggufChatWithFallback(prompt: string): Promise<GgufAnswer> {
  const { models } = await ggufStatus();
  if (!models.length) throw new Error("No on-device model downloaded yet.");
  const order = smallestFirst(models);
  // Prefer the biggest downloaded model (best answers); smallest is the safety net.
  const tries = [...new Set([order[order.length - 1], order[0], ...order])];
  let lastError = "";
  for (const [i, name] of tries.entries()) {
    try {
      const text = await ggufChat(prompt, name);
      if (text.trim()) return { text: text.trim(), model: name, fellBack: i > 0 };
      lastError = `${name} sent an empty reply.`;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      recordLastError(`Model ${name} failed: ${lastError}`);
    }
  }
  throw new Error(
    `The on-device model could not answer on this phone (${lastError}). ` +
    "Instant commands still work — try “help”, a timer or the torch — or download the Small model in Essentials, Voice & models.",
  );
}
