import { beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});

it("fresh install: Dot Core, UK voice, wake word on, downloads ask first", async () => {
  const { freshDefaults, firstLaunchDone, markFirstLaunch } = await import("./docktron-defaults");
  const d = freshDefaults();
  expect(d.theme).toBe("dot");
  expect(d.voiceLang).toBe("en-GB");
  expect(d.wakeEnabled).toBe(true);
  expect(d.wakePhrase).toMatch(/^Hey /);
  expect(d.downloadsAskFirst).toBe(true);
  expect(firstLaunchDone()).toBe(false);
  markFirstLaunch("setup");
  expect(firstLaunchDone()).toBe(true);
});
