import { beforeEach, describe, expect, it } from "vitest";
import {
  HONEST_LIMITS, addBooking, addInvoice, addLead, addRecurring, applyVoice, bookingConflicts,
  captionDrafts, dailyBrief, decideApproval, draftLeadReply, dueRecurring, googleReplyDraft,
  importBankCsv, invoiceBalance, invoiceState, invoiceText, jobTotals, addJobTrack, loadBiz,
  moveBooking, overdueReminderDraft, parseBankCsv, pendingApprovals, queueApproval,
  quoteText, runRecurring, setBrand, setGrant, setInvoice, setVoiceSamples, webhookReady,
} from "./docktron-business";

const store = new Map<string, string>();
(globalThis as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); }, key: () => null, length: 0,
} as Storage;
beforeEach(() => store.clear());

describe("business approval-first", () => {
  it("holds every outgoing item; purchases are prepare-only", () => {
    const a = queueApproval("message", "Reply to Sam", "Hello Sam");
    expect(pendingApprovals()).toHaveLength(1);
    expect(decideApproval(a.id, true)?.status).toBe("approved");
    const buy = queueApproval("purchase", "Buy labels", "£12 labels");
    expect(decideApproval(buy.id, true)?.status).toBe("ready-to-pay");
    const no = queueApproval("message", "Nope", "x");
    expect(decideApproval(no.id, false)?.status).toBe("rejected");
  });
  it("webhook needs approval + grant + https", () => {
    const a = queueApproval("team", "Update", "Done today", "slack");
    expect(webhookReady(a)).toBeNull();
    decideApproval(a.id, true);
    const approved = loadBiz().approvals[0];
    expect(webhookReady(approved)).toBeNull(); // not granted, no URL
    setGrant("slack", true);
    const s = loadBiz(); s.webhooks.slack = "https://hooks.example.com/x";
    expect(webhookReady(approved, s)).toContain("https://");
  });
  it("states honest limits plainly", () => {
    const by = Object.fromEntries(HONEST_LIMITS.map((h) => [h.name, h.verdict]));
    expect(by["iMessage"]).toBe("no");
    expect(by["MyCo Pay"]).toBe("no");
    expect(by["Personal WhatsApp automation"]).toBe("partial");
    expect(by["50+ tools"]).toBe("partial");
  });
});

describe("leads, scheduling, invoices", () => {
  it("lead draft uses brand + voice samples", () => {
    setBrand({ name: "Dock Repairs" });
    setVoiceSamples("Hi there,\n\nThanks so much!");
    const lead = addLead("Sam", "sam@x.y", "website", "Can you fix a door?");
    const draft = draftLeadReply(lead);
    expect(draft).toContain("Hi there");
    expect(draft).toContain("Dock Repairs");
    expect(applyVoice("Body")).toContain("Thanks so much");
  });
  it("bookings detect conflicts, move and brief", () => {
    const { booking } = addBooking("Job A", "Sam", "2026-12-27T09:00", 60);
    expect(bookingConflicts("2026-12-27T09:30", 60)).toHaveLength(1);
    expect(moveBooking(booking.id, "2026-12-27T11:00")).toHaveLength(0);
    expect(dailyBrief(loadBiz(), new Date("2026-12-27T08:00"))).toContain("Job A");
  });
  it("invoice totals, deposit, overdue and reminder draft", () => {
    setBrand({ name: "Dock Repairs" });
    const inv = addInvoice("Sam", [{ label: "Labour", qty: 2, price: 50 }], 20, "2020-01-01");
    setInvoice(inv.id, { status: "sent" });
    const saved = loadBiz().invoices[0];
    expect(invoiceBalance(saved)).toBe(80);
    expect(invoiceState(saved)).toBe("overdue");
    expect(invoiceText(saved)).toContain("Dock Repairs");
    expect(overdueReminderDraft(saved)).toContain(inv.number);
  });
});

describe("recurring, reviews, admin, bank", () => {
  it("recurring due + input alert + draft to queue", () => {
    addRecurring("Morning post", "daily", "00:01", "Post today's offer", false);
    addRecurring("Stock check", "daily", "00:01", "How many left?", true);
    const due = dueRecurring(loadBiz(), new Date());
    expect(due).toHaveLength(2);
    expect(runRecurring(due.find((j) => j.needsInput)!.id)).toContain("needs your input");
    expect(runRecurring(due.find((j) => !j.needsInput)!.id)).toContain("Approval Queue");
    expect(pendingApprovals()).toHaveLength(1);
  });
  it("review replies and captions/quotes carry the brand", () => {
    setBrand({ name: "Dock Repairs" });
    expect(googleReplyDraft(5, "Jo")).toContain("5-star");
    expect(googleReplyDraft(2, "Jo")).toContain("put it right");
    expect(captionDrafts("20% off")[0]).toContain("Dock Repairs");
    expect(quoteText("Sam", [{ label: "Door", qty: 1, price: 80 }])).toContain("£80.00");
  });
  it("job totals and read-only bank CSV", () => {
    addJobTrack("Door", "Sam", 120);
    expect(jobTotals().quoted).toBe(120);
    const rows = parseBankCsv("date,description,amount\n2026-12-01,Client payment,120\n2026-12-02,Materials,-40");
    expect(rows).toHaveLength(2);
    expect(importBankCsv("date,description,amount\n2026-12-01,Pay,120\n2026-12-02,Shop,-40"))
      .toEqual({ rows: 2, moneyIn: 120, moneyOut: 40 });
  });
});
