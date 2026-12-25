import { beforeEach, describe, expect, it } from "vitest";
import { gate, htmlToText, simpleHash } from "./docktron-browser";
import { addDoc, addFact, chunkText, citationBlock, deleteFact, listFacts, ragSearch, searchFacts } from "./docktron-memory";
import { addRoutine, addTriageRule, dueRoutines, runRoutine, triage } from "./docktron-routines";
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

describe("docktron browser gate", () => {
  it("offline denies, ask-first needs confirmation", () => {
    setMode("offline"); expect(gate("search", true)).toContain("Offline");
    setMode("ask-first"); expect(gate("search", false)).toContain("Ask-first");
    expect(gate("search", true)).toBeNull();
    setMode("online"); expect(gate("browse", false)).toBeNull();
  });
  it("htmlToText strips scripts/nav; hash is stable", () => {
    const text = htmlToText("<html><body><nav>menu</nav><script>evil()</script><p>Hello world</p></body></html>");
    expect(text).toContain("Hello world"); expect(text).not.toContain("evil");
    expect(simpleHash("abc")).toBe(simpleHash("abc"));
  });
});

describe("docktron memory + RAG", () => {
  it("facts: add/search/delete tombstone, secrets refused", () => {
    const f = addFact("Passport is in the blue drawer");
    expect(f).not.toBeNull();
    expect(searchFacts("passport drawer")).toHaveLength(1);
    expect(addFact("password: hunter2")).toBeNull();
    deleteFact(f!.id);
    expect(listFacts()).toHaveLength(0);
    expect(addFact("Passport is in the blue drawer")).toBeNull(); // tombstone
  });
  it("rag: chunks, cited hits, abstains on no match", () => {
    expect(chunkText("x".repeat(2000)).length).toBeGreaterThan(1);
    addDoc("Tenancy", "The deposit is protected with the DPS scheme. Rent is due on the first of each month. " + "Filler text about gardens. ".repeat(20));
    const hits = ragSearch("when is rent due");
    expect(hits.length).toBeGreaterThan(0);
    expect(citationBlock(hits)).toContain("[1] Tenancy");
    expect(citationBlock(ragSearch("quantum chromodynamics lattice"))).toContain("won't guess");
  });
});

describe("docktron routines + triage", () => {
  it("runs deterministic steps, reports unknown, due daily", () => {
    const r = addRoutine("Morning", ["go online", "dance a jig"], "00:01");
    const out = runRoutine(r.id);
    expect(out[0]).toContain("Connection mode: online");
    expect(out[1]).toContain("skipped");
    const r2 = addRoutine("Later", ["go offline"], "00:02");
    const due = dueRoutines(new Date());
    expect(due.map((x) => x.id)).toContain(r2.id);
    expect(due.map((x) => x.id)).not.toContain(r.id); // already ran today
  });
  it("triage buckets and scrubs codes", () => {
    addTriageRule("games", "mute");
    expect(triage("Games App", "Sale", "50% off").bucket).toBe("mute");
    const urgent = triage("Bank", "Security alert", "Your code is 123456");
    expect(urgent.bucket).toBe("surface");
    expect(urgent.text).not.toContain("123456");
    expect(triage("News", "Headlines", "Stuff happened").bucket).toBe("digest");
  });
});
