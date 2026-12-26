import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async () => ({ state: "none", done: 0, lowMemory: false }),
}));
vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress: async () => ({ unregister: async () => undefined }) }));

import { PhoneHome } from "./PhoneHome";
import { loadLink } from "../lib/phone";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
});

const html = () => renderToStaticMarkup(
  <PhoneHome
    tab="chat" onTab={vi.fn()} phase="idle" log={[]} heard="" linked={false}
    link={loadLink()} onSaveLink={vi.fn()} onScan={vi.fn()} updateAvailable={false}
    draft="" onDraft={vi.fn()} onAsk={vi.fn()} onCore={vi.fn()}
    vision={false} onVision={vi.fn()} pilot={false} onPilot={vi.fn()}
    pilotCard={null} onPilotCard={vi.fn()} settings={<div>Settings</div>}
    brainSignal={0} sectionSignal={null}
  />,
).replace(/<style>.*?<\/style>/gs, "");

it("opens on the HUD core home with everything one tap away", () => {
  const home = html();
  for (const text of [
    "DOCKTRON", "Tap the core to talk", "I&#x27;m here. How can I help?",
    "Chat", "Features", "Pilot", "Self-test",
    "Ask Docktron", "Browser", "Business", "Essentials", "Settings",
    "No brain yet", "Fix",
  ]) expect(home).toContain(text);
  // The v0.3.1 home problems stay gone.
  expect(home).not.toContain("Standalone");
  expect(home).not.toContain("None of my AIs answered");
  expect(home).not.toContain("humanoid");
});
