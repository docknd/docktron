import { beforeEach, describe, expect, it } from "vitest";
import {
  browserBadge, parseBrowserIntent, queueBrowserTask, recordBrowserResult,
  resultForChat, sensitiveTaskRefusal, takePendingBrowserTask,
} from "./docktron-visible-browser";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("visible browser chat intents", () => {
  it("search, open and price/fill tasks browse; normal chat does not", () => {
    expect(parseBrowserIntent("search for cheap trains to London")).toMatchObject({ kind: "search", query: "cheap trains to London" });
    expect(parseBrowserIntent("open en.wikipedia.org/wiki/Cat")).toMatchObject({ kind: "open", query: "en.wikipedia.org/wiki/Cat" });
    expect(parseBrowserIntent("check the price of a Samsung Galaxy A17")).toMatchObject({ kind: "task" });
    expect(parseBrowserIntent("fill in the form on the website")).toMatchObject({ kind: "task" });
    expect(parseBrowserIntent("what is the capital of France?")).toBeNull();
    expect(parseBrowserIntent("set a timer for 10 minutes")).toBeNull();
    expect(parseBrowserIntent("open the door")).toBeNull();
  });
  it("banking/password/card/code tasks are refused", () => {
    expect(sensitiveTaskRefusal("open my bank and check my balance")).toContain("won't browse banking");
    expect(sensitiveTaskRefusal("fill in my card number at checkout")).toBeTruthy();
    expect(sensitiveTaskRefusal("search for train times")).toBeNull();
  });
  it("badge follows stopped, paused, browsing, ready", () => {
    expect(browserBadge({ stopped: true, paused: true, visible: true })).toBe("STOPPED");
    expect(browserBadge({ paused: true, visible: true })).toBe("PAUSED");
    expect(browserBadge({ visible: true })).toBe("BROWSING");
    expect(browserBadge(null)).toBe("BROWSER READY");
  });
  it("pending task is handed off once, result carries sources", () => {
    queueBrowserTask({ kind: "search", task: "search for cats", query: "cats" });
    expect(takePendingBrowserTask()?.intent.query).toBe("cats");
    expect(takePendingBrowserTask()).toBeNull();
    recordBrowserResult({ id: "1", task: "search for cats", answer: "Cats sleep a lot.", sources: ["https://example.com/cats"], at: "" });
    expect(resultForChat({ id: "1", task: "t", answer: "A", sources: ["https://x.example"], at: "" }))
      .toContain("[1] https://x.example");
  });
});
