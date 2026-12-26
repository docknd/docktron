import { beforeEach, expect, it, vi } from "vitest";
import { CORE_THEMES, getCoreTheme, setCoreTheme } from "./docktron-theme";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("CustomEvent", class { constructor(public type: string) {} });
});

it("Dot Core is the default and every theme persists", () => {
  expect(getCoreTheme()).toBe("dot");
  expect(CORE_THEMES.map((t) => t.id)).toEqual(["dot", "neural", "humanoid", "universe", "reactor"]);
  for (const t of CORE_THEMES) { setCoreTheme(t.id); expect(getCoreTheme()).toBe(t.id); }
  store.set("docktron.coreTheme", "bogus");
  expect(getCoreTheme()).toBe("dot");
});
