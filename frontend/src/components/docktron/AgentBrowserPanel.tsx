// Agent browser UI: address bar, BROWSING badge, STOP, snapshot/task panel,
// approval cards. The page itself renders in the native WebView overlay.
import { useRef, useState } from "react";
import {
  browserBack, browserClick, browserClose, browserCloseTab, browserCookieNames,
  browserFill, browserForward, browserNewTab, browserOpen, browserReload,
  browserScreenshot, browserScroll, browserShow, browserSnapshot, browserState,
  browserStop, browserSwitchTab, classifyClick, isSensitiveField, normalizeUrl,
  runBrowserTask, type BrowserState, type Snapshot,
} from "../../lib/docktron-agent-browser";
import { listProviders, providerChat } from "../../lib/docktron-providers-pals";
import { getMode } from "../../lib/docktron-safety";
import { Btn, GhostBtn, Note, Row, Section, inputStyle } from "./ui";

export function AgentBrowserPanel() {
  const [address, setAddress] = useState("");
  const [state, setState] = useState<BrowserState | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [fillValues, setFillValues] = useState<Record<string, string>>({});
  const [task, setTask] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [shot, setShot] = useState("");
  const [status, setStatus] = useState("");
  const [approval, setApproval] = useState<{ what: string; resolve: (ok: boolean) => void } | null>(null);
  const stopFlag = useRef(false);
  const providers = listProviders();
  const [providerId, setProviderId] = useState(providers[0]?.id ?? "");

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };
  const refresh = async () => setState(await browserState().catch(() => null));
  const takeSnapshot = async () => { setSnap(await browserSnapshot()); await refresh(); };
  const approve = (what: string) => new Promise<boolean>((resolve) => setApproval({ what, resolve }));

  const openAddress = () => void run(async () => {
    const url = normalizeUrl(address);
    if (getMode() === "ask-first" && !(await approve(`Open ${url}?`))) {
      setStatus("You declined opening that site."); return;
    }
    setStatus("BROWSING…");
    setState(await browserOpen(url, true));
    await takeSnapshot();
  });

  const runTask = () => void run(async () => {
    const provider = providers.find((p) => p.id === providerId) ?? providers[0];
    if (!provider) { setStatus("Add a provider in Voice & brain first — the browsing agent needs a model. Manual browser tools below work without one."); return; }
    if (!task.trim()) { setStatus("Describe the browsing task first."); return; }
    stopFlag.current = false;
    setSteps([]); setAnswer(""); setSources([]);
    const result = await runBrowserTask(task, {
      approve,
      onStep: (line) => setSteps((s) => [...s, line]),
      shouldStop: () => stopFlag.current,
      think: (prompt) => providerChat(provider, prompt, true),
    });
    setAnswer(result.answer); setSources(result.sources);
    await takeSnapshot().catch(() => undefined);
  });

  return (
    <Section title="Agent browser (Docktron's own browser)"
      hint={`Real in-app WebView Docktron controls: open, read, click, fill forms. Ask-first asks before opening/submitting; send/buy/post/delete always ask; banking/payment/password sites and password/card/code fields are refused. Mode: ${getMode()}.`}>
      <Row>
        <span style={{ fontSize: 12, fontWeight: 700, padding: "3px 8px", borderRadius: 999,
          background: state?.visible ? "var(--color-accent)" : "var(--color-border)", color: "#fff" }}>
          {state?.stopped ? "STOPPED" : state?.visible ? "BROWSING" : "BROWSER READY"}
        </span>
        <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="example.com or search words"
          value={address} onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") openAddress(); }} />
        <Btn onClick={openAddress}>Open</Btn>
        <Btn danger onClick={() => { stopFlag.current = true; void run(async () => setState(await browserStop())); }}>STOP</Btn>
      </Row>
      <Row>
        <GhostBtn onClick={() => void run(async () => { setState(await browserBack()); await takeSnapshot(); })}>‹ Back</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { setState(await browserForward()); await takeSnapshot(); })}>Forward ›</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { setState(await browserReload()); await takeSnapshot(); })}>Reload</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { await browserScroll(700); await takeSnapshot(); })}>Scroll</GhostBtn>
        <GhostBtn onClick={() => void run(takeSnapshot)}>Snapshot</GhostBtn>
        <GhostBtn onClick={() => void run(async () => setShot((await browserScreenshot()).dataUrl))}>Screenshot</GhostBtn>
        <GhostBtn onClick={() => void run(async () => setState(await browserShow()))}>Show page</GhostBtn>
        <GhostBtn onClick={() => void run(async () => setState(await browserClose()))}>Hide page</GhostBtn>
      </Row>
      <Row>
        <GhostBtn onClick={() => void run(async () => setState(await browserNewTab()))}>+ Tab</GhostBtn>
        {Array.from({ length: state?.tabs ?? 0 }, (_, i) => (
          <GhostBtn key={i} onClick={() => void run(async () => { setState(await browserSwitchTab(i)); await takeSnapshot(); })}>
            {i === state?.activeTab ? `● Tab ${i + 1}` : `Tab ${i + 1}`}
          </GhostBtn>
        ))}
        <GhostBtn onClick={() => void run(async () => setState(await browserCloseTab()))}>Close tab</GhostBtn>
        <GhostBtn onClick={() => void run(async () => {
          const c = await browserCookieNames();
          setStatus(c.names.length ? `Session cookies kept on phone (names only): ${c.names.join(", ")}` : "No cookies for this site yet.");
        })}>Cookies</GhostBtn>
      </Row>
      {state?.url ? <Note>{state.title} — {state.url}</Note> : null}
      {shot ? <img src={shot} alt="Browser screenshot" style={{ maxWidth: "100%", borderRadius: 8, marginTop: 10 }} /> : null}

      <Row>
        <input style={{ ...inputStyle, flex: 1, minWidth: 200 }} placeholder="Task, e.g. find the cheapest train to London tomorrow and compare"
          value={task} onChange={(e) => setTask(e.target.value)} />
        <select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
          {providers.length === 0 ? <option value="">No provider yet</option> : null}
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
        </select>
        <Btn onClick={runTask}>Run task</Btn>
      </Row>
      {steps.map((s, i) => <Note key={i}>• {s}</Note>)}
      {answer ? <p style={{ fontSize: 14, whiteSpace: "pre-wrap" }}>{answer}</p> : null}
      {sources.length ? (
        <Note>Sources: {sources.map((s, i) => <span key={i}>[{i + 1}] {s} </span>)}</Note>
      ) : null}

      {approval ? (
        <div role="alertdialog" aria-label="Approval needed" style={{
          border: "2px solid var(--color-accent)", borderRadius: 12, padding: 14, marginTop: 12,
        }}>
          <p style={{ margin: "0 0 10px", fontSize: 15 }}><strong>Approval needed:</strong> {approval.what}</p>
          <Row>
            <Btn onClick={() => { approval.resolve(true); setApproval(null); }}>Approve</Btn>
            <GhostBtn onClick={() => { approval.resolve(false); setApproval(null); }}>Decline</GhostBtn>
          </Row>
        </div>
      ) : null}

      {snap ? (
        <div style={{ marginTop: 12 }}>
          <Note>Snapshot: {snap.title} — {snap.url} · {snap.elements.length} elements · {snap.forms.length} forms</Note>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, maxHeight: 220, overflowY: "auto" }}>{snap.text.slice(0, 4000)}</pre>
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {snap.elements.slice(0, 60).map((el) => {
              const sensitive = isSensitiveField(el);
              const kind = classifyClick(el);
              const fillable = ["input", "textarea", "select"].includes(el.tag) && !sensitive;
              return (
                <li key={el.ref} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "6px 0", borderTop: "1px solid var(--color-border)", fontSize: 13 }}>
                  <span style={{ flex: 1, minWidth: 160 }}>
                    <strong>{el.ref}</strong> {el.text || el.label || el.placeholder || el.tag}
                    {el.href ? ` → ${el.href}` : ""}{sensitive ? " · SENSITIVE (never filled)" : ""}{kind ? ` · needs approval (${kind})` : ""}
                  </span>
                  {fillable ? (
                    <>
                      <input style={{ ...inputStyle, width: 160 }} placeholder={el.label || el.name || "value"}
                        value={fillValues[el.ref] ?? ""} onChange={(e) => setFillValues({ ...fillValues, [el.ref]: e.target.value })} />
                      <GhostBtn onClick={() => void run(async () => {
                        const r = await browserFill(el.ref, fillValues[el.ref] ?? "", el);
                        setStatus(r.ok ? `Filled ${el.ref}.` : r.error ?? "Fill failed.");
                        await takeSnapshot();
                      })}>Fill</GhostBtn>
                    </>
                  ) : null}
                  {!fillable ? (
                    <GhostBtn onClick={() => void run(async () => {
                      if (kind && !(await approve(`Click “${el.text || el.ref}” (${kind})?`))) return;
                      const r = await browserClick(el.ref, el, true);
                      setStatus(r.ok ? `Clicked ${el.ref}.` : r.error ?? "Click failed.");
                      await takeSnapshot();
                    })}>Click</GhostBtn>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {status ? <Note>{status}</Note> : null}
    </Section>
  );
}
