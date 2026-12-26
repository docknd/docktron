// Docktron Business (v0.5.0): cards per feature, Approval Queue first.
// Everything outgoing is drafted here and held for Ahmad's approval;
// purchases are prepare-only. Honest limits are shown, not hidden.
import { useState } from "react";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";
import {
  BUSINESS_CONNECTORS, HONEST_LIMITS, addBooking, addInvoice, addJobTrack, addLead,
  addRecurring, addResearchItem, addResearchList, addTracker, applyVoice, brandName,
  cancelBooking, captionDrafts, clientBrief, confirmationDraft, dailyBrief, decideApproval,
  draftLeadReply, expiringTrackers, followUpNudges, googleReplyDraft, importBankCsv,
  invoiceBalance, invoiceHtml, invoiceState, invoiceText, invoiceTotal, jobTotals, loadBiz,
  meetingRecap, money, moveBooking, overdueReminderDraft, outreachDraft, pendingApprovals,
  promoPlan, queueApproval, quoteText, reviewRequestDraft, runRecurring, saveDoc, sendApprovedWebhook,
  setBrand, setGrant, setInvoice, setLeadStatus, setVoiceSamples, setWebhook, thankYouDraft,
  timelineText, voiceStyle, type BizState,
} from "../../lib/docktron-business";
import { printAsPdf } from "../../lib/docktron-schedule-docs";
import { queueBrowserTask } from "../../lib/docktron-visible-browser";

type Sec = "queue" | "brief" | "leads" | "schedule" | "invoices" | "reviews" | "recurring"
  | "team" | "brand" | "research" | "promos" | "admin" | "connectors" | "bank" | "limits";

export function BusinessPanel(p: { onOpenBrowser: () => void }) {
  const [sec, setSec] = useState<Sec>("queue");
  const [, setTick] = useState(0);
  const [f, setF] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const s: BizState = loadBiz();
  const get = (k: string) => f[k] ?? "";
  const set = (k: string, v: string) => setF((old) => ({ ...old, [k]: v }));
  const refresh = (msg = "") => { setNote(msg); setTick((t) => t + 1); };
  const held = pendingApprovals(s).length;
  const heldDraft = (kind: string, title: string, body: string, dest = "") => {
    queueApproval(kind, title, body, dest);
    refresh(`Held in the Approval Queue: “${title}”. Nothing has been sent.`);
  };
  const share = async (title: string, text: string) => {
    try {
      if (navigator.share) await navigator.share({ title, text });
      else { await navigator.clipboard.writeText(text); refresh("Copied — paste it where you want to send it."); }
    } catch { /* user closed the share sheet */ }
  };
  const input = (k: string, label: string, ph = "", type = "text") => (
    <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>{label}
      <input type={type} style={inputStyle} value={get(k)} placeholder={ph}
        onChange={(e) => set(k, e.target.value)} /></label>
  );
  const area = (k: string, label: string, ph = "") => (
    <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>{label}
      <textarea style={{ ...inputStyle, minHeight: 70 }} value={get(k)} placeholder={ph}
        onChange={(e) => set(k, e.target.value)} /></label>
  );
  const lines = (raw: string) => raw.split(/\n+/).map((l) => {
    const [label, qty, price] = l.split("|").map((x) => x.trim());
    return { label: label ?? "", qty: Number(qty) || 1, price: Number(price) || 0 };
  }).filter((l) => l.label);

  const cards: [Sec, string, string][] = [
    ["queue", `✅ Approval Queue${held ? ` (${held} waiting)` : ""}`, "Every outgoing message and purchase is held here first. Approve, reject, then share/send."],
    ["brief", "☀️ Daily brief", "Bookings, leads, overdue invoices, recurring jobs and deadlines — local, plus connected sources where granted."],
    ["leads", "🧲 Leads", "Capture inbox/website/social inquiries, draft replies, follow-up nudges."],
    ["schedule", "📅 Scheduling", "Book, move and cancel local bookings, spot clashes, day-before reminders, confirmation drafts."],
    ["invoices", "🧾 Invoices", "Draft invoices, deposits, paid/unpaid/overdue, reminder drafts, export/share as text, HTML or PDF."],
    ["reviews", "⭐ Reviews", "Thank-you and review-request drafts, Google review reply drafts."],
    ["recurring", "🔁 Recurring jobs", "Plain-language jobs on a schedule. Drafts go to the queue; jobs needing input alert you."],
    ["team", "👥 Team updates", "Slack/Discord/Telegram webhook drafts — approval first, then send."],
    ["brand", "🎨 Branding & voice", "Business name, logo text, colours on drafts/docs/invoices. Voice matching from pasted samples."],
    ["research", "🔎 Research & outreach", "Research in the visible Browser tab, save lists, draft outreach."],
    ["promos", "📣 Promos & quotes", "Promo planner, social captions, quote builder."],
    ["admin", "🗂️ Admin", "Client briefs, timelines, meeting recaps, job tracker totals, deadline/vendor/COI tracker."],
    ["connectors", "🔌 Connector centre", "Grant or revoke each app. Named connectors + MCP/OAuth framework — honest verdicts."],
    ["bank", "🏦 Bank CSV (read-only)", "Import a bank/card CSV you exported. No login, no payments, nothing leaves the phone."],
    ["limits", "⚖️ Honest limits", "What Docktron cannot do: iMessage, personal WhatsApp automation, MyCo Pay, 50 prebuilt tools."],
  ];

  return (
    <div>
      <div className="dh-cards">
        {cards.map(([id, title, blurb]) => (
          <button key={id} type="button" className={`dh-card ${sec === id ? "active" : ""} ${id === "queue" ? "hero" : ""}`}
            onClick={() => setSec(id)} aria-expanded={sec === id}>
            <b>{title}</b><span>{blurb}</span>
          </button>
        ))}
      </div>
      {note && <p role="status" style={{ fontSize: 14 }}>{note}</p>}

      {sec === "queue" && (
        <Section title="Approval Queue" hint="Nothing leaves Docktron without your tap here. Purchases are prepare-only: approving marks them ready for you to pay — Docktron never pays.">
          {s.approvals.length === 0 && <Note>Queue is empty. Drafts from Leads, Invoices, Reviews, Team and Recurring jobs land here.</Note>}
          {s.approvals.map((a) => (
            <div key={a.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{a.title}</b> <small>· {a.kind}{a.destination ? ` → ${a.destination}` : ""} · {a.status}</small>
              <p style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{a.body}</p>
              <Row>
                {a.status === "held" && <>
                  <Btn onClick={() => refresh(decideApproval(a.id, true)?.status === "ready-to-pay"
                    ? "Ready for you to pay — Docktron does not pay." : "Approved. Now share it, or send it if it has a webhook.")}>Approve</Btn>
                  <GhostBtn onClick={() => { decideApproval(a.id, false); refresh("Rejected and kept here for the record."); }}>Reject</GhostBtn>
                </>}
                {(a.status === "approved" || a.status === "ready-to-pay") &&
                  <GhostBtn onClick={() => void share(a.title, a.body)}>Share / copy</GhostBtn>}
                {a.status === "approved" && a.destination &&
                  <Btn onClick={() => void sendApprovedWebhook(a.id).then(refresh)}>Send to {a.destination}</Btn>}
              </Row>
            </div>
          ))}
          {input("buyTitle", "Prepare a purchase (held, you pay)", "e.g. Labels from Amazon")}
          {input("buyDetail", "Details / link / price", "£12, link…")}
          <Row><Btn onClick={() => heldDraft("purchase", get("buyTitle") || "Purchase", get("buyDetail"))}>Hold purchase for approval</Btn></Row>
        </Section>
      )}

      {sec === "brief" && (
        <Section title="Daily brief" hint="Local by default: bookings, reminders, jobs and deadlines on this phone. Grant Gmail/Calendar in Connector centre to add inbox/calendar where their APIs allow; ask in Chat for news.">
          <p style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{dailyBrief(s)}</p>
          <Row>
            <GhostBtn onClick={() => void share("Daily brief", dailyBrief(s))}>Share brief</GhostBtn>
            <GhostBtn onClick={() => { queueBrowserTask({ kind: "search", task: "Search for today's top news", query: "today's top news" }); p.onOpenBrowser(); }}>News in Browser tab</GhostBtn>
          </Row>
        </Section>
      )}

      {sec === "leads" && (
        <Section title="Lead capture" hint="Paste an inquiry from your inbox, website or socials (connected sources add leads where their APIs allow). Replies are drafts, held for approval.">
          {input("leadName", "Name")}{input("leadContact", "Contact (email/phone)")}
          {input("leadSource", "Source", "website / Instagram / email…")}
          {area("leadMsg", "Their message")}
          <Row><Btn onClick={() => { addLead(get("leadName"), get("leadContact"), get("leadSource"), get("leadMsg")); refresh("Lead saved."); }}>Save lead</Btn></Row>
          {followUpNudges(s).length > 0 && <Note>Follow-up nudges due: {followUpNudges(s).map((l) => l.name).join(", ")}.</Note>}
          {s.leads.map((l) => (
            <div key={l.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{l.name}</b> <small>· {l.source} · {l.status}{l.followUp ? ` · follow up ${l.followUp}` : ""}</small>
              <p style={{ fontSize: 14 }}>{l.message}</p>
              <Row>
                <Btn onClick={() => heldDraft("lead-reply", `Reply to ${l.name}`, draftLeadReply(l, s), l.contact)}>Draft reply → queue</Btn>
                <GhostBtn onClick={() => { setLeadStatus(l.id, "follow-up", new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)); refresh("Follow-up nudge set for 2 days."); }}>Nudge in 2 days</GhostBtn>
                <GhostBtn onClick={() => { setLeadStatus(l.id, "won"); refresh("Marked won."); }}>Won</GhostBtn>
                <GhostBtn onClick={() => { setLeadStatus(l.id, "lost"); refresh("Marked lost."); }}>Lost</GhostBtn>
              </Row>
            </div>
          ))}
        </Section>
      )}

      {sec === "schedule" && (
        <Section title="Scheduling" hint="Local calendar in Docktron. Clashes are flagged, never hidden. Confirmations are drafts held for approval; export a booking to your calendar app from Essentials, Connectors.">
          {input("bkTitle", "Booking", "e.g. Door repair")}{input("bkClient", "Client")}
          {input("bkStart", "Starts", "", "datetime-local")}{input("bkMins", "Minutes", "60", "number")}
          <Row><Btn onClick={() => {
            if (!get("bkStart")) { refresh("Pick a date and time first."); return; }
            const r = addBooking(get("bkTitle"), get("bkClient"), get("bkStart"), Number(get("bkMins")) || 60);
            refresh(r.conflicts.length ? `Booked — but it clashes with ${r.conflicts.map((c) => c.title).join(", ")}.` : "Booked, no clash.");
          }}>Book it</Btn></Row>
          {s.bookings.filter((b) => b.status === "booked").map((b) => (
            <div key={b.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{b.title}</b> <small>· {b.client} · {b.start.replace("T", " ")} · {b.minutes} min</small>
              <Row>
                <GhostBtn onClick={() => heldDraft("confirmation", `Confirm ${b.title}`, confirmationDraft(b, s), b.client)}>Confirmation draft → queue</GhostBtn>
                <GhostBtn onClick={() => heldDraft("reminder", `Day-before reminder: ${b.title}`, confirmationDraft(b, s), b.client)}>Day-before reminder → queue</GhostBtn>
                <GhostBtn onClick={() => { const c = moveBooking(b.id, new Date(new Date(b.start).getTime() + 86400000).toISOString().slice(0, 16)); refresh(c.length ? `Moved a day later — clashes with ${c[0].title}.` : "Moved a day later."); }}>Move +1 day</GhostBtn>
                <GhostBtn onClick={() => { cancelBooking(b.id); refresh("Cancelled."); }}>Cancel</GhostBtn>
              </Row>
            </div>
          ))}
        </Section>
      )}

      {sec === "invoices" && (
        <Section title="Invoices" hint="One line per item: Label | qty | price. Deposits and part-payments tracked; overdue flagged; reminders held for approval.">
          {input("invClient", "Client")}{area("invLines", "Items", "Labour | 2 | 50\nParts | 1 | 25")}
          {input("invDeposit", "Deposit paid (£)", "0", "number")}{input("invDue", "Due date", "", "date")}
          <Row><Btn onClick={() => { const inv = addInvoice(get("invClient"), lines(get("invLines")), Number(get("invDeposit")) || 0, get("invDue")); refresh(`Draft ${inv.number} saved, total ${money(invoiceTotal(inv))}.`); }}>Save draft invoice</Btn></Row>
          {s.invoices.map((inv) => (
            <div key={inv.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{inv.number}</b> <small>· {inv.client} · {invoiceState(inv)} · total {money(invoiceTotal(inv))} · balance {money(invoiceBalance(inv))}{inv.due ? ` · due ${inv.due}` : ""}</small>
              <Row>
                <GhostBtn onClick={() => heldDraft("invoice", `Send ${inv.number} to ${inv.client}`, invoiceText(inv, s), inv.client)}>Send draft → queue</GhostBtn>
                <GhostBtn onClick={() => download(`${inv.number}.txt`, invoiceText(inv, s))}>Export text</GhostBtn>
                <GhostBtn onClick={() => download(`${inv.number}.html`, invoiceHtml(inv, s), "text/html")}>Export branded HTML</GhostBtn>
                <GhostBtn onClick={() => printAsPdf(inv.number, invoiceText(inv, s))}>PDF (print sheet)</GhostBtn>
                {invoiceState(inv) === "overdue" &&
                  <Btn onClick={() => heldDraft("invoice-reminder", `Overdue reminder ${inv.number}`, overdueReminderDraft(inv, s), inv.client)}>Reminder draft → queue</Btn>}
                <GhostBtn onClick={() => { setInvoice(inv.id, { status: "sent" }); refresh("Marked sent."); }}>Mark sent</GhostBtn>
                <GhostBtn onClick={() => { setInvoice(inv.id, { paid: invoiceBalance(inv) + inv.paid, status: "paid" }); refresh("Marked paid in full."); }}>Mark paid</GhostBtn>
              </Row>
            </div>
          ))}
        </Section>
      )}

      {sec === "reviews" && (
        <Section title="Reviews" hint="Drafts only — posting a Google reply needs your Google Business access, so you paste it after approval.">
          {input("revClient", "Client / reviewer")}{input("revLink", "Your Google review link (optional)")}
          {input("revStars", "Stars for a reply draft", "5", "number")}
          <Row>
            <Btn onClick={() => heldDraft("review", `Thank ${get("revClient")}`, thankYouDraft(get("revClient"), s))}>Thank-you → queue</Btn>
            <Btn onClick={() => heldDraft("review", `Review request: ${get("revClient")}`, reviewRequestDraft(get("revClient"), get("revLink"), s))}>Review request → queue</Btn>
            <Btn onClick={() => heldDraft("review", `Google reply (${get("revStars") || 5}★)`, googleReplyDraft(Number(get("revStars")) || 5, get("revClient"), s))}>Google reply → queue</Btn>
          </Row>
        </Section>
      )}

      {sec === "recurring" && (
        <Section title="Recurring jobs" hint="Plain language, on a schedule. When Docktron opens and a job is due, its draft goes to the Approval Queue — or it alerts you if it needs your input first. No server, so no silent sending.">
          {input("recName", "Job name", "e.g. Monday offer post")}
          <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>How often
            <select style={inputStyle} value={get("recCadence") || "weekly"} onChange={(e) => set("recCadence", e.target.value)}>
              <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
            </select></label>
          {input("recTime", "Time", "09:00", "time")}
          {area("recWhat", "What should it draft?", "Post this week's offer…")}
          <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>
            <input type="checkbox" checked={get("recInput") === "1"} onChange={(e) => set("recInput", e.target.checked ? "1" : "")} />
            {" "}Alert me for input before it runs</label>
          <Row><Btn onClick={() => { addRecurring(get("recName"), (get("recCadence") || "weekly") as "daily" | "weekly" | "monthly", get("recTime"), get("recWhat"), get("recInput") === "1"); refresh("Recurring job saved."); }}>Save recurring job</Btn></Row>
          {s.recurring.map((j) => (
            <div key={j.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{j.name}</b> <small>· {j.cadence} {j.time}{j.needsInput ? " · needs your input" : ""}</small>
              <p style={{ fontSize: 14 }}>{j.instruction}</p>
              <Row><GhostBtn onClick={() => refresh(runRecurring(j.id))}>Run now</GhostBtn></Row>
            </div>
          ))}
        </Section>
      )}

      {sec === "team" && (
        <Section title="Team / group updates" hint="Slack, Discord and Telegram work through webhook URLs you add in Connector centre. Every update is held for approval, then sent. WhatsApp: draft + share only (personal automation is not allowed).">
          <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>Send to
            <select style={inputStyle} value={get("teamDest") || "slack"} onChange={(e) => set("teamDest", e.target.value)}>
              <option value="slack">Slack</option><option value="discord">Discord</option>
              <option value="telegram">Telegram</option><option value="whatsapp">WhatsApp (draft + share)</option>
            </select></label>
          {area("teamMsg", "Update", "Today's jobs done; tomorrow starts at 9…")}
          <Row><Btn onClick={() => heldDraft("team", `Team update → ${get("teamDest") || "slack"}`,
            applyVoice(get("teamMsg"), s), get("teamDest") || "slack")}>Draft update → queue</Btn></Row>
        </Section>
      )}

      {sec === "brand" && (
        <Section title="Branding & voice" hint="Your name, logo text and colour appear on invoice/quote headers and draft sign-offs. Paste 2–3 messages you wrote and drafts will match your greeting and sign-off. Samples stay on this phone; no training on your data.">
          {input("brName", "Business name", brandName(s))}{input("brTag", "Tagline", s.brand.tagline)}
          {input("brLogo", "Logo text / initials", s.brand.logoText)}
          {input("brColour", "Brand colour", s.brand.colour || "#0b3b39", "color")}
          {input("brEmail", "Email", s.brand.email)}{input("brPhone", "Phone", s.brand.phone)}
          <Row><Btn onClick={() => { setBrand({ name: get("brName") || s.brand.name, tagline: get("brTag"), logoText: get("brLogo"),
            colour: get("brColour") || s.brand.colour, email: get("brEmail"), phone: get("brPhone") }); refresh("Branding saved — new drafts and invoices use it."); }}>Save branding</Btn></Row>
          {area("voiceSamples", "Your writing samples", "Paste messages in your own voice…")}
          <Row><Btn onClick={() => { const v = setVoiceSamples(get("voiceSamples")); refresh(`Voice matched: greeting “${v.greeting}”, sign-off “${v.signoff}”${v.friendly ? ", friendly" : ""}${v.short ? ", short and direct" : ""}.`); }}>Match my voice</Btn></Row>
          <Note>Current style: greeting “{voiceStyle(s.voiceSamples).greeting}”, sign-off “{voiceStyle(s.voiceSamples).signoff}”.</Note>
        </Section>
      )}

      {sec === "research" && (
        <Section title="Research & outreach lists" hint="Research runs in the visible Browser tab where you can watch and take over. Save what you find here; outreach is drafted and held for approval.">
          {input("resQuery", "Research in the browser", "e.g. cafes in Southend needing a website")}
          <Row><Btn onClick={() => { if (!get("resQuery")) { refresh("Type what to research first."); return; }
            queueBrowserTask({ kind: "search", task: `Search for ${get("resQuery")}`, query: get("resQuery") }); p.onOpenBrowser(); }}>Research in Browser tab</Btn></Row>
          {input("listName", "New saved list", "e.g. Local cafes")}
          <Row><GhostBtn onClick={() => { addResearchList(get("listName")); refresh("List saved."); }}>Create list</GhostBtn></Row>
          {s.research.map((list) => (
            <div key={list.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{list.name}</b> <small>· {list.items.length} saved</small>
              {list.items.map((item, i) => (
                <div key={i} style={{ fontSize: 14, marginTop: 6 }}>{item.name} {item.url && <small>{item.url}</small>} {item.note && <small>— {item.note}</small>}
                  <Row><GhostBtn onClick={() => heldDraft("outreach", `Outreach: ${item.name}`, outreachDraft(item, get("offer") || "our services", s))}>Outreach draft → queue</GhostBtn></Row>
                </div>
              ))}
              {input(`item-${list.id}`, "Add: name | url | note", "Cafe One | cafe.example | busy weekends")}
              <Row><GhostBtn onClick={() => { const [name, url, note] = get(`item-${list.id}`).split("|").map((x) => x.trim());
                if (name) { addResearchItem(list.id, { name, url: url ?? "", note: note ?? "" }); refresh("Saved to list."); } }}>Add to list</GhostBtn></Row>
            </div>
          ))}
          {input("offer", "Your offer (used in outreach drafts)", "a simple website and online booking")}
        </Section>
      )}

      {sec === "promos" && (
        <Section title="Promos, captions & quotes" hint="Plans and drafts stay local; anything you post or send goes through the Approval Queue.">
          {input("promoOffer", "Offer", "20% off first booking")}{input("promoAud", "Audience", "past clients")}
          {input("promoDates", "When", "this week")}
          <Row>
            <Btn onClick={() => { saveDoc("promo", `Promo: ${get("promoOffer")}`, promoPlan(get("promoOffer"), get("promoAud"), get("promoDates"), s)); refresh("Promo plan saved under Admin documents."); }}>Save promo plan</Btn>
            <GhostBtn onClick={() => { captionDrafts(get("promoOffer"), s).forEach((c, i) => queueApproval("caption", `Caption ${i + 1}: ${get("promoOffer")}`, c)); refresh("3 captions held in the Approval Queue."); }}>3 captions → queue</GhostBtn>
          </Row>
          {input("quoteClient", "Quote for")}{area("quoteLines", "Quote items", "Door repair | 1 | 80")}
          <Row><Btn onClick={() => heldDraft("quote", `Quote for ${get("quoteClient")}`, quoteText(get("quoteClient"), lines(get("quoteLines")), 14, s), get("quoteClient"))}>Quote draft → queue</Btn></Row>
        </Section>
      )}

      {sec === "admin" && (
        <Section title="Admin" hint="Briefs, timelines and recaps are saved on this phone. Job totals and renewal trackers feed the Daily brief.">
          {input("briefClient", "Client brief: client")}{input("briefGoal", "Goal")}{area("briefNotes", "Notes")}
          <Row><GhostBtn onClick={() => { saveDoc("brief", `Brief: ${get("briefClient")}`, clientBrief(get("briefClient"), get("briefGoal"), get("briefNotes"))); refresh("Client brief saved."); }}>Save client brief</GhostBtn></Row>
          {input("tlTitle", "Timeline title")}{area("tlSteps", "Steps, one per line")}
          <Row><GhostBtn onClick={() => { saveDoc("timeline", get("tlTitle") || "Timeline", timelineText(get("tlTitle") || "Job", get("tlSteps").split(/\n+/))); refresh("Timeline saved."); }}>Save timeline</GhostBtn></Row>
          {area("recapNotes", "Meeting notes → recap")}
          <Row><GhostBtn onClick={() => { saveDoc("recap", "Meeting recap", meetingRecap(get("recapNotes"))); refresh("Meeting recap saved with actions pulled out."); }}>Make recap</GhostBtn></Row>
          {input("jobTitle", "Job tracker: job")}{input("jobClient", "Client")}{input("jobValue", "Value (£)", "0", "number")}{input("jobDeadline", "Deadline", "", "date")}
          <Row><Btn onClick={() => { addJobTrack(get("jobTitle"), get("jobClient"), Number(get("jobValue")) || 0, get("jobDeadline")); refresh("Job tracked."); }}>Track job</Btn></Row>
          <Note>Job totals — quoted {money(jobTotals(s).quoted)} · booked {money(jobTotals(s).booked)} · done {money(jobTotals(s).done)} · paid {money(jobTotals(s).paid)}.</Note>
          {s.jobs.map((j) => <p key={j.id} style={{ fontSize: 14 }}>{j.title} · {j.client} · {money(j.value)} · {j.status}{j.deadline ? ` · by ${j.deadline}` : ""}</p>)}
          <label style={{ display: "block", marginTop: 8, fontSize: 13 }}>Tracker kind
            <select style={inputStyle} value={get("trkKind") || "deadline"} onChange={(e) => set("trkKind", e.target.value)}>
              <option value="deadline">Deadline</option><option value="vendor">Vendor renewal</option><option value="coi">COI / insurance certificate</option>
            </select></label>
          {input("trkName", "Name", "e.g. Public liability insurance")}{input("trkDetail", "Detail")}{input("trkDate", "Date", "", "date")}
          <Row><Btn onClick={() => { addTracker((get("trkKind") || "deadline") as "deadline" | "vendor" | "coi", get("trkName"), get("trkDetail"), get("trkDate")); refresh("Tracker saved — it will show in the Daily brief before it expires."); }}>Save tracker</Btn></Row>
          {expiringTrackers(s).map((t) => <p key={t.id} style={{ fontSize: 14 }}>⚠ {t.kind}: {t.name} — {t.date} {t.detail}</p>)}
          {s.docs.map((d) => (
            <div key={d.id} style={{ borderTop: "1px solid var(--color-border)", padding: "10px 0" }}>
              <b>{d.title}</b> <small>· {d.kind}</small>
              <p style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{d.body}</p>
              <Row><GhostBtn onClick={() => download(`${d.title}.txt`, d.body)}>Export</GhostBtn>
                <GhostBtn onClick={() => void share(d.title, d.body)}>Share / copy</GhostBtn></Row>
            </div>
          ))}
        </Section>
      )}

      {sec === "connectors" && (
        <Grid>
          {BUSINESS_CONNECTORS.map((c) => (
            <Section key={c.id} title={`${c.name} — ${c.verdict === "yes" ? "YES" : c.verdict === "partial" ? "PARTIAL" : "NO"}`} hint={c.detail}>
              <Row>
                {s.grants[c.id]
                  ? <GhostBtn onClick={() => { setGrant(c.id, false); refresh(`${c.name} revoked. Docktron will not use it.`); }}>Revoke</GhostBtn>
                  : <Btn onClick={() => { setGrant(c.id, true); refresh(`${c.name} granted. Sends still need Approval Queue approval.`); }}>Grant</Btn>}
                <small>{s.grants[c.id] ? "Granted by you" : "Not granted"}</small>
              </Row>
              {["slack", "discord", "telegram"].includes(c.id) && <>
                {input(`hook-${c.id}`, "Webhook URL (https)", s.webhooks[c.id] ? "Saved — paste to replace" : "https://…")}
                <Row><GhostBtn onClick={() => { setWebhook(c.id, get(`hook-${c.id}`)); refresh("Webhook saved on this phone."); }}>Save webhook</GhostBtn></Row>
              </>}
            </Section>
          ))}
          <Section title="Your data" hint="Business data stays on this phone. No training on your data and no server copy. Revoking a connector stops Docktron using it at once."><span /></Section>
        </Grid>
      )}

      {sec === "bank" && (
        <Section title="Bank / card CSV — read-only import" hint="Export a CSV from your bank and paste it here (date,description,amount). Docktron only reads totals on this phone: no bank login, no payments, nothing uploaded.">
          {area("bankCsv", "Paste CSV", "date,description,amount\n2026-12-01,Client payment,120.00")}
          <Row><Btn onClick={() => { const r = importBankCsv(get("bankCsv")); refresh(`Imported ${r.rows} rows read-only: in ${money(r.moneyIn)}, out ${money(r.moneyOut)}.`); }}>Import read-only</Btn></Row>
          {s.bank.slice(0, 20).map((r, i) => <p key={i} style={{ fontSize: 14 }}>{r.date} · {r.description} · {money(r.amount)}</p>)}
        </Section>
      )}

      {sec === "limits" && (
        <Grid>
          {HONEST_LIMITS.map((h) => (
            <Section key={h.name} title={`${h.name} — ${h.verdict === "yes" ? "YES" : h.verdict === "partial" ? "PARTIAL" : "NO"}`} hint={h.detail}><span /></Section>
          ))}
        </Grid>
      )}
    </div>
  );
}
