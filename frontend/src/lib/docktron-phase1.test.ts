import { beforeEach, describe, expect, it } from "vitest";
import { isRtl, knownKeys, t } from "./docktron-i18n";
import { appendMemory, buildSystemPrompt, exportFiles, importFiles, listFiles, saveFile } from "./docktron-identity";
import { parseCard, splitCards } from "./docktron-cards";
import { parseInstant } from "./docktron-instant";
import { getMode } from "./docktron-safety";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("docktron i18n", () => {
  it("ar/ur are RTL, others are not", () => {
    expect(isRtl("ar")).toBe(true); expect(isRtl("ur")).toBe(true);
    expect(isRtl("bn")).toBe(false); expect(isRtl("es")).toBe(false);
  });
  it("every key has an English fallback", () => {
    for (const k of knownKeys()) expect(t(k, "en").length).toBeGreaterThan(0);
  });
});

describe("docktron identity files", () => {
  it("defaults, save, memory append, prompt, export/import round-trip", () => {
    expect(listFiles().map((f) => f.title)).toContain("SOUL.md");
    saveFile("identity", "# Identity\n\n- Name: Zed\n");
    appendMemory("likes strong tea");
    expect(buildSystemPrompt()).toContain("strong tea");
    const json = exportFiles();
    localStorage.clear();
    expect(importFiles(json)).toBe(true);
    expect(buildSystemPrompt()).toContain("strong tea");
    expect(importFiles("not json")).toBe(false);
  });
  it("scrubs secrets on save", () => {
    saveFile("memory", "password: hunter2");
    expect(buildSystemPrompt()).not.toContain("hunter2");
  });
});

describe("docktron cards", () => {
  it("parses options/confirm/sources and rejects junk", () => {
    expect(parseCard('{"kind":"options","title":"Pick","options":["a","b"]}')).toMatchObject({ kind: "options" });
    expect(parseCard('{"kind":"confirm","title":"Send?","detail":"to Sam","action":"send"}')).toMatchObject({ kind: "confirm" });
    expect(parseCard('{"kind":"sources","title":"S","sources":[{"label":"x","url":"https://example.com"}]}')).toMatchObject({ kind: "sources" });
    expect(parseCard('{"kind":"options","options":[]}')).toBeNull();
    expect(parseCard("nope")).toBeNull();
  });
  it("splits text around a card block", () => {
    const parts = splitCards('Hi\n```docktron-card\n{"kind":"list","title":"L","items":["one"]}\n```\nBye');
    expect(parts).toHaveLength(3);
    expect(parts[1]).toHaveProperty("card");
  });
});

describe("docktron instant commands", () => {
  it("mode, rename, remember, open, unknown", () => {
    expect(parseInstant("go offline").handled).toBe(true);
    expect(getMode()).toBe("offline");
    expect(parseInstant("call yourself Zed")).toMatchObject({ handled: true });
    expect(parseInstant("remember that the bins go out Tuesday").handled).toBe(true);
    expect(buildSystemPrompt()).toContain("bins go out Tuesday");
    expect(parseInstant("open safety")).toMatchObject({ navigate: "/docktron?tab=presence" });
    expect(parseInstant("write me a poem about the sea").handled).toBe(false);
  });
});
