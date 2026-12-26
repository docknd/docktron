import { beforeEach, describe, expect, it, vi } from "vitest";
import { brainStatus, failureExplanation, localReply } from "./docktron-home";
import { loadLink } from "./phone";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
});

describe("brainStatus", () => {
  it("never dead-ends when no brain is set up", () => {
    const s = brainStatus(loadLink(), { state: "none", done: 0, lowMemory: false }, false);
    expect(s.ready).toBe(false);
    expect(s.label).toBe("No brain yet");
    expect(s.detail).toContain("Tap Fix");
    expect(s.detail).toContain("Instant commands");
  });
  it("reports a ready cloud key and a ready Gemma", () => {
    const link = { ...loadLink(), openrouter: "sk-or-test" };
    expect(brainStatus(link, null, false).ready).toBe(true);
    expect(brainStatus(loadLink(), { state: "ready", done: 1, lowMemory: false }, false).label).toContain("Gemma");
    expect(brainStatus(loadLink(), null, true).label).toContain("PC");
  });
  it("is honest that a GGUF model alone is not main-chat ready", () => {
    const s = brainStatus(loadLink(), { state: "none", done: 0, lowMemory: false }, false, ["qwen.gguf"]);
    expect(s.ready).toBe(false);
    expect(s.detail).toContain("Voice & models");
  });
});

describe("localReply", () => {
  const now = new Date("2026-12-26T09:05:00");
  it("answers greetings, time, date and help with no brain", () => {
    expect(localReply("hello", "Docktron", now)).toContain("Good morning");
    expect(localReply("what's the time?", "Docktron", now)).toContain("9:05");
    expect(localReply("what day is it", "Docktron", now)).toContain("2026");
    expect(localReply("help", "Docktron", now)).toContain("Instant commands");
    expect(localReply("thanks", "Docktron", now)).toBe("You're welcome.");
  });
  it("leaves real questions to the brain", () => {
    expect(localReply("explain quantum computing", "Docktron", now)).toBeNull();
    expect(localReply("", "Docktron", now)).toBeNull();
  });
});

it("failureExplanation always offers the Fix path", () => {
  const text = failureExplanation(["OpenRouter's limit is used up for now."]);
  expect(text).toContain("limit is used up");
  expect(text).toContain("Tap Fix");
  expect(text).not.toContain("None of my AIs answered");
});
