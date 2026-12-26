// Visible browser UI (v0.4.1): the live page sits inside this Browser tab —
// address bar, back/forward/reload/tabs above it, step log and Take over /
// Give back / STOP below it — while Docktron browses. The native WebView is
// placed exactly over the page placeholder (browserPlace), so Ahmad watches
// every snapshot, click and fill flash on the real page. Leaving the tab
// hides the page; it never covers Chat.
import { useEffect, useRef, useState } from "react";
import {
  browserBack, browserClick, browserClose, browserCloseTab, browserCookieNames,
  browserFill, browserForward, browserHighlight, browserNewTab, browserOpen,
  browserPause, browserPlace, browserReload, browserResume, browserScreenshot,
  browserScroll, browserSnapshot, browserState, browserStop, browserSwitchTab,
  classifyClick, isSensitiveField, normalizeUrl, runBrowserTask,
  type BrowserState, type Snapshot,
} from "../../lib/docktron-agent-browser";
import {
  BROWSER_TASK_EVENT, browserBadge, parseBrowserIntent, recordBrowserResult,
  recordBrowserSteps, sensitiveTaskRefusal, takePendingBrowserTask,
  type BrowserIntent,
} from "../../lib/docktron-visible-browser";
import { listProviders, providerChat } from "../../lib/docktron-providers-pals";
import { getMode } from "../../lib/docktron-safety";
import { Btn, GhostBtn, Note, Row, Section, inputStyle } from "./ui";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  const [paused, setPaused] = useState(false);
  const [running, setRunning] = useState(false);
  const [approval, setApproval] = useState<{ what: string; resolve: (ok: boolean) => void } | null>(null);
  const stopFlag = useRef(false);
  const pausedRef = useRef(false);
  const runningRef = useRef(false);
  const taskRef = useRef("");
  const stepsRef = useRef<string[]>([]);
  const pageRef = useRef<HTMLDivElement>(null);
  const approvalRef = useRef<HTMLDivElement>(null);
  const addressFocused = useRef(false);
  const placedRect = useRef("");
  const providers = listProviders();
  const [providerId, setProviderId] = useState(providers[0]?.id ?? "");

  const badge = browserBadge({ ...state, paused, running });
  const badgeColour = badge === "STOPPED" ? "var(--color-error)"
    : badge === "PAUSED" ? "#b7791f" : badge === "BROWSING" ? "var(--color-accent)" : "var(--color-border)";

  const addStep = (line: string) => {
    stepsRef.current = [...stepsRef.current.slice(-59), line];
    setSteps(stepsRef.current);
    recordBrowserSteps(taskRef.current, stepsRef.current);
  };
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };
  const refresh = async () => {
    const next = await browserState().catch(() => null);
    if (next) {
      setState(next);
      if (next.url && !addressFocused.current) setAddress(next.url);
      if (typeof next.paused === "boolean" && next.paused !== pausedRef.current) {
        pausedRef.current = next.paused; setPaused(next.paused);
      }
    }
    return next;
  };
  const takeSnapshot = async () => {
    const next = await browserSnapshot();
    setSnap(next);
    addStep(`Snapshot: ${next.title || next.url} (${next.elements.length} elements outlined on the page)`);
    await refresh();
    return next;
  };
  const approve = (what: string) => new Promise<boolean>((resolve) => {
    setApproval((old) => { old?.resolve(false); return { what, resolve }; });
  });
  useEffect(() => {
    if (approval) approvalRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [approval]);

  // Keep the native page glued to the placeholder while this tab is open;
  // hide it when scrolled away or when the tab unmounts.
  useEffect(() => {
    let alive = true;
    const place = () => {
      const el = pageRef.current;
      if (!el || !alive) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 50 || rect.height < 50) return;
      if (rect.bottom < 70 || rect.top > window.innerHeight - 70) {
        if (placedRect.current !== "hidden") {
          placedRect.current = "hidden";
          void browserClose().catch(() => undefined);
        }
        return;
      }
      const key = [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(",");
      if (key === placedRect.current) return;
      placedRect.current = key;
      void browserPlace(rect.left, rect.top, rect.width, rect.height)
        .then((next) => { if (alive) setState(next); })
        .catch(() => { if (alive) setStatus("Live page needs the Android app — controls and tasks still work here."); });
    };
    place();
    const timer = window.setInterval(place, 450);
    const stateTimer = window.setInterval(() => { void refresh(); }, 2500);
    window.addEventListener("resize", place);
    void refresh();
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearInterval(stateTimer);
      window.removeEventListener("resize", place);
      placedRect.current = "";
      void browserClose().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (intent: BrowserIntent, text: string, found: string[]) => {
    setAnswer(text);
    setSources(found);
    recordBrowserResult({
      id: `${Date.now()}`, task: intent.task, answer: text,
      sources: [...new Set(found)].slice(0, 8), at: new Date().toISOString(),
    });
    addStep("Done — answer and sources sent back to Chat.");
  };

  const summarise = (page: Snapshot, fallback: string) => {
    const links = page.links.filter((l) => /^https?:/.test(l.href)).slice(0, 6);
    const lines = links.map((l, i) => `[${i + 1}] ${l.text || l.href}`).join("\n");
    const excerpt = page.text.replace(/\s+/g, " ").trim().slice(0, 700);
    return {
      text: `${fallback}${lines ? `\n\nTop results:\n${lines}` : ""}${excerpt ? `\n\n${excerpt}` : ""}`,
      sources: links.length ? links.map((l) => l.href) : [page.url],
    };
  };

  const runIntent = async (intent: BrowserIntent) => {
    if (runningRef.current) { setStatus("A browsing task is already running — STOP it or wait for it to finish."); return; }
    const refusal = sensitiveTaskRefusal(intent.task);
    taskRef.current = intent.task;
    stepsRef.current = [];
    setSteps([]); setAnswer(""); setSources([]); setTask(intent.task);
    if (refusal) {
      addStep("Refused: banking/payment/password/code tasks are never automated.");
      finish(intent, refusal, []);
      return;
    }
    stopFlag.current = false;
    runningRef.current = true;
    setRunning(true);
    try {
      addStep(`Task: ${intent.task}`);
      if (intent.kind === "search" || intent.kind === "open") {
        const target = normalizeUrl(intent.query || intent.task);
        if (getMode() === "ask-first" && !(await approve(
          intent.kind === "search" ? `Search the web for “${intent.query}”?` : `Open ${target}?`))) {
          addStep("You declined — nothing opened.");
          finish(intent, "You declined, so I did not open anything.", []);
          return;
        }
        addStep(intent.kind === "search" ? `Searching for “${intent.query}”` : `Opening ${target}`);
        setState(await browserOpen(target, true));
        await sleep(600);
        const page = await takeSnapshot();
        const summary = summarise(page, intent.kind === "search"
          ? `Here is what the search for “${intent.query}” found. Watch the page above, or tap Take over to explore it yourself.`
          : `Opened ${page.title || page.url}.`);
        finish(intent, summary.text, summary.sources);
        return;
      }
      const provider = providers.find((p) => p.id === providerId) ?? providers[0];
      if (!provider) {
        // Honest partial: no brain to plan clicks, but the search still runs
        // visibly and answers with sources instead of dead-ending.
        addStep("No AI provider yet, so I will search visibly instead of clicking through pages. Add a key in Brain setup for full tasks.");
        const target = normalizeUrl(intent.task);
        if (getMode() === "ask-first" && !(await approve(`Search the web for “${intent.task}”?`))) {
          addStep("You declined — nothing opened.");
          finish(intent, "You declined, so I did not open anything.", []);
          return;
        }
        setState(await browserOpen(target, true));
        await sleep(600);
        const page = await takeSnapshot();
        const summary = summarise(page, "Search results for your task (add a brain in Chat, Fix, and I can click and fill through pages too):");
        finish(intent, summary.text, summary.sources);
        return;
      }
      const result = await runBrowserTask(intent.task, {
        approve,
        onStep: addStep,
        shouldStop: () => stopFlag.current,
        isPaused: () => pausedRef.current,
        think: (prompt) => providerChat(provider, prompt, true),
      });
      finish(intent, result.answer, result.sources);
      await takeSnapshot().catch(() => undefined);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      addStep(`Stopped: ${message}`);
      finish(intent, `Browsing stopped: ${message}`, sources);
    } finally {
      runningRef.current = false;
      setRunning(false);
      await refresh().catch(() => undefined);
    }
  };

  // Chat handoff: a queued task runs here, visibly, as soon as the tab opens.
  useEffect(() => {
    const start = () => {
      const pending = takePendingBrowserTask();
      if (pending) window.setTimeout(() => void run(() => runIntent(pending.intent)), 350);
    };
    start();
    window.addEventListener(BROWSER_TASK_EVENT, start);
    return () => window.removeEventListener(BROWSER_TASK_EVENT, start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openAddress = () => void run(async () => {
    const url = normalizeUrl(address);
    const refusal = sensitiveTaskRefusal(url);
    if (refusal) { setStatus(refusal); return; }
    if (getMode() === "ask-first" && !(await approve(`Open ${url}?`))) {
      setStatus("You declined opening that site."); return;
    }
    taskRef.current = `Open ${url}`;
    addStep(`Opening ${url}`);
    setState(await browserOpen(url, true, true));
    await sleep(600);
    await takeSnapshot();
  });

  const takeOver = () => void run(async () => {
    pausedRef.current = true;
    setPaused(true);
    setState(await browserPause());
    addStep("PAUSED — you have the page. Tap and type in it, then tap Give back.");
  });
  const giveBack = () => void run(async () => {
    pausedRef.current = false;
    setPaused(false);
    setState(await browserResume());
    addStep("Docktron has the page again and carries on.");
    await takeSnapshot().catch(() => undefined);
  });
  const stopAll = () => void run(async () => {
    stopFlag.current = true;
    pausedRef.current = false;
    setPaused(false);
    setState(await browserStop());
    addStep("STOPPED by you. Docktron will not continue this task.");
  });

  return (
    <div style={{ gridColumn: "1 / -1", minWidth: 0 }}>
    <Section title="Visible browser — watch Docktron browse"
      hint={`The live page is in this tab: Docktron's snapshots, clicks and fills flash on it, steps log below, and Take over pauses Docktron so you can tap and type yourself. Ask-first asks before opening, searching or filling; send/buy/post/delete always ask; banking/payment/password sites and password/card/code fields are refused. Mode: ${getMode()}.`}>
      <Row>
        <span aria-label={`Browser state ${badge}`} style={{ fontSize: 12, fontWeight: 800, padding: "4px 10px", borderRadius: 999, background: badgeColour, color: "#fff" }}>
          {badge}
        </span>
        <GhostBtn onClick={() => void run(async () => { setState(await browserBack()); await sleep(500); await takeSnapshot(); })}>‹ Back</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { setState(await browserForward()); await sleep(500); await takeSnapshot(); })}>Forward ›</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { setState(await browserReload()); await sleep(600); await takeSnapshot(); })}>Reload</GhostBtn>
        <input style={{ ...inputStyle, flex: 1, minWidth: 170 }} placeholder="example.com or search words"
          aria-label="Web address or search words"
          value={address} onChange={(e) => setAddress(e.target.value)}
          onFocus={() => { addressFocused.current = true; }}
          onBlur={() => { addressFocused.current = false; }}
          onKeyDown={(e) => { if (e.key === "Enter") openAddress(); }} />
        <Btn onClick={openAddress}>Open</Btn>
        <Btn danger onClick={stopAll}>STOP</Btn>
      </Row>
      <Row>
        <GhostBtn onClick={() => void run(async () => setState(await browserNewTab()))}>+ Tab</GhostBtn>
        {Array.from({ length: state?.tabs ?? 0 }, (_, i) => (
          <GhostBtn key={i} onClick={() => void run(async () => { setState(await browserSwitchTab(i)); await sleep(400); await takeSnapshot(); })}>
            {i === state?.activeTab ? `● Tab ${i + 1}` : `Tab ${i + 1}`}
          </GhostBtn>
        ))}
        <GhostBtn onClick={() => void run(async () => setState(await browserCloseTab()))}>Close tab</GhostBtn>
        {state?.url ? <Note>{state.title} — {state.url}</Note> : null}
      </Row>

      <div ref={pageRef} role="region" aria-label="Live web page Docktron is browsing"
        style={{
          marginTop: 12, height: "min(52vh, 540px)", minHeight: 300, borderRadius: 20,
          border: `1.5px solid ${paused ? "#f5a524" : "rgba(94,234,212,.65)"}`,
          boxShadow: paused ? "0 0 0 1px rgba(245,165,36,.25), 0 18px 50px rgba(0,0,0,.5)"
            : "0 0 0 1px rgba(46,230,168,.18), 0 0 34px rgba(46,230,168,.14), 0 18px 50px rgba(0,0,0,.5)",
          background: "radial-gradient(90% 80% at 50% 0%, rgba(20,184,166,.22), transparent 60%), linear-gradient(180deg,#03161d,#020a10)",
          color: "#c9e8dd", display: "grid", placeItems: "center",
          textAlign: "center", padding: 18, boxSizing: "border-box", overflow: "hidden",
        }}>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, maxWidth: "42ch" }}>
          <strong style={{ display: "block", letterSpacing: ".22em", fontSize: 12, color: "#5eead4", marginBottom: 8 }}>
            {paused ? "● PAUSED — YOU HAVE THE PAGE" : "● LIVE PAGE"}
          </strong>
          {paused
            ? "Tap and type in the page, then Give back to Docktron."
            : "The live page appears here while Docktron browses. Ask the core (“search for…”, “open…”, “check the price of…”) or type an address above — watch every step, Take over any time."}
        </p>
      </div>

      <Row>
        {paused
          ? <Btn big onClick={giveBack}>Give back to Docktron</Btn>
          : <Btn big onClick={takeOver}>Take over</Btn>}
        <Btn danger big onClick={stopAll}>STOP</Btn>
        <GhostBtn onClick={() => void run(takeSnapshot)}>Snapshot</GhostBtn>
        <GhostBtn onClick={() => void run(async () => { await browserScroll(700); addStep("Scrolled the page."); await takeSnapshot(); })}>Scroll</GhostBtn>
        <GhostBtn onClick={() => void run(async () => setShot((await browserScreenshot()).dataUrl))}>Screenshot</GhostBtn>
        <GhostBtn onClick={() => void run(async () => {
          const c = await browserCookieNames();
          setStatus(c.names.length ? `Session cookies kept on phone (names only): ${c.names.join(", ")}` : "No cookies for this site yet.");
        })}>Cookies</GhostBtn>
      </Row>
      {shot ? <img src={shot} alt="Browser screenshot" style={{ maxWidth: "100%", borderRadius: 8, marginTop: 10 }} /> : null}

      {approval ? (
        <div ref={approvalRef} role="alertdialog" aria-label="Approval needed" style={{
          border: "1.5px solid rgba(167,139,250,.75)", borderRadius: 18, padding: 16, marginTop: 12,
          background: "linear-gradient(150deg, rgba(124,92,255,.20), rgba(10,24,40,.65))",
          boxShadow: "0 0 28px rgba(124,92,255,.22)", backdropFilter: "blur(12px)",
        }}>
          <p style={{ margin: "0 0 10px", fontSize: 15 }}><strong>Approval needed:</strong> {approval.what}</p>
          <Row>
            <Btn onClick={() => { approval.resolve(true); setApproval(null); }}>Approve</Btn>
            <GhostBtn onClick={() => { approval.resolve(false); setApproval(null); }}>Decline</GhostBtn>
          </Row>
        </div>
      ) : null}

      <div aria-live="polite" aria-label="Browsing step log" style={{
        marginTop: 12, border: "1px solid rgba(94,234,212,.25)", borderRadius: 18,
        background: "linear-gradient(160deg, rgba(8,34,44,.72), rgba(3,14,22,.72))",
        boxShadow: "inset 0 1px 0 rgba(190,255,235,.07), 0 14px 36px rgba(0,0,0,.4)",
        padding: "12px 16px", maxHeight: 210, overflowY: "auto",
      }}>
        <strong style={{ fontSize: 12, letterSpacing: ".2em", color: "#5eead4" }}>STEP LOG {running ? "· WORKING — WATCH THE PAGE" : ""}</strong>
        {steps.length === 0
          ? <Note>Every opening, snapshot, click and fill will be listed here and flashed on the page.</Note>
          : <ol style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 13 }}>
              {steps.map((s, i) => <li key={i} style={{ margin: "4px 0" }}>{s}</li>)}
            </ol>}
      </div>

      <Row>
        <input style={{ ...inputStyle, flex: 1, minWidth: 200 }} placeholder="Task, e.g. check the price of a train to London tomorrow"
          aria-label="Browsing task"
          value={task} onChange={(e) => setTask(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && task.trim()) void run(() => runIntent(parseBrowserIntent(task) ?? { kind: "task", task: task.trim() })); }} />
        <select value={providerId} onChange={(e) => setProviderId(e.target.value)} aria-label="AI provider for browsing tasks">
          {providers.length === 0 ? <option value="">No provider — search only</option> : null}
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
        </select>
        <Btn disabled={running} onClick={() => {
          if (!task.trim()) { setStatus("Describe the browsing task first."); return; }
          void run(() => runIntent(parseBrowserIntent(task) ?? { kind: "task", task: task.trim() }));
        }}>{running ? "Browsing…" : "Run task"}</Btn>
      </Row>
      {answer ? <p style={{ fontSize: 14, whiteSpace: "pre-wrap" }}>{answer}</p> : null}
      {sources.length ? (
        <Note>Sources: {sources.map((s, i) => <span key={i}>[{i + 1}] {s} </span>)}</Note>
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
                        if (pausedRef.current) { setStatus("PAUSED — you have the page. Give back before Docktron fills anything."); return; }
                        await browserHighlight(el.ref, el.label);
                        await sleep(650);
                        const r = await browserFill(el.ref, fillValues[el.ref] ?? "", el);
                        addStep(r.ok ? `Filled ${el.ref} ${el.label}` : `Fill failed: ${r.error ?? ""}`);
                        setStatus(r.ok ? `Filled ${el.ref}.` : r.error ?? "Fill failed.");
                        await takeSnapshot();
                      })}>Fill</GhostBtn>
                    </>
                  ) : null}
                  {!fillable ? (
                    <GhostBtn onClick={() => void run(async () => {
                      if (pausedRef.current) { setStatus("PAUSED — you have the page. Give back before Docktron clicks anything."); return; }
                      if (kind && !(await approve(`Click “${el.text || el.ref}” (${kind})?`))) return;
                      await browserHighlight(el.ref, el.text);
                      await sleep(650);
                      const r = await browserClick(el.ref, el, true);
                      addStep(r.ok ? `Clicked ${el.ref} ${el.text}` : `Click failed: ${r.error ?? ""}`);
                      setStatus(r.ok ? `Clicked ${el.ref}.` : r.error ?? "Click failed.");
                      await sleep(800);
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
    </div>
  );
}
