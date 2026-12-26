import { useEffect, useState } from "react";

/** Core themes (Settings > Design). Dot Core is Ahmad's default screenshot look. */
export type CoreTheme = "dot" | "neural" | "humanoid" | "universe" | "reactor";
export const CORE_THEMES: { id: CoreTheme; name: string; about: string }[] = [
  { id: "dot", name: "Dot Core", about: "Default: slowly rotating cyan wireframe core with a dotted tick ring" },
  { id: "neural", name: "Neural", about: "Particle sphere with synapse threads, teal and violet" },
  { id: "humanoid", name: "Humanoid", about: "A calm particle face that brightens as it speaks" },
  { id: "universe", name: "Universe", about: "A slow spiral galaxy of stars" },
  { id: "reactor", name: "Reactor", about: "Concentric glowing rings around a bright heart" },
];
const KEY = "docktron.coreTheme";
export const CORE_THEME_EVENT = "docktron-core-theme";

export function getCoreTheme(): CoreTheme {
  try {
    const v = localStorage.getItem(KEY);
    return CORE_THEMES.some((t) => t.id === v) ? (v as CoreTheme) : "dot";
  } catch { return "dot"; }
}
export function setCoreTheme(theme: CoreTheme): void {
  try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CORE_THEME_EVENT));
}
export function useCoreTheme(): CoreTheme {
  const [theme, setTheme] = useState<CoreTheme>(() => getCoreTheme());
  useEffect(() => {
    const on = () => setTheme(getCoreTheme());
    window.addEventListener(CORE_THEME_EVENT, on);
    return () => window.removeEventListener(CORE_THEME_EVENT, on);
  }, []);
  return theme;
}
