import { useEffect, useState } from "react";

/** Two-mode HUD breakpoint: narrow = simple core, wide = BIG LAYER. */
export const WIDE_MIN_WIDTH = 600;
export type LayoutMode = "phone" | "wide";

export function layoutMode(width: number): LayoutMode {
  return width >= WIDE_MIN_WIDTH ? "wide" : "phone";
}

/** Live mode: rotation, foldables and window resizing switch with no restart. */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() =>
    typeof window === "undefined" ? "phone" : layoutMode(window.innerWidth),
  );
  useEffect(() => {
    const onResize = () => setMode(layoutMode(window.innerWidth));
    onResize();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  return mode;
}
