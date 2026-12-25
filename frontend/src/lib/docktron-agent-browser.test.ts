import { beforeEach, describe, expect, it } from "vitest";
import {
  classifyClick, cleanSnapshot, gateNavigate, isBlockedSite, isSensitiveField,
  normalizeUrl, parseAgentAction, type Snapshot,
} from "./docktron-agent-browser";
import { setMode } from "./docktron-safety";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("agent browser safety", () => {
  it("blocks banking/payment/password sites and non-web schemes", () => {
    expect(isBlockedSite("https://www.monzo.com/login")).toBe(true);
    expect(isBlockedSite("https://paypal.com/checkout")).toBe(true);
    expect(isBlockedSite("file:///etc/passwd")).toBe(true);
    expect(isBlockedSite("https://en.wikipedia.org/wiki/Cat")).toBe(false);
  });
  it("normalizes addresses and searches bare words", () => {
    expect(normalizeUrl("example.com/x")).toBe("https://example.com/x");
    expect(normalizeUrl("cheap flights")).toContain("duckduckgo.com");
  });
  it("offline denies, ask-first needs approval, online allows", () => {
    setMode("offline"); expect(() => gateNavigate("https://example.com", true)).toThrow("Offline");
    setMode("ask-first"); expect(() => gateNavigate("https://example.com", false)).toThrow("Ask-first");
    expect(() => gateNavigate("https://example.com", true)).not.toThrow();
    setMode("online"); expect(() => gateNavigate("https://example.com", false)).not.toThrow();
    expect(() => gateNavigate("https://barclays.co.uk", true)).toThrow("Refused");
  });
  it("sensitive fields and always-ask clicks", () => {
    const base = { name: "", autocomplete: "", placeholder: "", sensitive: false };
    expect(isSensitiveField({ ...base, type: "password" })).toBe(true);
    expect(isSensitiveField({ ...base, type: "text", autocomplete: "cc-number" })).toBe(true);
    expect(isSensitiveField({ ...base, type: "text", name: "otp" })).toBe(true);
    expect(isSensitiveField({ ...base, type: "email", name: "email" })).toBe(false);
    expect(classifyClick({ text: "Buy now", label: "", type: "button", href: "" })).toBe("buy");
    expect(classifyClick({ text: "Send message", label: "", type: "submit", href: "" })).toBe("send");
    expect(classifyClick({ text: "Read more", label: "", type: "", href: "https://x" })).toBeNull();
  });
  it("snapshot scrubbing drops sensitive values and codes", () => {
    const s: Snapshot = {
      url: "https://example.com", title: "t", text: "your code is 123456",
      elements: [{ ref: "e1", tag: "input", type: "password", text: "", label: "Password",
        href: "", name: "pw", placeholder: "", autocomplete: "", sensitive: true,
        disabled: false, value: "hunter2" }],
      links: [], forms: [],
    };
    const clean = cleanSnapshot(s);
    expect(clean.text).not.toContain("123456");
    expect(clean.elements[0].value).toBeUndefined();
  });
  it("parses agent actions, rejects junk", () => {
    expect(parseAgentAction('{"action":"click","ref":"e3"}')).toEqual({ action: "click", ref: "e3", why: "" });
    expect(parseAgentAction('noise {"action":"done","answer":"ok"} tail')?.action).toBe("done");
    expect(parseAgentAction("hello")).toBeNull();
    expect(parseAgentAction('{"action":"eval","code":"x"}')).toBeNull();
  });
});
