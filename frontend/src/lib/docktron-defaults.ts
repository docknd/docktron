import { getCoreTheme } from "./docktron-theme";
import { getVoiceSettings } from "./docktron-voice";
import { getMode } from "./docktron-safety";

/**
 * Fresh-install defaults: everything basic is ON and working, settings are
 * only for changing things. Downloads (wake model, brain model) always ask
 * first with their size, and never happen in Offline mode.
 */
export const FIRST_LAUNCH_KEY = "docktron.firstLaunchConsent";
export const WAKE_MODEL_MB = 16;
export const RECOMMENDED_MODEL = { name: "Qwen2.5 0.5B", sizeMb: 490 };

export function firstLaunchDone(): boolean {
  try { return !!localStorage.getItem(FIRST_LAUNCH_KEY); } catch { return true; }
}
export function markFirstLaunch(choice: "setup" | "later"): void {
  try { localStorage.setItem(FIRST_LAUNCH_KEY, choice); } catch { /* ignore */ }
}

export interface FreshDefaults {
  theme: string; voiceLang: string; wakeEnabled: boolean;
  wakePhrase: string; mode: string; downloadsAskFirst: boolean;
}
export function freshDefaults(): FreshDefaults {
  const voice = getVoiceSettings();
  const mode = getMode();
  return {
    theme: getCoreTheme(),
    voiceLang: voice.lang,
    wakeEnabled: voice.wakeEnabled,
    wakePhrase: voice.wakePhrase,
    mode,
    downloadsAskFirst: mode !== "online",
  };
}
