import { beforeEach, describe, expect, it } from "vitest";
import { getVoiceSettings, setVoiceSettings, addTranscriptLine, transcriptToSrt } from "./docktron-voice";
import {
  MODEL_CATALOGUE, activePal, activeSystemPrompt, addPal, addProvider,
  listProviders, providerBadge, ramFit, setActivePal,
} from "./docktron-providers-pals";

beforeEach(() => localStorage.clear());

describe("docktron voice settings", () => {
  it("wake phrase defaults to assistant name, opt-in off", () => {
    const v = getVoiceSettings();
    expect(v.wakeEnabled).toBe(false);
    expect(v.wakePhrase).toContain("Hey");
    expect(setVoiceSettings({ lang: "ur-PK" }).lang).toBe("ur-PK");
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
    expect(gguf.every((m) => !m.availableNow)).toBe(true);
    expect(ramFit(MODEL_CATALOGUE[0], 12)).toBe("fits");
    expect(ramFit(MODEL_CATALOGUE[0], 4)).toBe("too big");
  });
});
