import { beforeEach, describe, expect, it } from "vitest";
import { CONNECTORS, buildAuthUrl, connectorStatus, gmailComposeUrl, pkceChallenge, pkceVerifier, setToken } from "./docktron-connectors";
import { addMcpServer, setToolAllowed, toolNeedsApproval } from "./docktron-mcp";
import { addJob, addSpace, csvSheet, dueJobs, htmlDoc, icsEvent, markdownDoc, runJob, runSpace, slidesHtml } from "./docktron-schedule-docs";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("docktron connectors", () => {
  it("catalogue states honest limits; token status", () => {
    expect(CONNECTORS.find((c) => c.id === "gmail")?.limit).toContain("CASA");
    expect(connectorStatus("calendar")).toBe("hand-off");
    expect(connectorStatus("github")).toBe("not set up");
    setToken("github", "ghp_example");
    expect(connectorStatus("github")).toBe("connected");
  });
  it("pkce + auth url", async () => {
    const verifier = pkceVerifier();
    expect(verifier.length).toBeGreaterThan(40);
    expect(await pkceChallenge(verifier)).not.toContain("=");
    const url = await buildAuthUrl({
      authEndpoint: "https://accounts.google.com/o/oauth2/v2/auth", clientId: "abc",
      redirectUri: "http://localhost:8765/callback", scope: "drive.file", verifier,
    });
    expect(url).toContain("code_challenge_method=S256");
    expect(url).toContain("client_id=abc");
  });
  it("gmail compose scrubs secrets", () => {
    expect(decodeURIComponent(gmailComposeUrl("a@b.c", "Hi", "password: hunter2"))).not.toContain("hunter2");
  });
});

describe("docktron mcp governance", () => {
  it("https only, allowlist, write detection", () => {
    expect(() => addMcpServer("bad", "http://example.com/mcp")).toThrow(/https/);
    const s = addMcpServer("Shop", "https://example.com/mcp");
    expect(s.allowedTools).toEqual([]);
    setToolAllowed(s.id, "search_products", true);
    expect(toolNeedsApproval("search_products")).toBe(false);
    expect(toolNeedsApproval("create_order")).toBe(true);
    expect(toolNeedsApproval("delete_item")).toBe(true);
  });
});

describe("docktron schedule/docs/spaces", () => {
  it("jobs due + run", () => {
    const j = addJob("Brief", "brief", "00:01", "weather and news");
    expect(dueJobs(new Date()).map((x) => x.id)).toContain(j.id);
    expect(runJob(j.id)).toContain("Brief");
    expect(dueJobs(new Date()).map((x) => x.id)).not.toContain(j.id);
  });
  it("docs generate", () => {
    expect(markdownDoc("T", "body")).toContain("# T");
    expect(htmlDoc("T", "<script>x</script>")).not.toContain("<script>x");
    expect(csvSheet([["a", 'b"c']])).toBe('"a","b""c"');
    expect(slidesHtml("Deck", ["one", "two"])).toContain("Slide 2");
    expect(icsEvent("Dentist", new Date(2026, 11, 27, 9, 0), 30)).toContain("SUMMARY:Dentist");
  });
  it("spaces run deterministic steps", () => {
    const s = addSpace("Shop prep", "weekly shop", ["go ask-first", "plan meals"]);
    const out = runSpace(s.id);
    expect(out[0]).toContain("ask-first");
    expect(out[1]).toContain("ask in chat");
  });
});
