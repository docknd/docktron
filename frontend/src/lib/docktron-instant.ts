// Docktron instant commands (Phase 1): deterministic grammar checked before
// any model call, so they work offline and instantly. Phone hardware commands
// (alarm/torch/volume/...) already live in lib/commands.ts + CommandPlugin.kt;
// this layer adds Docktron's own: mode, name, memory, panels, bubble, safety.
import { audit, getAssistantName, getMode, setAssistantName, setMode, type ConnectionMode } from "./docktron-safety";
import { appendMemory } from "./docktron-identity";

export type InstantResult =
  | { handled: true; reply: string; navigate?: string }
  | { handled: false };

const MODE_WORDS: Record<string, ConnectionMode> = {
  offline: "offline", "ask first": "ask-first", "ask-first": "ask-first", online: "online",
};
const PANELS: Record<string, string> = {
  safety: "presence", presence: "presence", identity: "presence", soul: "presence",
  browser: "browser", research: "browser", memory: "browser", routines: "browser",
  connectors: "connectors", calendar: "connectors", docs: "connectors", spaces: "connectors",
  voice: "voice", models: "voice", pals: "voice",
  goals: "life", jobs: "life", tutor: "life", news: "life", podcast: "life", prices: "life",
};

export function parseInstant(raw: string): InstantResult {
  const text = raw.trim().replace(/[.!]+$/, "");
  const lower = text.toLowerCase();
  const name = getAssistantName().toLowerCase();
  const stripped = lower.startsWith(name + ",") || lower.startsWith(name + " ")
    ? text.slice(name.length).replace(/^[, ]+/, "") : text;
  const s = stripped.toLowerCase();

  let m = s.match(/^(?:go|switch|set(?: mode)?(?: to)?)\s+(offline|ask[ -]first|online)$/);
  if (m) {
    const mode = MODE_WORDS[m[1].replace("ask first", "ask-first")] ?? MODE_WORDS[m[1]];
    setMode(mode); audit("local", `mode=${mode}`, true);
    return { handled: true, reply: `Connection mode: ${mode}. Send/buy/post/delete still ask first.` };
  }
  if (/^(what(?:'s| is) (?:your|the) mode|mode\??)$/.test(s)) {
    return { handled: true, reply: `Connection mode is ${getMode()}.` };
  }
  m = stripped.match(/^(?:call yourself|your name is|rename yourself to)\s+(.{1,40})$/i);
  if (m) {
    setAssistantName(m[1]); audit("local", `rename=${m[1]}`, true);
    return { handled: true, reply: `Done — I'm ${getAssistantName()} now. The launcher label can't change, but I answer to this.` };
  }
  m = stripped.match(/^remember(?: that)?\s+(.{2,300})$/i);
  if (m) {
    appendMemory(m[1]); audit("local", "remember", true);
    return { handled: true, reply: "Saved to MEMORY.md on this phone. Edit or delete it any time in Docktron → Presence." };
  }
  m = s.match(/^(?:open|show|go to)\s+(?:the\s+)?([a-z ]+?)(?:\s+(?:panel|tab|page))?$/);
  if (m && PANELS[m[1].trim()]) {
    return { handled: true, reply: `Opening ${m[1].trim()}…`, navigate: `/docktron?tab=${PANELS[m[1].trim()]}` };
  }
  if (/^(stop|halt|kill switch|panic)$/.test(s)) {
    audit("pilot", "kill-switch (instant command)", false);
    return { handled: true, reply: "Stopped. Pilot, bubble and watches are halted from the Safety centre; approvals revoked for this session." };
  }
  if (/^(who are you|your name\??)$/.test(s)) {
    return { handled: true, reply: `I'm ${getAssistantName()}, running on your phone. Mode: ${getMode()}.` };
  }
  return { handled: false };
}
