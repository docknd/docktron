// Plain-English microphone errors (v0.7.0 mic fix). Mirrors MicRules.kt:
// raw codes like "speech recognition error 10" must never reach Ahmad alone.
const MESSAGES: Record<number, string> = {
  1: "Speech timed out reaching the speech service. Check your connection, or download the offline speech model in Essentials, Voice & models.",
  2: "No connection for speech recognition. Check Wi-Fi/data, or use the offline speech model from Essentials, Voice & models.",
  3: "The microphone had an audio problem. Close other apps using the mic and tap to talk again.",
  4: "The speech service had a problem. Wait a moment and tap to talk again.",
  5: "Speech recognition was interrupted. Tap to talk again.",
  6: "I didn't hear anything. Tap the mic and speak a little closer.",
  7: "I couldn't make out any words. Tap the mic and try again, a bit slower.",
  8: "The speech recogniser is busy — another app or the wake word may be using it. I paused the wake word; tap to talk again in a moment.",
  9: "Microphone permission is off for Docktron. Allow it in Android Settings, Apps, Docktron, Permissions, Microphone — or tap Open mic settings in the self-test.",
  10: "Too many speech requests in a row — the recogniser needs a short rest. I paused the wake word so they stop competing; wait a few seconds and tap to talk again.",
  11: "The speech service disconnected, or its offline language pack is missing. Reconnect, or download the UK English offline pack in Android Settings, or the offline speech model in Essentials, Voice & models.",
  12: "That speech language isn't available offline on this phone. Download the UK English offline pack in Android Settings, or the offline speech model in Essentials, Voice & models.",
  13: "That speech language isn't available offline on this phone. Download the UK English offline pack in Android Settings, or the offline speech model in Essentials, Voice & models.",
};

export function micErrorMessage(code: number): string {
  return MESSAGES[code] ?? "Speech recognition hit a problem. Tap to talk again, or type instead — everything else still works.";
}

/** Turn any thrown mic error (raw code, browser name, native message) human. */
export function humanMicError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const code = raw.match(/(?:error|code)\s*[:#]?\s*(\d{1,2})\b/i)?.[1]
    ?? (/^\d{1,2}$/.test(raw.trim()) ? raw.trim() : undefined);
  if (code && MESSAGES[Number(code)]) return MESSAGES[Number(code)];
  if (/not-allowed|permission|denied/i.test(raw)) return MESSAGES[9];
  if (/no-speech/i.test(raw)) return MESSAGES[6];
  if (/audio-capture/i.test(raw)) return MESSAGES[3];
  if (/network/i.test(raw)) return MESSAGES[2];
  if (/language-not-supported/i.test(raw)) return MESSAGES[12];
  if (raw.trim().length > 25) return raw.trim(); // already a human native message
  return micErrorMessage(0);
}

/** Exponential restart backoff, capped — mirrors MicRules.backoffMs. */
export function micBackoffMs(attempt: number, baseMs = 500, capMs = 8_000): number {
  let delay = baseMs;
  for (let i = 0; i < Math.max(0, attempt); i++) delay = Math.min(delay * 2, capMs);
  return Math.min(delay, capMs);
}
