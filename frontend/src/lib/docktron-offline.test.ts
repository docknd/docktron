import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeCalls: { command: string; args: Record<string, unknown> }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: Record<string, unknown> = {}) => {
    nativeCalls.push({ command, args });
    if (command.endsWith("|offline")) {
      switch (args.action) {
        case "contact":
          return String(args.text).toLowerCase().includes("mum")
            ? { status: "ok", name: "Mum", number: "07123456789" }
            : { status: "none" };
        case "storage": return { said: "Storage: 42.0 GB free of 128 GB on this phone." };
        case "screenread": return { app: "Messages", text: "Hello Ahmad\nYour code is 482913\nMeeting at 3" };
        case "clipboardread": return { text: "password: hunter2 shopping list" };
        case "clipboardwrite": return { said: "Copied to the clipboard." };
        case "settingtoggle": return { said: "Android doesn't let apps flip Wi-Fi themselves, so I opened it for you." };
        case "brightness": return { said: "Brightness 60 percent." };
        case "dial": return { said: "Dialler ready — press call." };
        case "smsdraft": return { said: "Text draft opened — press send yourself." };
        case "whatsappdraft": return { said: "WhatsApp draft opened — press send yourself." };
        case "share": return { said: "Share sheet opened." };
        default: return { said: "Done." };
      }
    }
    // existing instant grammar plugin
    return { said: `Did ${String(args.action)}.` };
  },
}));

import {
  COMMAND_CATALOG, deleteLearnedPhrase, executeOfflineCommand, learnPhrase,
  listLearnedPhrases, listNotes, parseOfflineRoute, pendingChips, scrubVisibleText,
} from "./docktron-offline";
import { getAuditLog, setMode } from "./docktron-safety";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  nativeCalls.length = 0;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("CustomEvent", class { constructor(public type: string) {} });
});

describe("offline router parsing", () => {
  it.each([
    ["Call Mum", "call-name"],
    ["ring Dad please", "call-name"],
    ["call 07123456789", "call-number"],
    ["Text Mum saying I am on my way", "sms-draft"],
    ["WhatsApp Mum saying hello", "whatsapp-draft"],
    ["message Mum on WhatsApp saying hello", "whatsapp-draft"],
    ["turn Wi-Fi on", "setting-toggle"],
    ["brightness 60%", "brightness"],
    ["read my screen", "screen-read"],
    ["what's copied?", "clipboard-read"],
    ["copy hello there to the clipboard", "clipboard-write"],
    ["note down buy milk", "note-add"],
    ["show my notes", "note-list"],
    ["search my notes for milk", "note-search"],
    ["what's the weather in Southend?", "weather"],
    ["how much storage is left?", "storage"],
    ["remember that my keys are in the drawer", "remember"],
    ["what do you remember about keys?", "recall"],
    ["set a timer for 10 minutes", "native"],
    ["torch on", "native"],
    ["open WhatsApp", "native"],
  ])("%s -> %s", (text, action) => {
    const route = parseOfflineRoute(text);
    expect(route?.kind).toBe("command");
    expect(route?.action).toBe(action);
    expect(route?.confidence).toBeGreaterThan(0.9);
  });

  it("leaves ordinary chat to the brain", () => {
    expect(parseOfflineRoute("explain quantum computing")).toBeNull();
    expect(parseOfflineRoute("write me a poem about the sea")).toBeNull();
    expect(parseOfflineRoute("call me boss")).toBeNull();
  });

  it("clarifies instead of guessing", () => {
    const route = parseOfflineRoute("turn it up");
    expect(route?.kind).toBe("clarify");
    expect(route?.options?.map((o) => o.label)).toEqual(["Volume up", "Brightness up"]);
    expect(parseOfflineRoute("lights")?.kind).toBe("clarify");
  });

  it("catalog examples all route somewhere", () => {
    for (const item of COMMAND_CATALOG) {
      if (item.example === "Go offline") continue; // handled by instant layer
      expect(parseOfflineRoute(item.example), item.example).not.toBeNull();
    }
  });
});

describe("safety", () => {
  it.each([
    "open Monzo",
    "open my banking app",
    "log in to my bank",
    "remember my password is hunter2",
    "type my password",
    "pay my rent",
    "send money to Mum",
  ])("refuses: %s", async (text) => {
    const result = await executeOfflineCommand(text);
    expect(result?.handled).toBe(true);
    expect(result?.reply).toMatch(/won't|don't|stay out/i);
    expect(nativeCalls).toHaveLength(0);
  });

  it("scrubs codes and passwords from visible text", () => {
    const scrubbed = scrubVisibleText("code 482913 password: hunter2 card 1234 5678 9012 3456 hello");
    expect(scrubbed).not.toContain("482913");
    expect(scrubbed).not.toContain("hunter2");
    expect(scrubbed).not.toContain("1234");
    expect(scrubbed).toContain("hello");
  });

  it("call asks first, dials only after yes, and audit-logs", async () => {
    const ask = await executeOfflineCommand("Call Mum");
    expect(ask?.reply).toContain("07123456789");
    expect(pendingChips().map((c) => c.command)).toEqual(["yes", "no"]);
    expect(nativeCalls.some((c) => c.args.action === "dial")).toBe(false);
    const done = await executeOfflineCommand("yes");
    expect(done?.reply).toContain("Dialler ready");
    expect(nativeCalls.some((c) => c.args.action === "dial")).toBe(true);
    expect(getAuditLog().length).toBeGreaterThan(0);
  });

  it("no cancels a draft; nothing is sent", async () => {
    await executeOfflineCommand("Text Mum saying hello");
    const cancelled = await executeOfflineCommand("no");
    expect(cancelled?.reply).toContain("nothing was sent");
    expect(nativeCalls.some((c) => c.args.action === "smsdraft")).toBe(false);
  });

  it("WhatsApp is draft-only after approval", async () => {
    const ask = await executeOfflineCommand("WhatsApp Mum saying hello");
    expect(ask?.reply).toContain("never send it myself");
    await executeOfflineCommand("yes");
    expect(nativeCalls.some((c) => c.args.action === "whatsappdraft")).toBe(true);
  });

  it("delete asks first", async () => {
    await executeOfflineCommand("note down buy milk");
    const ask = await executeOfflineCommand("delete note about milk");
    expect(ask?.reply).toContain("Delete this note?");
    expect(listNotes()).toHaveLength(1);
    await executeOfflineCommand("yes");
    expect(listNotes()).toHaveLength(0);
  });
});

describe("learned phrasing", () => {
  it("teaches, uses, lists and deletes a phrase", async () => {
    const taught = await executeOfflineCommand("When I say lights out, I mean torch off");
    expect(taught?.reply).toContain("Learned");
    expect(listLearnedPhrases()).toHaveLength(1);
    expect(parseOfflineRoute("lights out")?.command?.action).toBe("torch");
    expect(deleteLearnedPhrase("lights out")).toBe(true);
    expect(parseOfflineRoute("lights out")).toBeNull();
  });

  it("refuses to learn a non-command or a refused command", () => {
    expect(learnPhrase("banana", "explain quantum computing")).toBeNull();
    expect(learnPhrase("bank time", "open Monzo")).toBeNull();
  });

  it("clarification choice is learned", async () => {
    await executeOfflineCommand("turn it up");
    await executeOfflineCommand("2"); // brightness up
    expect(listLearnedPhrases().some((x) => x.phrase === "turn it up")).toBe(true);
    expect(parseOfflineRoute("turn it up")?.action).toBe("brightness");
  });

  it("correction teaches the last phrase", async () => {
    await executeOfflineCommand("torch on");
    const fixed = await executeOfflineCommand("no, I meant torch off");
    expect(fixed?.reply).toContain("learned");
    expect(listLearnedPhrases().some((x) => x.phrase === "torch on")).toBe(true);
  });
});

describe("local data commands", () => {
  it("notes create/list/search offline", async () => {
    setMode("offline");
    await executeOfflineCommand("note down buy milk");
    await executeOfflineCommand("note down call the dentist");
    expect((await executeOfflineCommand("show my notes"))?.reply).toContain("buy milk");
    expect((await executeOfflineCommand("search my notes for dentist"))?.reply).toContain("dentist");
  });

  it("remember and recall, secrets refused", async () => {
    await executeOfflineCommand("remember that my keys are in the blue drawer");
    expect((await executeOfflineCommand("what do you remember about keys?"))?.reply).toContain("blue drawer");
    const secret = await executeOfflineCommand("remember that my password is hunter2");
    expect(secret?.reply).toMatch(/don't/i);
  });

  it("cached weather with timestamp in offline mode, no fetch", async () => {
    store.set("docktron.weatherCache", JSON.stringify({
      text: "Weather in Southend. Now: clear, 18 °C.", at: new Date().toISOString(), place: "Southend",
    }));
    setMode("offline");
    const result = await executeOfflineCommand("what's the weather?");
    expect(result?.reply).toContain("Southend");
    expect(result?.reply).toContain("Last fetched");
    expect(result?.reply).toContain("Offline mode");
  });

  it("screen reading hides codes", async () => {
    const result = await executeOfflineCommand("read my screen");
    expect(result?.reply).toContain("Meeting at 3");
    expect(result?.reply).not.toContain("482913");
  });

  it("clipboard read hides passwords", async () => {
    const result = await executeOfflineCommand("what's copied?");
    expect(result?.reply).not.toContain("hunter2");
    expect(result?.reply).toContain("shopping list");
  });

  it("awaiting message body completes a draft", async () => {
    const ask = await executeOfflineCommand("text Mum");
    expect(ask?.reply).toContain("What should");
    const draft = await executeOfflineCommand("I am on my way");
    expect(draft?.reply).toContain("I am on my way");
    expect(pendingChips()).toHaveLength(2);
  });
});
