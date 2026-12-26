import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => { throw new Error("no tauri in tests"); } }));
import { MODEL_CATALOGUE } from "./docktron-providers-pals";
import {
  formatBytes, modelSizeLine, ramBadge, recommendedModel, smallestFirst,
} from "./docktron-models";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("docktron model tiers (v0.6.0)", () => {
  it("catalogue has the four tiers with real URLs, sizes and hashes", () => {
    const tiers = MODEL_CATALOGUE.map((m) => m.tier);
    expect(tiers).toContain("small");
    expect(tiers).toContain("recommended");
    expect(tiers).toContain("balanced");
    expect(tiers).toContain("flagship");
    for (const m of MODEL_CATALOGUE.filter((x) => x.tier !== "extra")) {
      expect(m.downloadUrl).toMatch(/^https:\/\/huggingface\.co\//);
      expect(m.sizeBytes).toBeGreaterThan(0);
      expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(modelSizeLine(m)).toContain("Download");
      expect(modelSizeLine(m)).toContain("RAM");
    }
    const gemma = MODEL_CATALOGUE.find((m) => m.tier === "flagship")!;
    expect(gemma.suggestMinRamGb).toBe(8);
    expect(gemma.sizeBytes).toBeGreaterThan(2.4e9);
  });

  it("recommends by RAM and never defaults to Gemma", () => {
    expect(recommendedModel(2).tier).toBe("small");
    expect(recommendedModel(4).tier).toBe("recommended");
    expect(recommendedModel(6).tier).toBe("balanced");
    expect(recommendedModel(12).tier).toBe("balanced");
    expect(recommendedModel(0).tier).toBe("recommended");
  });

  it("RAM badges are plain words", () => {
    const qwen05 = MODEL_CATALOGUE.find((m) => m.tier === "recommended")!;
    const gemma = MODEL_CATALOGUE.find((m) => m.tier === "flagship")!;
    expect(ramBadge(qwen05, 6)).toBe("Fits your phone");
    expect(ramBadge(gemma, 4)).toBe("Too big");
    expect(ramBadge(gemma, 8)).not.toBe("Too big");
    expect(ramBadge(qwen05, 0)).toBe("Check your RAM");
  });

  it("smallest downloaded model is the fallback first choice", () => {
    const order = smallestFirst([
      "qwen2.5-1.5b-instruct-q4_k_m.gguf",
      "SmolLM2-360M-Instruct-Q4_K_M.gguf",
      "qwen2.5-0.5b-instruct-q4_k_m.gguf",
    ]);
    expect(order[0]).toContain("SmolLM2");
    expect(formatBytes(491400032)).toBe("491 MB");
    expect(formatBytes(2481831936)).toBe("2.48 GB");
  });
});
