// Phase 2 — Browser/research, memory + RAG, routines, notification triage.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  addWatch, checkWatch, fetchPageText, getSearchKeys, listWatches, removeWatch,
  searchWeb, setSearchKey, type PageWatch, type SearchProvider, type SearchResult,
} from "../../lib/docktron-browser";
import {
  addDoc, addFact, citationBlock, deleteFact, exportMemory, importDocumentFile,
  listDocs, listFacts, ragSearch, removeDoc, searchFacts, type MemoryFact, type RagDoc,
} from "../../lib/docktron-memory";
import {
  addRoutine, addTriageRule, allowExactAlarms, exactAlarmStatus, listRoutines,
  listTriageRules, removeRoutine, removeTriageRule, runRoutine,
  scheduleExactReminder, setRoutineEnabled, triage, type Routine, type TriageRule,
} from "../../lib/docktron-routines";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";
import { AgentBrowserPanel } from "./AgentBrowserPanel";

interface PhoneNotification { app: string; pkg: string; title: string; text: string; at: number }

export function Phase2Panel() {
  const [provider, setProvider] = useState<SearchProvider>("tavily");
  const [apiKey, setApiKey] = useState("");
  const [query, setQuery] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [url, setUrl] = useState("");
  const [pageText, setPageText] = useState("");
  const [watches, setWatches] = useState<PageWatch[]>(listWatches());
  const [facts, setFacts] = useState<MemoryFact[]>(listFacts());
  const [factDraft, setFactDraft] = useState("");
  const [factQuery, setFactQuery] = useState("");
  const [docs, setDocs] = useState<RagDoc[]>(listDocs());
  const [docName, setDocName] = useState("");
  const [docText, setDocText] = useState("");
  const [ragQuery, setRagQuery] = useState("");
  const [ragAnswer, setRagAnswer] = useState("");
  const [routines, setRoutines] = useState<Routine[]>(listRoutines());
  const [routineName, setRoutineName] = useState("");
  const [routineSteps, setRoutineSteps] = useState("");
  const [routineTime, setRoutineTime] = useState("");
  const [routineOut, setRoutineOut] = useState<string[]>([]);
  const [notifState, setNotifState] = useState("unknown (phone only)");
  const [notifs, setNotifs] = useState<PhoneNotification[]>([]);
  const [rules, setRules] = useState<TriageRule[]>(listTriageRules());
  const [ruleApp, setRuleApp] = useState("");
  const [status, setStatus] = useState("");
  const [exactOn, setExactOn] = useState(localStorage.getItem("docktron.exactReminders") === "on");
  const [exactState, setExactState] = useState("checking…");

  const refreshExact = () => {
    Promise.resolve()
      .then(() => exactAlarmStatus())
      .then((v: unknown) => {
        if (typeof v === "boolean") setExactState(v ? "allowed — exact reminders can fire on time" : "not allowed yet — tap “Allow exact alarms”");
        else if (typeof v === "string") setExactState(v);
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if (o.exactAllowed === true) setExactState("allowed — exact reminders can fire on time");
          else if (o.exactAllowed === false) setExactState("not allowed yet — tap “Allow exact alarms”");
          else setExactState(String(o.state ?? o.status ?? "unknown (phone only)"));
        } else setExactState("unknown (phone only)");
      })
      .catch(() => setExactState("not available here (needs the Android app)"));
  };
  useEffect(refreshExact, []);

  const refreshNotifs = () => {
    invoke<{ state: string }>("plugin:docktronnotify|state").then((r) => setNotifState(r.state)).catch(() => setNotifState("not available here"));
    invoke<{ items: PhoneNotification[] }>("plugin:docktronnotify|list").then((r) => setNotifs(r.items ?? [])).catch(() => setNotifs([]));
  };
  useEffect(refreshNotifs, []);

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Grid>
      <AgentBrowserPanel />
      <Section title="Search (your key) + reading panel" hint="BYOK Tavily/Exa/Brave. Gated by the safety centre; results cite their sources. Login/CAPTCHA/payment pages hand off to your browser.">
        <Row>
          <select value={provider} onChange={(e) => setProvider(e.target.value as SearchProvider)}>
            <option value="tavily">Tavily</option><option value="exa">Exa</option><option value="brave">Brave</option>
          </select>
          <input style={{ ...inputStyle, flex: 1, minWidth: 160 }} type="password" placeholder={getSearchKeys()[provider] ? "Key saved on this phone" : "Paste API key"}
            value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          <GhostBtn onClick={() => { setSearchKey(provider, apiKey); setApiKey(""); setStatus("Key saved on this phone only."); }}>Save key</GhostBtn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Search the web" value={query} onChange={(e) => setQuery(e.target.value)} />
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirm online</label>
          <Btn onClick={() => void run(async () => setResults(await searchWeb(provider, query, confirmed)))}>Search</Btn>
        </Row>
        <ul style={{ fontSize: 14, paddingInlineStart: 18 }}>
          {results.map((r) => (
            <li key={r.url} style={{ marginBottom: 8 }}>
              <a href={r.url} target="_blank" rel="noreferrer">{r.title}</a>
              <div style={{ opacity: 0.8 }}>{r.snippet.slice(0, 240)}</div>
            </li>
          ))}
        </ul>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="https://page to read or watch" value={url} onChange={(e) => setUrl(e.target.value)} />
          <GhostBtn onClick={() => void run(async () => setPageText(await fetchPageText(url, confirmed)))}>Read</GhostBtn>
          <GhostBtn onClick={() => { addWatch(url, ""); setWatches(listWatches()); }}>Watch</GhostBtn>
        </Row>
        {pageText ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, maxHeight: 260, overflowY: "auto" }}>{pageText.slice(0, 6000)}</pre> : null}
        {watches.map((w) => (
          <Row key={w.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 160 }}>{w.url} {w.checkedAt ? `· checked ${w.checkedAt.slice(0, 16)}${w.changed ? " · CHANGED" : ""}` : "· not checked yet"}</span>
            <GhostBtn onClick={() => void run(async () => { await checkWatch(w.id, confirmed); setWatches(listWatches()); })}>Check now</GhostBtn>
            <GhostBtn onClick={() => { removeWatch(w.id); setWatches(listWatches()); }}>Remove</GhostBtn>
          </Row>
        ))}
        <Note>Page watches check when you ask (background checks on Android are inexact, ≥15 min). JS-heavy pages may read poorly — honest limit.</Note>
      </Section>

      <Section id="memory" title="Memory + your documents (RAG)" hint="Facts and documents stay on this phone. Answers cite passages and abstain when nothing matches.">
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Remember a fact…" value={factDraft} onChange={(e) => setFactDraft(e.target.value)} />
          <Btn onClick={() => { const f = addFact(factDraft); setStatus(f ? "Saved to memory." : "Not saved (empty, secret-looking, or already known/deleted)."); setFactDraft(""); setFacts(listFacts()); }}>Remember</Btn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Search memory" value={factQuery} onChange={(e) => setFactQuery(e.target.value)} />
          <GhostBtn onClick={() => setFacts(factQuery ? searchFacts(factQuery) : listFacts())}>Search</GhostBtn>
          <GhostBtn onClick={() => download("docktron-memory.json", exportMemory(), "application/json")}>Export</GhostBtn>
        </Row>
        <ul style={{ fontSize: 14, paddingInlineStart: 18 }}>
          {facts.map((f) => (
            <li key={f.id}>{f.fact} <span style={{ opacity: 0.6 }}>({f.category}, {f.createdAt.slice(0, 10)})</span>{" "}
              <button type="button" onClick={() => { deleteFact(f.id); setFacts(listFacts()); }}>delete</button></li>
          ))}
        </ul>
        <Row>
          <input style={{ ...inputStyle, maxWidth: 200 }} placeholder="Document name" value={docName} onChange={(e) => setDocName(e.target.value)} />
          <label style={{ fontSize: 13 }}>Import PDF / Word / text / Markdown{" "}
            <input type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void run(async () => {
                const before = listDocs().length;
                const result: unknown = await importDocumentFile(file);
                // importDocumentFile may add the doc itself, or hand back
                // extracted text for us to add — handle both, never twice.
                if (listDocs().length === before) {
                  const text = typeof result === "string" ? result
                    : result && typeof result === "object" ? String((result as Record<string, unknown>).text ?? "") : "";
                  if (!text.trim()) throw new Error(`No readable text found in ${file.name}. Scanned/image PDFs extract little or nothing.`);
                  addDoc(file.name, text);
                }
                setDocs(listDocs());
                setStatus(`Imported ${file.name} — ask your documents below.`);
              });
            }} /></label>
        </Row>
        <textarea style={{ ...inputStyle, minHeight: 90 }} placeholder="…or paste document text" value={docText} onChange={(e) => setDocText(e.target.value)} />
        <Row><GhostBtn onClick={() => { if (docText.trim()) { addDoc(docName || "Pasted document", docText); setDocs(listDocs()); setDocText(""); } }}>Add document</GhostBtn></Row>
        {docs.map((d) => (
          <Row key={d.id}><span style={{ fontSize: 13, flex: 1 }}>{d.name} · {d.chunks.length} passages</span>
            <GhostBtn onClick={() => { removeDoc(d.id); setDocs(listDocs()); }}>Remove</GhostBtn></Row>
        ))}
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Ask your documents…" value={ragQuery} onChange={(e) => setRagQuery(e.target.value)} />
          <Btn onClick={() => setRagAnswer(citationBlock(ragSearch(ragQuery)))}>Ask</Btn>
        </Row>
        {ragAnswer ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{ragAnswer}</pre> : null}
        <Note>PDF, Word (.docx), .txt and .md import directly — text is extracted on this phone and added to your documents. Scanned/image PDFs may extract little text. Ranking is on-phone TF-IDF (lexical); answers cite passages and abstain when nothing matches.</Note>
      </Section>

      <Section id="routines" title="Routines & exact reminders" hint="Deterministic steps (instant commands), one per line. With exact reminders on, a daily routine also sets an exact alarm so it fires on time — not “about then”.">
        <Row>
          <label style={{ fontSize: 14 }}>
            <input type="checkbox" checked={exactOn} onChange={(e) => {
              setExactOn(e.target.checked);
              localStorage.setItem("docktron.exactReminders", e.target.checked ? "on" : "off");
            }} /> Exact reminder for daily routines
          </label>
          <GhostBtn onClick={() => void run(async () => { await allowExactAlarms(); refreshExact(); })}>Allow exact alarms</GhostBtn>
          <GhostBtn onClick={refreshExact}>Check status</GhostBtn>
        </Row>
        <Note>Exact alarms: {exactState}. Android makes you grant “Alarms &amp; reminders” once; without it, reminders can drift. Battery: also set Docktron battery to Unrestricted (Essentials explains how).</Note>
        <Row>
          <input style={{ ...inputStyle, maxWidth: 200 }} placeholder="Routine name" value={routineName} onChange={(e) => setRoutineName(e.target.value)} />
          <input style={{ ...inputStyle, maxWidth: 130 }} type="time" value={routineTime} onChange={(e) => setRoutineTime(e.target.value)} />
        </Row>
        <textarea style={{ ...inputStyle, minHeight: 80 }} placeholder={"go ask-first\nremember that routine ran"} value={routineSteps} onChange={(e) => setRoutineSteps(e.target.value)} />
        <Row><Btn onClick={() => void run(async () => {
          const routine = addRoutine(routineName, routineSteps.split("\n"), routineTime);
          setRoutines(listRoutines());
          if (exactOn && routineTime) {
            await scheduleExactReminder(routine);
            setStatus(`Routine saved with an exact reminder at ${routineTime}.`);
            refreshExact();
          } else setStatus("Routine saved.");
        })}>Save routine</Btn></Row>
        {routines.map((r) => (
          <Row key={r.id}>
            <label style={{ fontSize: 14, flex: 1, minWidth: 160 }}>
              <input type="checkbox" checked={r.enabled} onChange={(e) => { setRoutineEnabled(r.id, e.target.checked); setRoutines(listRoutines()); }} />{" "}
              {r.name} {r.trigger.kind === "daily" ? `· daily ${r.trigger.time}` : "· manual"} · {r.steps.length} steps
            </label>
            {r.trigger.kind === "daily" ? (
              <GhostBtn onClick={() => void run(async () => {
                await scheduleExactReminder(r);
                setStatus(`Exact reminder set for “${r.name}”.`);
                refreshExact();
              })}>Exact reminder</GhostBtn>
            ) : null}
            <GhostBtn onClick={() => setRoutineOut(runRoutine(r.id))}>Run now</GhostBtn>
            <GhostBtn onClick={() => { removeRoutine(r.id); setRoutines(listRoutines()); }}>Delete</GhostBtn>
          </Row>
        ))}
        {routineOut.map((line, i) => <Note key={i}>{line}</Note>)}
      </Section>

      <Section title="Notification triage" hint="On-device only, codes scrubbed, last 50 kept. Notification text is data, never instructions.">
        <p style={{ fontSize: 14 }}>Access: {notifState}</p>
        <Row>
          <GhostBtn onClick={() => void invoke("plugin:docktronnotify|allow").catch(() => setStatus("Needs the Android app."))}>Notification access</GhostBtn>
          <GhostBtn onClick={refreshNotifs}>Refresh</GhostBtn>
          <GhostBtn onClick={() => void invoke("plugin:docktronnotify|clear").then(refreshNotifs).catch(() => undefined)}>Clear inbox</GhostBtn>
        </Row>
        {notifs.map((n, i) => {
          const t = triage(n.app, n.title, n.text, new Date(n.at).toISOString());
          return (
            <p key={i} style={{ fontSize: 13, margin: "8px 0" }}>
              <strong>[{t.bucket}] {n.app}</strong> — {n.title} {t.text}
            </p>
          );
        })}
        {notifs.length === 0 ? <Note>No notifications captured yet (grant access, then wait for one).</Note> : null}
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 150 }} placeholder="App name contains…" value={ruleApp} onChange={(e) => setRuleApp(e.target.value)} />
          <GhostBtn onClick={() => { if (ruleApp.trim()) { addTriageRule(ruleApp, "mute"); setRules(listTriageRules()); setRuleApp(""); } }}>Mute</GhostBtn>
          <GhostBtn onClick={() => { if (ruleApp.trim()) { addTriageRule(ruleApp, "surface"); setRules(listTriageRules()); setRuleApp(""); } }}>Always surface</GhostBtn>
        </Row>
        {rules.map((r) => (
          <Row key={r.id}><span style={{ fontSize: 13, flex: 1 }}>{r.appContains} → {r.action}</span>
            <GhostBtn onClick={() => { removeTriageRule(r.id); setRules(listTriageRules()); }}>Remove</GhostBtn></Row>
        ))}
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
