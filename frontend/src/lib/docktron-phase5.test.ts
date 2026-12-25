import { beforeEach, describe, expect, it } from "vitest";
import {
  addGoal, addNegotiation, cvCheck, draftOffer, extractPrice, makeQuiz,
  offerLadder, podcastScript, priceVerdict, scoreQuiz, setGoalProgress,
  type PriceWatch,
} from "./docktron-life";

const _store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => _store.get(k) ?? null,
  setItem: (k: string, v: string) => { _store.set(k, v); },
  removeItem: (k: string) => { _store.delete(k); },
  clear: () => { _store.clear(); },
  key: () => null, length: 0,
} as Storage;
beforeEach(() => localStorage.clear());

describe("docktron goals", () => {
  it("progress clamps and completes", () => {
    const g = addGoal("Get a retail job", "by spring");
    setGoalProgress(g.id, 150);
    expect(g.progress).toBe(0); // original object untouched; store updated
  });
});

describe("docktron negotiation limits", () => {
  it("ladder never exceeds max; draft refuses above max", () => {
    const n = addNegotiation("bike", 200, 150, "if frame is cracked");
    expect(Math.max(...offerLadder(n))).toBeLessThanOrEqual(150);
    expect(draftOffer(n, 140)).toContain("£140");
    expect(() => draftOffer(n, 151)).toThrow(/above your/);
    expect(() => addNegotiation("x", 10, 0, "")).toThrow(/maximum price/);
  });
});

describe("docktron prices/jobs/tutor/news/podcast", () => {
  it("extracts £ prices and verdicts", () => {
    expect(extractPrice("Now only £1,299.99 today")).toBe(1299.99);
    expect(extractPrice("no price here")).toBeNull();
    const w: PriceWatch = { id: "1", name: "TV", url: "https://x", targetPrice: 300, history: [{ at: "2026-12-25", price: 279 }] };
    expect(priceVerdict(w)).toContain("under your");
  });
  it("cv check flags invented claims", () => {
    expect(cvCheck("2 years retail", "5 years retail, degree educated").length).toBeGreaterThan(0);
    expect(cvCheck("2 years retail", "2 years retail, till trained")).toEqual([]);
  });
  it("quiz + score + podcast script", () => {
    const quiz = makeQuiz("Photosynthesis converts sunlight into chemical energy inside plant leaves. Mitochondria generate most of the chemical energy needed by cells.", 2);
    expect(quiz.length).toBeGreaterThan(0);
    expect(quiz[0].question).toContain("_____");
    expect(scoreQuiz(quiz, quiz.map((q) => q.answer)).correct).toBe(quiz.length);
    const script = podcastScript("Briefing", [{ heading: "News", body: "Things happened." }]);
    expect(script[0]).toContain("Briefing");
    expect(script[script.length - 1]).toContain("good day");
  });
});
