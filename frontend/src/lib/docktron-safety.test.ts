import { describe, expect, it } from "vitest";
import { decision, isBlockedApp, scrubSecrets } from "./docktron-safety";

describe("docktron safety", () => {
  it("offline denies online actions, allows local", () => {
    expect(decision("offline", "search")).toBe("deny");
    expect(decision("offline", "local")).toBe("allow");
  });
  it("ask-first asks for online actions", () => {
    expect(decision("ask-first", "search")).toBe("ask");
    expect(decision("ask-first", "cloud-model")).toBe("ask");
  });
  it("online still asks before send/buy/post/delete", () => {
    for (const a of ["send", "buy", "post", "delete"] as const) {
      expect(decision("online", a)).toBe("ask");
    }
    expect(decision("online", "search")).toBe("allow");
  });
  it("blocks banking/password apps for Pilot", () => {
    expect(isBlockedApp("com.monzo.monzo")).toBe(true);
    expect(isBlockedApp("com.example.notes")).toBe(false);
  });
  it("scrubs secrets", () => {
    expect(scrubSecrets("password: hunter2 code 123456")).not.toContain("hunter2");
    expect(scrubSecrets("code 123456")).not.toContain("123456");
  });
});
