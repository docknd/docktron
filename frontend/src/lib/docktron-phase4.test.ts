import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => { throw new Error("no tauri in tests"); } }));
import { getVoiceSettings, setVoiceSettings, addTranscriptLine, transcriptToSrt, wakeKeywordParams } from "./docktron-voice";
import {
  MODEL_CATALOGUE, activePal, activeSystemPrompt, addPal, addProvider,
  listProviders, providerBadge, ramFit, setActivePal,
} from "./docktron-providers-pals";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("docktron voice settings", () => {
  it("wake phrase defaults to assistant name, opt-in off", () => {
    const v = getVoiceSettings();
    expect(v.wakeEnabled).toBe(true); // on by default (first-launch consent gates it)
    expect(v.wakePhrase).toContain("Hey");
    expect(setVoiceSettings({ lang: "ur-PK" }).lang).toBe("ur-PK");
    expect(v.lang).toBe("en-GB"); // standard UK English by default, never en-IN
  });
  it("wake word defaults to on-device KWS; sensitivity maps to boost/threshold", () => {
    const v = getVoiceSettings();
    expect(v.wakeEngine).toBe("kws");
    expect(v.wakeSensitivity).toBe(0.5);
    expect(v.wakeAutoOffMinutes).toBe(0);
    expect(wakeKeywordParams(0)).toEqual({ boost: 1, threshold: 0.4 });
    expect(wakeKeywordParams(1).boost).toBeCloseTo(2.5);
    expect(wakeKeywordParams(1).threshold).toBeCloseTo(0.15);
    expect(wakeKeywordParams(5).threshold).toBeCloseTo(0.15); // clamped
  });
  it("transcripts collect and export SRT", () => {
    addTranscriptLine("first line");
    const all = addTranscriptLine("second line");
    expect(all[0].text).toContain("second line");
    expect(transcriptToSrt(all[0])).toContain("-->");
  });
});

describe("docktron providers/pals/models", () => {
  it("provider badges local vs cloud", () => {
    const cloud = addProvider({ name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1/", apiKey: "k", model: "m", local: false });
    const lan = addProvider({ name: "Ollama", baseUrl: "http://localhost:11434/v1", apiKey: "", model: "llama3.2", local: true });
    expect(providerBadge(cloud)).toBe("CLOUD");
    expect(providerBadge(lan)).toContain("LAN");
    expect(listProviders()).toHaveLength(2);
    expect(cloud.baseUrl.endsWith("/")).toBe(false);
  });
  it("pals layer over soul; catalogue honesty", () => {
    const pal = addPal("Coach", "Strict but kind.");
    setActivePal(pal.id);
    expect(activePal()?.name).toBe("Coach");
    expect(activeSystemPrompt()).toContain("Strict but kind");
    setActivePal(null);
    expect(activePal()).toBeNull();
    const gguf = MODEL_CATALOGUE.filter((m) => m.engine === "GGUF");
    expect(gguf.every((m) => m.availableNow)).toBe(true); // v0.3.0: GGUF engine shipped
    const gemma = MODEL_CATALOGUE.find((m) => m.tier === "flagship")!;
    expect(ramFit(gemma, 12)).toBe("fits");
    expect(ramFit(gemma, 4)).toBe("too big");
  });
});
