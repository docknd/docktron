import { describe, expect, it } from "vitest";
import { humanMicError, micBackoffMs, micErrorMessage } from "./mic-errors";

describe("mic error mapping", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])("code %i is plain English", (code) => {
    const message = micErrorMessage(code);
    expect(message.length).toBeGreaterThan(30);
    expect(message.toLowerCase()).not.toContain(`error ${code}`);
  });

  it("error 10 explains too many requests and the wake-word pause", () => {
    expect(micErrorMessage(10)).toContain("Too many speech requests");
    expect(humanMicError(new Error("Speech recognizer error 10"))).toContain("Too many speech requests");
    expect(humanMicError("microphone... speech recognition error 10")).toContain("wake word");
  });

  it("maps permission, no-match, busy and language-pack errors", () => {
    expect(humanMicError("error 9")).toContain("permission");
    expect(humanMicError("not-allowed")).toContain("permission");
    expect(micErrorMessage(7)).toContain("couldn't make out");
    expect(micErrorMessage(8)).toContain("busy");
    expect(micErrorMessage(11)).toContain("offline language pack");
    expect(micErrorMessage(12)).toContain("offline");
  });

  it("keeps already-human native messages", () => {
    const human = "Too many speech requests in a row — wait a few seconds.";
    expect(humanMicError(new Error(human))).toBe(human);
  });

  it("backoff is exponential and capped", () => {
    expect(micBackoffMs(0)).toBe(500);
    expect(micBackoffMs(1)).toBe(1000);
    expect(micBackoffMs(2)).toBe(2000);
    expect(micBackoffMs(3)).toBe(4000);
    expect(micBackoffMs(20)).toBe(8000);
  });
});
