// Phase 1 — Presence: identity/soul/memory files, safety centre wired to
// docktron-safety.ts, chat cards, instant commands, bubble, i18n.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  audit, clearAuditLog, decision, getAssistantName, getAuditLog, getMode,
  isBlockedApp, setAssistantName, setMode, type ActionKind, type AuditEntry, type ConnectionMode,
} from "../../lib/docktron-safety";
import { exportFiles, importFiles, listFiles, saveFile, type DocktronFile, type DocktronFileId } from "../../lib/docktron-identity";
import { DOCKTRON_LANGS, getLang, setLang, t, type DocktronLang } from "../../lib/docktron-i18n";
import { parseInstant } from "../../lib/docktron-instant";
import { showBubble } from "../../lib/docktron-voice";
import { ChatCardView } from "./ChatCards";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";

const MODES: { id: ConnectionMode; label: string; hint: string }[] = [
  { id: "offline", label: "Offline", hint: "Nothing leaves the phone." },
  { id: "ask-first", label: "Ask first", hint: "Approve every online action (default)." },
  { id: "online", label: "Online", hint: "Allowed and audited. Send/buy/post/delete still ask." },
];
const ACTIONS: ActionKind[] = ["local", "search", "browse", "cloud-model", "pilot", "send", "buy", "post", "delete"];

export function Phase1Panel() {
  const [lang, setLangState] = useState<DocktronLang>(getLang());
  const [mode, setModeState] = useState<ConnectionMode>(getMode());
  const [name, setName] = useState(getAssistantName());
  const [files, setFiles] = useState<DocktronFile[]>(listFiles());
  const [activeFile, setActiveFile] = useState<DocktronFileId>("soul");
  const [draft, setDraft] = useState("");
  const [log, setLog] = useState<AuditEntry[]>(getAuditLog());
  const [cmd, setCmd] = useState("");
  const [cmdReply, setCmdReply] = useState("");
  const [bubbleState, setBubbleState] = useState("unknown (phone only)");
  const [status, setStatus] = useState("");

  useEffect(() => { setDraft(files.find((f) => f.id === activeFile)?.body ?? ""); }, [activeFile, files]);
  useEffect(() => {
    invoke<{ state: string }>("plugin:docktronbubble|state")
      .then((r) => setBubbleState(r.state))
      .catch(() => setBubbleState("not available here (needs the Android app)"));
  }, []);

  const refreshLog = () => setLog(getAuditLog());
  const bubble = async (command: string) => {
    try {
      // showBubble hands the native mini-chat its config (name, mode,
      // provider); hide/allow go straight to the plugin.
      if (command === "show") await showBubble();
      const r = command === "show"
        ? await invoke<{ state: string }>("plugin:docktronbubble|state")
        : await invoke<{ state: string }>(`plugin:docktronbubble|${command}`);
      setBubbleState(r.state); audit("local", `bubble ${command}`, true);
    } catch { setBubbleState("not available here (needs the Android app + overlay permission)"); }
    refreshLog();
  };
  const killSwitch = async () => {
    audit("pilot", "kill switch pressed", false);
    await invoke("plugin:docktronpilot|halt").catch(() => undefined);
    await invoke("plugin:docktronbubble|hide").catch(() => undefined);
    setStatus("Stopped: Pilot halted, bubble hidden. Mode unchanged — switch to Offline for a full cut-off.");
    refreshLog();
  };

  return (
    <Grid>
      <Section title={t("identity", lang)} hint="Editable files on this phone. They shape every answer; secrets are scrubbed on save.">
        <Row>
          <input style={{ ...inputStyle, maxWidth: 220 }} value={name} onChange={(e) => setName(e.target.value)} aria-label="Assistant name" />
          <Btn onClick={() => { setAssistantName(name); setStatus(`I'm ${getAssistantName()} now.`); }}>{t("save", lang)}</Btn>
        </Row>
        <Row>
          {files.map((f) => (
            <GhostBtn key={f.id} onClick={() => setActiveFile(f.id)}>{f.id === activeFile ? "• " : ""}{f.title}</GhostBtn>
          ))}
        </Row>
        <p style={{ fontSize: 13, opacity: 0.75 }}>{files.find((f) => f.id === activeFile)?.hint}</p>
        <textarea style={{ ...inputStyle, minHeight: 180, fontFamily: "monospace" }} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Row>
          <Btn onClick={() => { saveFile(activeFile, draft); setFiles(listFiles()); setName(getAssistantName()); setStatus(t("saved", lang)); }}>{t("save", lang)}</Btn>
          <GhostBtn onClick={() => download("docktron-files.json", exportFiles(), "application/json")}>Export</GhostBtn>
          <label style={{ fontSize: 14 }}>
            Import <input type="file" accept="application/json" onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void file.text().then((text) => { setStatus(importFiles(text) ? "Imported." : "That file was not a Docktron export."); setFiles(listFiles()); });
            }} />
          </label>
        </Row>
        <Row>
          <label style={{ fontSize: 14 }}>{t("language", lang)}{" "}
            <select value={lang} onChange={(e) => { const l = e.target.value as DocktronLang; setLang(l); setLangState(l); }}>
              {DOCKTRON_LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
          </label>
        </Row>
        <Note>{t("honestNote", lang)}</Note>
      </Section>

      <Section title={t("safety", lang)} hint="Online on your conditions, never silent. Wired to docktron-safety.ts.">
        {MODES.map((m) => (
          <label key={m.id} style={{ display: "block", padding: "6px 0", fontSize: 14 }}>
            <input type="radio" name="docktron-mode" checked={mode === m.id} onChange={() => {
              setMode(m.id); setModeState(m.id); audit("local", `mode=${m.id}`, true); refreshLog();
            }} /> <strong>{m.label}</strong> — {m.hint}
          </label>
        ))}
        <table style={{ fontSize: 13, borderCollapse: "collapse", marginTop: 10 }}>
          <tbody>
            {ACTIONS.map((a) => (
              <tr key={a}><td style={{ padding: "2px 12px 2px 0" }}>{a}</td><td>{decision(mode, a)}</td></tr>
            ))}
          </tbody>
        </table>
        <Note>Pilot refuses banking/payment/password apps (e.g. com.monzo.monzo → {isBlockedApp("com.monzo.monzo") ? "blocked" : "allowed"}).</Note>
        <Row><Btn danger onClick={() => void killSwitch()}>{t("stop", lang)} — kill switch</Btn></Row>
        <h4 style={{ margin: "16px 0 6px" }}>{t("auditLog", lang)} ({log.length})</h4>
        <div style={{ maxHeight: 180, overflowY: "auto", fontSize: 12, fontFamily: "monospace" }}>
          {log.slice().reverse().map((e, i) => (
            <div key={i}>{e.at.slice(0, 19)} [{e.mode}] {e.action} {e.allowed ? "allowed" : "denied"} — {e.detail}</div>
          ))}
          {log.length === 0 ? <div>No entries yet.</div> : null}
        </div>
        <Row>
          <GhostBtn onClick={() => download("docktron-audit.json", JSON.stringify(log, null, 2), "application/json")}>Export log</GhostBtn>
          <GhostBtn onClick={() => { clearAuditLog(); refreshLog(); }}>Clear log</GhostBtn>
        </Row>
      </Section>

      <Section id="bubble" title={`${t("bubble", lang)} — mini-chat`} hint="A floating bubble over other apps. Tap it and a mini-chat opens on top of what you're doing: ask a quick question, get the answer, dismiss it — no need to leave the app you're in. Drag the bubble to move it; long-press to hide it.">
        <Row>
          <Btn big onClick={() => void bubble("show")}>🫧 Show bubble chat</Btn>
          <GhostBtn onClick={() => void bubble("hide")}>Hide bubble</GhostBtn>
          <GhostBtn onClick={() => void bubble("allow")}>Overlay permission</GhostBtn>
        </Row>
        <p style={{ fontSize: 14, marginTop: 10 }}>State: {bubbleState}</p>
        <Note>First time: tap “Overlay permission” and allow “display over other apps” for Docktron (Android asks once), then “Show bubble chat”. The mini-chat is for quick asks; anything bigger is one tap away in the full app. Banking and password apps stay refused, bubble included.</Note>
      </Section>

      <Section title="Instant commands + chat cards" hint="Deterministic, offline, no model. Try: “go offline”, “call yourself Zed”, “remember that…”, “open safety”. Hardware commands (alarm/torch/volume) already work in chat.">
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 200 }} value={cmd} onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { const r = parseInstant(cmd); setCmdReply(r.handled ? r.reply : "Not an instant command — that one goes to the model/Pilot."); } }}
            placeholder="Type an instant command" />
          <Btn onClick={() => { const r = parseInstant(cmd); setCmdReply(r.handled ? r.reply : "Not an instant command — that one goes to the model/Pilot."); setModeState(getMode()); refreshLog(); }}>Run</Btn>
        </Row>
        {cmdReply ? <Note>{cmdReply}</Note> : null}
        <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
          <ChatCardView card={{ kind: "options", title: "Which one?", options: ["First", "Second"] }} onPick={setCmdReply} />
          <ChatCardView card={{ kind: "confirm", title: "Send this message?", detail: "To Sam: “Running 10 minutes late.”", action: "send" }} onPick={(x) => { setCmdReply(x); refreshLog(); }} />
        </div>
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
