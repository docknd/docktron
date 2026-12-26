// Essentials: onboarding, updates, crash capture, backup/restore, storage,
// permission status, clear-data, about/licences, changelog. Phone-only.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getAssistantName, getMode, setAssistantName, setMode, type ConnectionMode } from "../../lib/docktron-safety";
import { NOTES } from "../../lib/releaseNotes";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";
import {
  COMMAND_CATALOG, deleteLearnedPhrase, deleteNote, learnPhrase,
  listLearnedPhrases, listNotes, searchNotes,
} from "../../lib/docktron-offline";
import { AboutMePanel } from "./AboutMePanel";

const CRASH_KEY = "docktron.lastError";
export function installCrashCapture() {
  window.addEventListener("error", (e) => {
    try { localStorage.setItem(CRASH_KEY, `${new Date().toISOString()} ${e.message} ${e.filename ?? ""}:${e.lineno ?? ""}`); } catch { /* ignore */ }
  });
  window.addEventListener("unhandledrejection", (e) => {
    try { localStorage.setItem(CRASH_KEY, `${new Date().toISOString()} ${String(e.reason).slice(0, 500)}`); } catch { /* ignore */ }
  });
}

function backupData(): string {
  const data: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith("docktron.") || k.startsWith("docktron"))) data[k] = localStorage.getItem(k) ?? "";
  }
  return JSON.stringify({ app: "docktron-backup", version: 1, at: new Date().toISOString(), data }, null, 2);
}

export function EssentialsPanel() {
  const [name, setName] = useState(getAssistantName());
  const [mode, setModeState] = useState<ConnectionMode>(getMode());
  const [autoUpdate, setAutoUpdate] = useState(localStorage.getItem("docktron.autoUpdate") !== "off");
  const [crash, setCrash] = useState(localStorage.getItem(CRASH_KEY) ?? "");
  const [status, setStatus] = useState("");
  const [perm, setPerm] = useState<Record<string, string>>({});
  const [storage, setStorage] = useState("");
  const [step, setStep] = useState(0);
  const [learned, setLearned] = useState(() => listLearnedPhrases());
  const [teachPhrase, setTeachPhrase] = useState("");
  const [teachCommand, setTeachCommand] = useState("");
  const [noteQuery, setNoteQuery] = useState("");
  const [notes, setNotes] = useState(() => listNotes());

  useEffect(() => { installCrashCapture(); }, []);
  const refreshPerms = async () => {
    const out: Record<string, string> = {};
    for (const [label, cmd] of [["Pilot (accessibility)", "plugin:docktronpilot|state"], ["Bubble (overlay)", "plugin:docktronbubble|state"], ["Notifications", "plugin:docktronnotify|state"]] as const) {
      try { const r = await invoke<{ state: string }>(cmd); out[label] = r.state; }
      catch { out[label] = "phone only"; }
    }
    setPerm(out);
    try {
      const est = await navigator.storage?.estimate();
      if (est) setStorage(`Using about ${Math.round((est.usage ?? 0) / 1e6)} MB of ${Math.round((est.quota ?? 0) / 1e9)} GB available to the app. Models are the big item — delete unused ones in Voice & brain.`);
    } catch { /* ignore */ }
  };
  useEffect(() => { void refreshPerms(); }, []);

  return (
    <Grid>
      <Section title="Welcome — set up Docktron" hint="One minute, no code. You can change everything later.">
        <Note>New in 0.7.0: HUD home — tap the core to talk on phone, BIG LAYER on tablet/desktop; offline commands, microphone fix and resumable updates. Visible browser in the Browser tab — watch Docktron browse, Take over / Give back, step log, chat tasks with sources. Plus the 0.4.0 chat-first home, brain wizard, instant commands and self-test. Everything from earlier versions is still here — tap a card above, land on the feature.</Note>
        {step === 0 && (<>
          <Note>1 of 3 — What should your assistant be called?</Note>
          <Row><input style={{ ...inputStyle, flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} />
          <Btn onClick={() => { setAssistantName(name); setStep(1); }}>Next</Btn></Row>
        </>)}
        {step === 1 && (<>
          <Note>2 of 3 — When may Docktron go online? Ask-first is recommended: it asks before searching, opening sites or using a cloud model, and always asks before sending, buying, posting or deleting.</Note>
          <Row>{(["offline", "ask-first", "online"] as ConnectionMode[]).map((m) => (
            <GhostBtn key={m} onClick={() => { setMode(m); setModeState(m); setStep(2); }}>{m === mode ? `● ${m}` : m}</GhostBtn>
          ))}</Row>
        </>)}
        {step === 2 && (<>
          <Note>3 of 3 — Permissions, one by one, only if you want them: Pilot (accessibility) lets Docktron tap/type in apps for you, with STOP and banking apps refused. Bubble chat floats a mini-chat over other apps. The home-screen widget puts Docktron one tap away (how-to below). Wake word listens for your phrase hands-free — opt-in, and it uses battery while on. Exact reminders need “Alarms &amp; reminders” so they fire on time. Notifications lets Docktron summarise alerts on-phone. Nothing is granted automatically; switch any of these on later from the cards at the top of this page.</Note>
          <Row>
            <GhostBtn onClick={() => void invoke("plugin:docktronpilot|allow").catch(() => setStatus("Phone only."))}>Pilot permission</GhostBtn>
            <GhostBtn onClick={() => void invoke("plugin:docktronbubble|allow").catch(() => setStatus("Phone only."))}>Bubble permission</GhostBtn>
            <GhostBtn onClick={() => void invoke("plugin:docktronnotify|allow").catch(() => setStatus("Phone only."))}>Notification access</GhostBtn>
            <Btn onClick={() => { localStorage.setItem("docktron.onboarded", "1"); setStep(3); setStatus("All set. Docktron is yours."); }}>Finish</Btn>
          </Row>
        </>)}
        {step === 3 && <Row><GhostBtn onClick={() => setStep(0)}>Run setup again</GhostBtn></Row>}
      </Section>

      <Section id="widget" title="🧩 Home-screen widget" hint="Docktron on your home screen: quick access to chat and your reminders without opening the app first.">
        <ol style={{ fontSize: 14, paddingInlineStart: 20, margin: "4px 0", display: "grid", gap: 6 }}>
          <li>Long-press an empty spot on your home screen.</li>
          <li>Tap <strong>Widgets</strong>.</li>
          <li>Find <strong>Docktron</strong> in the list and tap it (or long-press it).</li>
          <li>Drag the widget where you want it, then let go. Resize it by long-pressing and dragging its edges.</li>
        </ol>
        <Note>To remove it: long-press the widget and drag it to Remove. If Docktron isn't in the widget list, open Docktron once, then check again — some launchers only list widgets after the app has run. Exact wording varies a little by phone maker.</Note>
      </Section>

      <AboutMePanel />

      <Section title="⚡ Offline commands & learned phrases" hint="Instant commands run on this phone with no brain, key or network — even in Offline mode. Calling, sending, sharing and deleting always ask first.">
        {COMMAND_CATALOG.map((c) => (
          <Note key={c.label}><strong>{c.label}</strong> ({c.verdict}) — try “{c.example}”. {c.detail}</Note>
        ))}
        <h4 style={{ margin: "12px 0 6px" }}>Your learned phrases</h4>
        {learned.length === 0 && <Note>None yet. Say “when I say lights out, I mean torch off”, or teach one here.</Note>}
        {learned.map((l) => (
          <Row key={l.phrase}>
            <span style={{ flex: 1, fontSize: 14 }}>“{l.phrase}” → {l.command}</span>
            <GhostBtn onClick={() => {
              if (window.confirm(`Forget “${l.phrase}”?`)) { deleteLearnedPhrase(l.phrase); setLearned(listLearnedPhrases()); }
            }}>Delete</GhostBtn>
          </Row>
        ))}
        <Row>
          <input style={{ ...inputStyle, flex: 1 }} placeholder="When I say…" value={teachPhrase} onChange={(e) => setTeachPhrase(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1 }} placeholder="I mean… (e.g. torch off)" value={teachCommand} onChange={(e) => setTeachCommand(e.target.value)} />
          <Btn onClick={() => {
            const saved = learnPhrase(teachPhrase, teachCommand);
            setStatus(saved ? `Learned: “${saved.phrase}” → ${saved.command}` : "That command isn't one Docktron can run offline, so it wasn't saved.");
            setLearned(listLearnedPhrases());
          }}>Teach</Btn>
        </Row>
        <h4 style={{ margin: "12px 0 6px" }}>Notes on this phone</h4>
        <Row>
          <input style={{ ...inputStyle, flex: 1 }} placeholder="Search notes…" value={noteQuery}
            onChange={(e) => { setNoteQuery(e.target.value); setNotes(searchNotes(e.target.value)); }} />
        </Row>
        {notes.length === 0 && <Note>No notes yet. Say “note buy milk”.</Note>}
        {notes.map((n) => (
          <Row key={n.id}>
            <span style={{ flex: 1, fontSize: 14 }}>{n.text}</span>
            <GhostBtn onClick={() => {
              if (window.confirm("Delete this note?")) { deleteNote(n.id); setNotes(searchNotes(noteQuery)); }
            }}>Delete</GhostBtn>
          </Row>
        ))}
      </Section>

      <Section title="Updates" hint="Docktron checks docknd/docktron releases on GitHub. Download & install happens in-app; Android always asks you to confirm — never silent. Your settings and memory stay.">
        <Row>
          <label style={{ fontSize: 14 }}><input type="checkbox" checked={autoUpdate} onChange={(e) => {
            setAutoUpdate(e.target.checked);
            localStorage.setItem("docktron.autoUpdate", e.target.checked ? "on" : "off");
          }} /> Check automatically on launch (skipped in Offline mode)</label>
        </Row>
        <Note>Manual check: Settings → About and help → Check for updates. Current version: {NOTES[0]?.version}.</Note>
        <Note>Battery: for reminders and briefs to arrive on time, allow Docktron in Android Settings → Apps → Docktron → Battery → Unrestricted. Android may still delay background work — Docktron never promises exact times.</Note>
      </Section>

      <Section title="Status dashboard" hint="What is switched on right now.">
        {Object.entries(perm).map(([k, v]) => <Note key={k}>{k}: {v}</Note>)}
        <Row><GhostBtn onClick={() => void refreshPerms()}>Refresh</GhostBtn></Row>
        {storage ? <Note>{storage}</Note> : null}
      </Section>

      <Section title="Backup, restore & clear data" hint="Backup is a file with your Docktron settings, memory and soul. Keep it somewhere safe — it can contain API keys you saved.">
        <Row>
          <Btn onClick={() => download("docktron-backup.json", backupData(), "application/json")}>Export backup</Btn>
          <label style={{ fontSize: 14 }}>Restore <input type="file" accept=".json,application/json" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.text().then((text) => {
              try {
                const parsed = JSON.parse(text) as { data?: Record<string, string> };
                if (!parsed.data) throw new Error("not a Docktron backup");
                Object.entries(parsed.data).forEach(([k, v]) => { if (k.startsWith("docktron")) localStorage.setItem(k, v); });
                setStatus("Backup restored. Close and reopen Docktron.");
              } catch { setStatus("That file is not a Docktron backup."); }
            });
          }} /></label>
        </Row>
        <Row>
          <GhostBtn onClick={() => { localStorage.removeItem("docktron.auditLog"); setStatus("Audit log cleared."); }}>Clear audit log</GhostBtn>
          <GhostBtn onClick={() => { localStorage.removeItem("docktron.memoryFacts"); localStorage.removeItem("docktron.ragDocs"); setStatus("Memory and documents cleared."); }}>Clear memory & documents</GhostBtn>
          <Btn danger onClick={() => {
            if (window.confirm("Delete ALL Docktron settings, memory, keys and soul on this phone?")) {
              Object.keys(localStorage).filter((k) => k.startsWith("docktron")).forEach((k) => localStorage.removeItem(k));
              setStatus("All Docktron data cleared. Close and reopen the app.");
            }
          }}>Clear all Docktron data</Btn>
        </Row>
      </Section>

      <Section title="Last error" hint="If something breaks, copy this and send it to Muse.">
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{crash || "No errors captured."}</pre>
        <Row>
          <GhostBtn onClick={() => void navigator.clipboard?.writeText(crash).then(() => setStatus("Copied."))}>Copy error</GhostBtn>
          <GhostBtn onClick={() => { localStorage.removeItem(CRASH_KEY); setCrash(""); }}>Clear</GhostBtn>
        </Row>
      </Section>

      <Section title="About & licences" hint="Docktron by docknd — your phone-only assistant.">
        <Note>Docktron {NOTES[0]?.version}. Built for Ahmad: no cloud account, approvals before send/buy/post/delete, banking and password apps always refused. Keys are kept in the Android Keystore vault on this phone.</Note>
        <Note>Licences: Docktron includes open-source software under the Apache License 2.0 (full text in the repository LICENSE/NOTICE files) and Pilot screen-control code credited to OpenPhoneUse under the MIT License. Those credits are legal requirements, kept here and in the repo — the app itself is Docktron.</Note>
        <h4 style={{ margin: "12px 0 6px" }}>What's new</h4>
        {NOTES.slice(0, 3).map((n) => (
          <div key={n.version}>
            <Note><strong>Version {n.version}</strong></Note>
            {n.items.map(([title, text]) => <Note key={title}>• {title}: {text}</Note>)}
          </div>
        ))}
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
