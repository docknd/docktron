// Docktron Business (v0.5.0). Phone-only business admin: everything is
// stored on this phone, every outgoing message and every purchase is held
// in the Approval Queue first, and purchases are prepare-only — Ahmad pays.
// Honest limits are stated in HONEST_LIMITS and shown in the app: iMessage
// is impossible on Android, personal WhatsApp automation is not allowed
// (draft + share / Pilot with approval only), there is no MyCo Pay, and
// "50+ tools" means the MCP/OAuth connector framework plus the named
// connectors below — not 50 prebuilt integrations.
import { audit, scrubSecrets } from "./docktron-safety";

export interface Brand { name: string; tagline: string; colour: string; logoText: string; email: string; phone: string }
export interface Lead { id: string; name: string; contact: string; source: string; message: string; status: "new" | "replied" | "follow-up" | "won" | "lost"; followUp: string; at: string }
export interface Booking { id: string; title: string; client: string; start: string; minutes: number; notes: string; status: "booked" | "cancelled" }
export interface InvoiceLine { label: string; qty: number; price: number }
export interface Invoice { id: string; number: string; client: string; lines: InvoiceLine[]; deposit: number; paid: number; due: string; status: "draft" | "sent" | "paid"; at: string }
export interface RecurringJob { id: string; name: string; cadence: "daily" | "weekly" | "monthly"; time: string; instruction: string; needsInput: boolean; enabled: boolean; lastRun: string }
export interface Approval { id: string; kind: string; title: string; body: string; destination: string; status: "held" | "approved" | "rejected" | "sent" | "ready-to-pay"; at: string }
export interface ResearchItem { name: string; url: string; note: string }
export interface ResearchList { id: string; name: string; items: ResearchItem[] }
export interface BizDoc { id: string; kind: string; title: string; body: string; at: string }
export interface JobTrack { id: string; title: string; client: string; value: number; status: "quoted" | "booked" | "done" | "paid"; deadline: string }
export interface Tracker { id: string; kind: "deadline" | "vendor" | "coi"; name: string; detail: string; date: string }
export interface BankRow { date: string; description: string; amount: number }
export interface BizState {
  brand: Brand; voiceSamples: string;
  leads: Lead[]; bookings: Booking[]; invoices: Invoice[]; recurring: RecurringJob[];
  approvals: Approval[]; research: ResearchList[]; docs: BizDoc[]; jobs: JobTrack[];
  trackers: Tracker[]; bank: BankRow[]; grants: Record<string, boolean>; webhooks: Record<string, string>;
}

const KEY = "docktron.business.v1";
const empty = (): BizState => ({
  brand: { name: "", tagline: "", colour: "#0b3b39", logoText: "", email: "", phone: "" },
  voiceSamples: "", leads: [], bookings: [], invoices: [], recurring: [], approvals: [],
  research: [], docs: [], jobs: [], trackers: [], bank: [], grants: {}, webhooks: {},
});
export function loadBiz(): BizState {
  try { return { ...empty(), ...(JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<BizState>) }; }
  catch { return empty(); }
}
export function saveBiz(s: BizState): void { localStorage.setItem(KEY, JSON.stringify(s)); }
function mutate<T>(fn: (s: BizState) => T): T { const s = loadBiz(); const r = fn(s); saveBiz(s); return r; }
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `id-${Date.now()}-${Math.random()}`);
export const money = (n: number) => `£${n.toFixed(2)}`;
const today = (d = new Date()) => d.toISOString().slice(0, 10);

// ------------------------------------------------------------- branding/voice
export function setBrand(b: Partial<Brand>): Brand { return mutate((s) => { s.brand = { ...s.brand, ...b }; return s.brand; }); }
export function brandName(s = loadBiz()): string { return s.brand.name.trim() || "Your business"; }
export function brandedHeader(s = loadBiz()): string {
  const b = s.brand;
  return [brandName(s), b.tagline, [b.email, b.phone].filter(Boolean).join(" · ")].filter(Boolean).join("\n");
}
export interface VoiceStyle { greeting: string; signoff: string; friendly: boolean; short: boolean }
export function voiceStyle(samples: string): VoiceStyle {
  const text = samples.trim();
  const greet = text.match(/^(hi|hello|hey|good (?:morning|afternoon))[^.!?\n]*/im)?.[0]?.trim() || "Hi";
  const sign = text.match(/(thanks(?: so much| again)?|thank you|kind regards|best(?: wishes)?|cheers|regards)[,.!]?\s*$/im)?.[1] || "Thanks";
  return { greeting: greet, signoff: sign, friendly: /!/.test(text), short: text.length > 0 && text.length / Math.max(1, text.split(/[.!?]/).length) < 60 };
}
export function setVoiceSamples(samples: string): VoiceStyle { return mutate((s) => { s.voiceSamples = samples; return voiceStyle(samples); }); }
/** Wrap a draft in the owner's greeting/sign-off learned from pasted samples. */
export function applyVoice(body: string, s = loadBiz()): string {
  if (!s.voiceSamples.trim()) return body;
  const v = voiceStyle(s.voiceSamples);
  const core = body.trim();
  const withGreet = /^(hi|hello|hey|good )/i.test(core) ? core : `${v.greeting},\n\n${core}`;
  return /(thanks|thank you|regards|best|cheers)[,.!]?\s*$/i.test(withGreet)
    ? withGreet : `${withGreet}\n\n${v.signoff}${v.friendly ? "!" : ","}\n${brandName(s)}`;
}

// ------------------------------------------------------------- approval queue
/** Every outgoing message / purchase lands here first. Nothing sends itself. */
export function queueApproval(kind: string, title: string, body: string, destination = ""): Approval {
  const a: Approval = { id: uid(), kind, title: title.trim() || kind, body: scrubSecrets(body), destination, status: "held", at: new Date().toISOString() };
  mutate((s) => { s.approvals.unshift(a); });
  audit("send", `business approval held: ${kind} — ${a.title}`, false);
  return a;
}
export function pendingApprovals(s = loadBiz()): Approval[] { return s.approvals.filter((a) => a.status === "held"); }
export function decideApproval(id: string, approve: boolean): Approval | null {
  return mutate((s) => {
    const a = s.approvals.find((x) => x.id === id); if (!a) return null;
    // Purchases are prepare-only: approving marks them ready for Ahmad to pay.
    a.status = !approve ? "rejected" : a.kind === "purchase" ? "ready-to-pay" : "approved";
    audit(a.kind === "purchase" ? "buy" : "send", `business approval ${a.status}: ${a.title}`, approve);
    return a;
  });
}
export function markApprovalSent(id: string): void {
  mutate((s) => { const a = s.approvals.find((x) => x.id === id); if (a && a.status === "approved") a.status = "sent"; });
}
/** A webhook may only fire for an approved item, to an https URL, when granted. */
export function webhookReady(a: Approval, s = loadBiz()): string | null {
  if (a.status !== "approved") return null;
  const url = s.webhooks[a.destination] || "";
  if (!s.grants[a.destination] || !url.startsWith("https://")) return null;
  return url;
}
export async function sendApprovedWebhook(id: string): Promise<string> {
  const s = loadBiz();
  const a = s.approvals.find((x) => x.id === id);
  if (!a) return "Not found.";
  const url = webhookReady(a, s);
  if (!url) return "Held: approve it first, grant the connector, and add its https webhook URL in Connector centre.";
  const payload = a.destination === "discord" ? { content: a.body }
    : a.destination === "telegram" ? { text: a.body } : { text: a.body };
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  if (!r.ok) return `The service refused it (${r.status}). Nothing else was sent.`;
  markApprovalSent(id);
  audit("send", `business webhook sent: ${a.destination} — ${a.title}`, true);
  return `Sent to ${a.destination}.`;
}

// ------------------------------------------------------------------- leads
export function addLead(name: string, contact: string, source: string, message: string): Lead {
  const lead: Lead = { id: uid(), name: name.trim() || "New lead", contact, source: source || "manual", message, status: "new", followUp: "", at: new Date().toISOString() };
  mutate((s) => { s.leads.unshift(lead); }); return lead;
}
export function setLeadStatus(id: string, status: Lead["status"], followUp = ""): void {
  mutate((s) => { const l = s.leads.find((x) => x.id === id); if (l) { l.status = status; if (followUp) l.followUp = followUp; } });
}
export function draftLeadReply(lead: Lead, s = loadBiz()): string {
  return applyVoice(`Thanks for getting in touch${lead.source ? ` via ${lead.source}` : ""}. You asked: “${lead.message || "about our services"}”.\n\nWe can help with that. Could you tell me a little more about what you need and when suits you? I will come back with times and a clear price — no obligation.`, s);
}
export function followUpNudges(s = loadBiz(), now = new Date()): Lead[] {
  return s.leads.filter((l) => (l.status === "new" || l.status === "follow-up") &&
    (!l.followUp || l.followUp <= today(now)));
}

// --------------------------------------------------------------- scheduling
export function bookingConflicts(start: string, minutes: number, s = loadBiz(), ignoreId = ""): Booking[] {
  const a = new Date(start).getTime(), b = a + minutes * 60000;
  return s.bookings.filter((x) => x.status === "booked" && x.id !== ignoreId &&
    new Date(x.start).getTime() < b && a < new Date(x.start).getTime() + x.minutes * 60000);
}
export function addBooking(title: string, client: string, start: string, minutes = 60, notes = ""): { booking: Booking; conflicts: Booking[] } {
  const conflicts = bookingConflicts(start, minutes);
  const booking: Booking = { id: uid(), title: title.trim() || "Booking", client, start, minutes, notes, status: "booked" };
  mutate((s) => { s.bookings.push(booking); s.bookings.sort((x, y) => x.start.localeCompare(y.start)); });
  return { booking, conflicts };
}
export function moveBooking(id: string, start: string): Booking[] {
  const conflicts = bookingConflicts(start, loadBiz().bookings.find((b) => b.id === id)?.minutes ?? 60, loadBiz(), id);
  mutate((s) => { const b = s.bookings.find((x) => x.id === id); if (b) b.start = start; });
  return conflicts;
}
export function cancelBooking(id: string): void {
  mutate((s) => { const b = s.bookings.find((x) => x.id === id); if (b) b.status = "cancelled"; });
}
export function dayBeforeReminders(s = loadBiz(), now = new Date()): Booking[] {
  const tomorrow = today(new Date(now.getTime() + 86400000));
  return s.bookings.filter((b) => b.status === "booked" && b.start.slice(0, 10) === tomorrow);
}
export function confirmationDraft(b: Booking, s = loadBiz()): string {
  const when = new Date(b.start).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  return applyVoice(`Confirming your booking with ${brandName(s)}: ${b.title} on ${when} (${b.minutes} minutes).${b.notes ? ` ${b.notes}` : ""} Reply here if you need to move it.`, s);
}

// ----------------------------------------------------------------- invoices
export function invoiceTotal(inv: Invoice): number { return inv.lines.reduce((t, l) => t + l.qty * l.price, 0); }
export function invoiceBalance(inv: Invoice): number { return Math.max(0, invoiceTotal(inv) - inv.deposit - inv.paid); }
export function invoiceState(inv: Invoice, now = new Date()): "paid" | "overdue" | "part-paid" | "unpaid" | "draft" {
  if (invoiceBalance(inv) <= 0 && invoiceTotal(inv) > 0) return "paid";
  if (inv.status === "draft") return "draft";
  if (inv.due && inv.due < today(now)) return "overdue";
  return inv.deposit + inv.paid > 0 ? "part-paid" : "unpaid";
}
export function addInvoice(client: string, lines: InvoiceLine[], deposit = 0, due = ""): Invoice {
  return mutate((s) => {
    const inv: Invoice = { id: uid(), number: `INV-${String(s.invoices.length + 1).padStart(4, "0")}`,
      client: client.trim() || "Client", lines: lines.filter((l) => l.label.trim()), deposit, paid: 0, due, status: "draft", at: new Date().toISOString() };
    s.invoices.unshift(inv); return inv;
  });
}
export function setInvoice(id: string, patch: Partial<Invoice>): void {
  mutate((s) => { const i = s.invoices.find((x) => x.id === id); if (i) Object.assign(i, patch); });
}
export function invoiceText(inv: Invoice, s = loadBiz()): string {
  const rows = inv.lines.map((l) => `${l.label} × ${l.qty} @ ${money(l.price)} = ${money(l.qty * l.price)}`).join("\n");
  return `${brandedHeader(s)}\n\nInvoice ${inv.number}\nTo: ${inv.client}\n${inv.due ? `Due: ${inv.due}\n` : ""}\n${rows}\n\nTotal: ${money(invoiceTotal(inv))}\nDeposit paid: ${money(inv.deposit)}\nPaid: ${money(inv.paid)}\nBalance due: ${money(invoiceBalance(inv))}\nStatus: ${invoiceState(inv)}`;
}
export function invoiceHtml(inv: Invoice, s = loadBiz()): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const rows = inv.lines.map((l) => `<tr><td>${esc(l.label)}</td><td>${l.qty}</td><td>${money(l.price)}</td><td>${money(l.qty * l.price)}</td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${inv.number}</title></head><body style="font-family:sans-serif">` +
    `<div style="border-top:8px solid ${esc(s.brand.colour)};padding-top:12px"><h1>${esc(brandName(s))}</h1>` +
    (s.brand.logoText ? `<p><b>${esc(s.brand.logoText)}</b></p>` : "") +
    `<p>${esc(s.brand.tagline)}</p><h2>Invoice ${inv.number}</h2><p>To: ${esc(inv.client)}${inv.due ? ` · Due ${inv.due}` : ""}</p>` +
    `<table border="1" cellspacing="0" cellpadding="6"><tr><th>Item</th><th>Qty</th><th>Price</th><th>Line</th></tr>${rows}</table>` +
    `<p>Total ${money(invoiceTotal(inv))} · Deposit ${money(inv.deposit)} · Paid ${money(inv.paid)} · <b>Balance ${money(invoiceBalance(inv))}</b></p></div></body></html>`;
}
export function overdueReminderDraft(inv: Invoice, s = loadBiz()): string {
  return applyVoice(`A gentle reminder that invoice ${inv.number} for ${money(invoiceBalance(inv))} was due${inv.due ? ` on ${inv.due}` : ""}. If you have already paid, please ignore this. Otherwise, could you settle it when you get a moment, or let me know if anything looks wrong?`, s);
}

// ------------------------------------------------------------------ reviews
export const thankYouDraft = (client: string, s = loadBiz()) =>
  applyVoice(`Thank you, ${client || "so much"}, for choosing ${brandName(s)}. We really appreciate your custom and hope everything was just right.`, s);
export const reviewRequestDraft = (client: string, link = "", s = loadBiz()) =>
  applyVoice(`Hi ${client || "there"}, thanks again for choosing ${brandName(s)}. If you were happy, a short Google review helps other people find us${link ? `: ${link}` : ""}. No pressure at all if not.`, s);
export function googleReplyDraft(stars: number, reviewer: string, s = loadBiz()): string {
  return stars >= 4
    ? applyVoice(`Thank you, ${reviewer || "so much"}, for the ${stars}-star review. We are glad ${brandName(s)} could help and hope to see you again.`, s)
    : applyVoice(`Thank you for the honest feedback, ${reviewer || "and sorry we fell short"}. That is not the standard ${brandName(s)} aims for — please contact us directly so we can put it right.`, s);
}

// ---------------------------------------------------------------- recurring
export function addRecurring(name: string, cadence: RecurringJob["cadence"], time: string, instruction: string, needsInput: boolean): RecurringJob {
  const job: RecurringJob = { id: uid(), name: name.trim() || "Recurring job", cadence, time: time || "09:00", instruction, needsInput, enabled: true, lastRun: "" };
  mutate((s) => { s.recurring.unshift(job); }); return job;
}
export function dueRecurring(s = loadBiz(), now = new Date()): RecurringJob[] {
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return s.recurring.filter((j) => {
    if (!j.enabled || j.time > hhmm) return false;
    if (!j.lastRun) return true;
    const last = new Date(j.lastRun);
    if (j.cadence === "daily") return today(last) < today(now);
    if (j.cadence === "weekly") return now.getTime() - last.getTime() >= 7 * 86400000;
    return last.getMonth() !== now.getMonth() || last.getFullYear() !== now.getFullYear();
  });
}
/** Runs a due job: drafts go to the Approval Queue; input-needed jobs alert instead. */
export function runRecurring(id: string): string {
  const s = loadBiz(); const job = s.recurring.find((j) => j.id === id);
  if (!job) return "Job not found.";
  mutate((x) => { const j = x.recurring.find((y) => y.id === id); if (j) j.lastRun = new Date().toISOString(); });
  if (job.needsInput) return `⚠ “${job.name}” needs your input before it can run: ${job.instruction}`;
  queueApproval("recurring", job.name, applyVoice(job.instruction, s));
  return `“${job.name}” drafted and held in the Approval Queue — nothing sent.`;
}

// ------------------------------------------------------- research / outreach
export function addResearchList(name: string): ResearchList {
  const list: ResearchList = { id: uid(), name: name.trim() || "Research", items: [] };
  mutate((s) => { s.research.unshift(list); }); return list;
}
export function addResearchItem(listId: string, item: ResearchItem): void {
  mutate((s) => { const l = s.research.find((x) => x.id === listId); if (l) l.items.push(item); });
}
export const outreachDraft = (item: ResearchItem, offer: string, s = loadBiz()) =>
  applyVoice(`I came across ${item.name}${item.url ? ` (${item.url})` : ""} and thought ${brandName(s)} could help: ${offer}. Open to a short chat this week? No pressure either way.`, s);

// ------------------------------------------- promos, quotes, admin documents
export function saveDoc(kind: string, title: string, body: string): BizDoc {
  const doc: BizDoc = { id: uid(), kind, title, body, at: new Date().toISOString() };
  mutate((s) => { s.docs.unshift(doc); }); return doc;
}
export function promoPlan(offer: string, audience: string, dates: string, s = loadBiz()): string {
  return `${brandName(s)} promo plan\nOffer: ${offer}\nAudience: ${audience}\nWhen: ${dates}\n\n1. Announce (post + message past clients — draft held for approval)\n2. Remind halfway (one post, one story)\n3. Last call the day before it ends\n4. Thank everyone who booked; ask happy clients for a review`;
}
export function captionDrafts(offer: string, s = loadBiz()): string[] {
  return [
    `${offer} — now at ${brandName(s)}. Message us to book.`,
    `Good news: ${offer}. Limited slots, first come first served.`,
    `Thinking about it? ${offer} at ${brandName(s)} this week only.`,
  ];
}
export function quoteText(client: string, lines: InvoiceLine[], validDays = 14, s = loadBiz()): string {
  const total = lines.reduce((t, l) => t + l.qty * l.price, 0);
  return `${brandedHeader(s)}\n\nQuote for ${client}\n` +
    lines.map((l) => `${l.label} × ${l.qty} @ ${money(l.price)} = ${money(l.qty * l.price)}`).join("\n") +
    `\n\nTotal: ${money(total)}\nValid for ${validDays} days. Reply to accept and we will book you in.`;
}
export const clientBrief = (client: string, goal: string, notes: string) =>
  `Client brief — ${client}\nGoal: ${goal}\nNotes: ${notes}\nNext step: agree scope, price and date, then send the quote for approval.`;
export const timelineText = (title: string, steps: string[]) =>
  `${title} timeline\n` + steps.filter(Boolean).map((step, i) => `${i + 1}. ${step}`).join("\n");
export function meetingRecap(notes: string): string {
  const lines = notes.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const actions = lines.filter((l) => /\b(will|todo|action|send|book|call|pay|by \w+day)\b/i.test(l));
  return `Meeting recap\n\nWhat was covered:\n${lines.map((l) => `- ${l}`).join("\n")}\n\nActions:\n${(actions.length ? actions : ["- Agree next steps"]).map((l) => `- ${l.replace(/^- /, "")}`).join("\n")}`;
}
export function addJobTrack(title: string, client: string, value: number, deadline = ""): JobTrack {
  const job: JobTrack = { id: uid(), title: title.trim() || "Job", client, value, status: "quoted", deadline };
  mutate((s) => { s.jobs.unshift(job); }); return job;
}
export function jobTotals(s = loadBiz()): Record<JobTrack["status"], number> {
  const t: Record<JobTrack["status"], number> = { quoted: 0, booked: 0, done: 0, paid: 0 };
  for (const j of s.jobs) t[j.status] += j.value;
  return t;
}
export function addTracker(kind: Tracker["kind"], name: string, detail: string, date: string): Tracker {
  const t: Tracker = { id: uid(), kind, name: name.trim() || kind, detail, date };
  mutate((s) => { s.trackers.unshift(t); }); return t;
}
export function expiringTrackers(s = loadBiz(), now = new Date(), withinDays = 30): Tracker[] {
  const limit = today(new Date(now.getTime() + withinDays * 86400000));
  return s.trackers.filter((t) => t.date && t.date <= limit).sort((a, b) => a.date.localeCompare(b.date));
}

// -------------------------------------------------------- connectors and bank
export interface BizConnector { id: string; name: string; verdict: "yes" | "partial" | "no"; detail: string }
export const BUSINESS_CONNECTORS: BizConnector[] = [
  { id: "gmail", name: "Gmail / inbox", verdict: "partial", detail: "Compose hand-off with exact-payload approval. Reading needs your own Google OAuth client (public reading = verification + annual CASA). Lead drafts work from pasted inquiries today." },
  { id: "calendar", name: "Google Calendar", verdict: "partial", detail: "Local bookings here, .ics / calendar-app hand-off. Reading your calendar needs the permission/OAuth flow." },
  { id: "drive", name: "Google Drive", verdict: "partial", detail: "drive.file only — files Docktron created or you picked, with your own OAuth client." },
  { id: "slack", name: "Slack (webhook)", verdict: "yes", detail: "Team updates via your incoming-webhook URL, held for approval first." },
  { id: "discord", name: "Discord (webhook)", verdict: "yes", detail: "Team updates via your channel webhook URL, held for approval first." },
  { id: "telegram", name: "Telegram (bot webhook)", verdict: "partial", detail: "Needs your bot webhook URL; approval-first like every send." },
  { id: "whatsapp", name: "WhatsApp", verdict: "partial", detail: "Personal WhatsApp automation is not allowed. Docktron drafts; you share/send, or Pilot acts only with your approval on screen." },
  { id: "google-reviews", name: "Google reviews", verdict: "partial", detail: "Reply and request drafts here; posting needs your Google Business access — you paste/post after approval." },
  { id: "bank-csv", name: "Bank / card (CSV import)", verdict: "yes", detail: "Read-only import of a CSV you export. No bank login, no payments, nothing leaves the phone." },
  { id: "mcp", name: "MCP / OAuth tools framework", verdict: "partial", detail: "“50+ tools” = this framework plus named connectors, each granted/revoked by you — not 50 prebuilt integrations." },
];
export function setGrant(id: string, granted: boolean): void {
  mutate((s) => { s.grants[id] = granted; });
  audit("local", `business connector ${id} ${granted ? "granted" : "revoked"}`, granted);
}
export function setWebhook(id: string, url: string): void { mutate((s) => { s.webhooks[id] = url.trim(); }); }

export function parseBankCsv(csv: string): BankRow[] {
  const rows: BankRow[] = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const cells = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cells.length < 3) continue;
    const amount = Number(cells[cells.length - 1].replace(/[£$,\s]/g, ""));
    if (Number.isNaN(amount)) continue;
    rows.push({ date: cells[0], description: cells.slice(1, -1).join(", "), amount });
  }
  return rows;
}
export function importBankCsv(csv: string): { rows: number; moneyIn: number; moneyOut: number } {
  const rows = parseBankCsv(csv);
  mutate((s) => { s.bank = rows; });
  return { rows: rows.length, moneyIn: rows.filter((r) => r.amount > 0).reduce((t, r) => t + r.amount, 0),
    moneyOut: rows.filter((r) => r.amount < 0).reduce((t, r) => t - r.amount, 0) };
}

export const HONEST_LIMITS: { name: string; verdict: "yes" | "partial" | "no"; detail: string }[] = [
  { name: "iMessage", verdict: "no", detail: "Impossible on Android — Apple does not allow it. Use SMS, WhatsApp share, or email drafts instead." },
  { name: "Personal WhatsApp automation", verdict: "partial", detail: "Not allowed on a personal account. Draft + share, or Pilot with your on-screen approval only." },
  { name: "MyCo Pay", verdict: "no", detail: "No MyCo Pay integration. Invoices and payment reminders are drafts you send; you take payment your usual way." },
  { name: "50+ tools", verdict: "partial", detail: "The MCP/OAuth framework plus the named connectors in Connector centre — each granted/revoked by you. Not 50 prebuilt integrations." },
  { name: "Purchases", verdict: "partial", detail: "Prepare-only: Docktron gets everything ready and holds it in the Approval Queue. You pay — Docktron never pays." },
  { name: "Your data", verdict: "yes", detail: "Business data stays on this phone. No training on your data, no server copy. Bank data is read-only CSV import only." },
];

// --------------------------------------------------------------- daily brief
export function dailyBrief(s = loadBiz(), now = new Date()): string {
  const t = today(now);
  const lines: string[] = [`Daily brief — ${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`];
  const todays = s.bookings.filter((b) => b.status === "booked" && b.start.slice(0, 10) === t);
  lines.push(todays.length ? `Today: ${todays.map((b) => `${b.start.slice(11, 16)} ${b.title}${b.client ? ` (${b.client})` : ""}`).join("; ")}` : "Today: no bookings in Docktron.");
  const tomorrow = dayBeforeReminders(s, now);
  if (tomorrow.length) lines.push(`Tomorrow: ${tomorrow.map((b) => b.title).join(", ")} — day-before reminders ready to draft.`);
  const nudges = followUpNudges(s, now);
  if (nudges.length) lines.push(`Leads to follow up: ${nudges.map((l) => l.name).join(", ")}.`);
  const overdue = s.invoices.filter((i) => invoiceState(i, now) === "overdue");
  if (overdue.length) lines.push(`Overdue invoices: ${overdue.map((i) => `${i.number} ${money(invoiceBalance(i))}`).join(", ")}.`);
  const due = dueRecurring(s, now);
  if (due.length) lines.push(`Recurring jobs due: ${due.map((j) => j.name + (j.needsInput ? " (needs your input)" : "")).join(", ")}.`);
  const expiring = expiringTrackers(s, now, 14);
  if (expiring.length) lines.push(`Deadlines/renewals soon: ${expiring.map((x) => `${x.name} ${x.date}`).join(", ")}.`);
  const held = pendingApprovals(s).length;
  lines.push(held ? `Approval Queue: ${held} item${held === 1 ? "" : "s"} waiting for you.` : "Approval Queue: clear.");
  lines.push(s.grants.gmail || s.grants.calendar
    ? "Connected sources granted in Connector centre are included where their APIs allow; the rest above is local."
    : "Local brief (reminders, jobs, bookings). Grant Gmail/Calendar in Connector centre to add inbox/calendar where APIs allow; ask in Chat for news.");
  return lines.join("\n");
}
