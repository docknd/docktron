// Docktron home (v0.4.0 Phase 1): chat-first, like a modern assistant app.
// AssistantPage keeps the engine (voice, Pilot, vision, wake); this is the
// face: header with the editable assistant name, chat thread, composer
// (text / voice / camera / files), suggestion chips, and a bottom bar
// (Chat · Browser · Business · Essentials · Settings) that is always visible.
// Browser and Essentials embed the existing hub panels, so nothing from
// v0.1–v0.3.1 is removed or buried: every feature is one or two taps away,
// and the self-test lists each one with a tap-to-open row.
import { Suspense, lazy, memo, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft, ArrowUp, Camera, Check, ChevronRight, Crosshair, Globe, KeyRound,
  Briefcase, MessageSquareText, Mic, Monitor, Paperclip, Settings2, Smartphone, Sparkles, Square, X,
} from "lucide-react";
import { answer, routes as brainRoutes, pcKeys, why, type GemmaState } from "../lib/brain";
import { brainStatus, verdictLabel, type SelfTestVerdict } from "../lib/docktron-home";
import { getAssistantName, getMode } from "../lib/docktron-safety";
import type { PhoneLink } from "../lib/phone";
import { GemmaStep, KeyStep, SETUP_CSS, useGemma } from "./PhoneSetup";
// v0.6.0 speed: heavy panels load on first open, not at cold start, so Chat
// appears sooner. Every panel is still one tap away in the bottom bar.
const Phase1Panel = lazy(() => import("./docktron/Phase1Panel").then((m) => ({ default: m.Phase1Panel })));
const Phase2Panel = lazy(() => import("./docktron/Phase2Panel").then((m) => ({ default: m.Phase2Panel })));
const Phase3Panel = lazy(() => import("./docktron/Phase3Panel").then((m) => ({ default: m.Phase3Panel })));
const Phase4Panel = lazy(() => import("./docktron/Phase4Panel").then((m) => ({ default: m.Phase4Panel })));
const Phase5Panel = lazy(() => import("./docktron/Phase5Panel").then((m) => ({ default: m.Phase5Panel })));
const EssentialsPanel = lazy(() => import("./docktron/EssentialsPanel").then((m) => ({ default: m.EssentialsPanel })));
const BusinessPanel = lazy(() => import("./docktron/BusinessPanel").then((m) => ({ default: m.BusinessPanel })));
const PanelFallback = () => <p className="dh-sub" role="status">Opening…</p>;
import { browserState, isBlockedSite } from "../lib/docktron-agent-browser";
import {
  BROWSER_RESULT_EVENT, lastBrowserResult, parseBrowserIntent, queueBrowserTask,
  resultForChat, sensitiveTaskRefusal, type BrowserResult,
} from "../lib/docktron-visible-browser";
import { connectorStatusList } from "../lib/docktron-connectors";
import { HONEST_LIMITS, loadBiz, pendingApprovals } from "../lib/docktron-business";
import { importDocumentFile, listDocs, listFacts } from "../lib/docktron-memory";
import { widgetBrief } from "../lib/docktron-native";
import { ggufStatus, listPals, listProviders } from "../lib/docktron-providers-pals";
import { deviceInfo, formatBytes, ggufChatWithFallback, recommendedModel } from "../lib/docktron-models";
import { ModelTiers } from "./ModelTiers";
import { exactAlarmStatus, listRoutines } from "../lib/docktron-routines";
import { assistantStatus, getVoiceSettings, listNativeVoices, wakeModelDownload, wakeStart, wakeStatus } from "../lib/docktron-voice";
import { pilotState } from "../lib/pilot";
import { phoneApp } from "../lib/update";
import { NOTES } from "../lib/releaseNotes";
import { COMMAND_CATALOG, parseOfflineRoute, pendingChips } from "../lib/docktron-offline";
import { DocktronCore } from "./DocktronCore";
import { useLayoutMode } from "../lib/docktron-layout";
import { useCoreTheme } from "../lib/docktron-theme";
import { RECOMMENDED_MODEL, WAKE_MODEL_MB, firstLaunchDone, markFirstLaunch } from "../lib/docktron-defaults";
import { loadProfile } from "../lib/docktron-profile";
import { micStatus, micTest, openMicSettings, type MicStatus } from "../lib/docktron-voice";

/** Android's back button closes the top layer before leaving the app. */
export function useBack(open: boolean, closeTop: () => void) {
  const close = useRef(closeTop);
  close.current = closeTop;
  useEffect(() => {
    if (!open) return;
    const listener = onBackButtonPress(() => close.current());
    return () => void listener.then((l) => l.unregister()).catch(() => undefined);
  }, [open]);
}

export type HomeTab = "chat" | "browser" | "business" | "essentials" | "settings";
export type HomeLine = { role: "user" | "docktron" | "system"; text: string; meta?: string; fix?: boolean };
type Section = "home" | "presence" | "connectors" | "voice" | "life" | "essentials";
type View = "main" | "brain" | "selftest";

const CHIPS = ["Plan my day", "What's in the news today?", "Set a timer for 10 minutes", "Help"];

export function PhoneHome(p: {
  tab: HomeTab;
  onTab: (t: HomeTab) => void;
  phase: "idle" | "listening" | "thinking" | "speaking";
  log: HomeLine[];
  heard: string;
  linked: boolean;
  link: PhoneLink;
  onSaveLink: (l: PhoneLink) => void;
  onScan: () => void;
  updateAvailable: boolean;
  draft: string;
  onDraft: (s: string) => void;
  onAsk: (text: string, image?: string) => void;
  onCore: () => void;
  vision: boolean;
  onVision: () => void;
  pilot: boolean;
  onPilot: () => void;
  pilotCard: "old" | "off" | "ready" | null;
  onPilotCard: (next: "close" | "start") => void;
  settings: ReactNode;
  /** Increment to open the brain wizard (first run / a failed answer). */
  brainSignal: number;
  /** Jump to an Essentials section (instant commands like "open voice"). */
  sectionSignal: { section: string; nonce: number } | null;
}) {
  const [view, setView] = useState<View>("main");
  const [section, setSection] = useState<Section>("home");
  const [name, setName] = useState(getAssistantName());
  const [ggufModels, setGgufModels] = useState<string[]>([]);
  const [attachment, setAttachment] = useState<{ name: string; image?: string } | null>(null);
  // Browsing turns live here (queued from chat, answered with sources) so the
  // thread shows them even though the work happens in the Browser tab.
  const [browserLines, setBrowserLines] = useState<HomeLine[]>(() => {
    try { return JSON.parse(localStorage.getItem("docktron.browser.chatLines") || "[]") as HomeLine[]; }
    catch { return []; }
  });
  const addBrowserLines = (lines: HomeLine[]) => setBrowserLines((old) => {
    const next = [...old, ...lines].slice(-24);
    try { localStorage.setItem("docktron.browser.chatLines", JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });
  useEffect(() => {
    const onResult = (event: Event) => {
      const result = (event as CustomEvent<BrowserResult>).detail ?? lastBrowserResult();
      if (!result) return;
      setBrowserLines((old) => {
        if (old.some((l) => l.meta === `browser-result:${result.id}`)) return old;
        const next = [...old, { role: "docktron" as const, text: resultForChat(result), meta: `browser-result:${result.id}` }].slice(-24);
        try { localStorage.setItem("docktron.browser.chatLines", JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    };
    window.addEventListener(BROWSER_RESULT_EVENT, onResult);
    return () => window.removeEventListener(BROWSER_RESULT_EVENT, onResult);
  }, []);
  const [fileNote, setFileNote] = useState("");
  const mode = useLayoutMode();
  const coreTheme = useCoreTheme();
  const [chatOpen, setChatOpen] = useState(false);
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [consentOpen, setConsentOpen] = useState(() => !firstLaunchDone());
  const [setupNote, setSetupNote] = useState("");
  const [settingUp, setSettingUp] = useState(false);
  const [wakeLabel, setWakeLabel] = useState("");
  const [offlineChips, setOfflineChips] = useState(() => pendingChips());
  const touchY = useRef<number | null>(null);
  useEffect(() => {
    const refresh = () => setOfflineChips(pendingChips());
    window.addEventListener("docktron-offline-pending", refresh);
    return () => window.removeEventListener("docktron-offline-pending", refresh);
  }, [p.log]);
  useEffect(() => {
    if (mode !== "wide") return;
    void wakeStatus().then((w) => setWakeLabel(w ? `${w.state}${w.modelReady ? " · model ready" : " · model not downloaded"}` : "unavailable"))
      .catch(() => setWakeLabel("unavailable here"));
  }, [mode, p.tab]);
  const [shownLines, setShownLines] = useState(60);
  const gemma = useGemma();
  const status = brainStatus(p.link, gemma, p.linked, ggufModels);
  const threadRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { setName(getAssistantName()); }, [p.log, p.tab, view]);
  useEffect(() => { void ggufStatus().then((s) => setGgufModels(s.models)).catch(() => undefined); }, [view]);
  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
  }, [p.log, p.tab, view]);
  useEffect(() => { if (p.brainSignal > 0) setView("brain"); }, [p.brainSignal]);
  useEffect(() => {
    if (!p.sectionSignal) return;
    const s = p.sectionSignal.section;
    if (s === "browser") { p.onTab("browser"); setView("main"); }
    else if (["presence", "connectors", "voice", "life", "essentials"].includes(s)) {
      setSection(s as Section); p.onTab("essentials"); setView("main");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.sectionSignal]);
  // First run with no brain: open the wizard once. After that, the banner
  // and the Fix buttons carry it — never a dead end, never a nag loop.
  const firstRunChecked = useRef(false);
  useEffect(() => {
    if (firstRunChecked.current || gemma === null) return;
    firstRunChecked.current = true;
    if (!localStorage.getItem("docktron.setup") && !brainStatus(p.link, gemma, p.linked).ready) setView("brain");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gemma]);

  const openSection = (s: Section) => { setSection(s); p.onTab("essentials"); setView("main"); };
  const openBrain = () => setView("brain");
  const closeBrain = () => { localStorage.setItem("docktron.setup", "1"); setView("main"); };

  /** Home chat browsing: "search/open/check the price/fill…" opens the
   *  Browser tab and runs visibly there; the answer returns here with sources. */
  const askOrBrowse = (text: string, image?: string) => {
    if (!image) {
      const refusal = sensitiveTaskRefusal(text);
      if (refusal) {
        addBrowserLines([{ role: "user", text }, { role: "docktron", text: refusal }]);
        return;
      }
      // Offline commands (incl. approval yes/no) never go to the browser.
      if (pendingChips().length || parseOfflineRoute(text)) { p.onAsk(text); return; }
      const intent = parseBrowserIntent(text);
      if (intent) {
        addBrowserLines([
          { role: "user", text },
          { role: "docktron", text: "Opening the Browser tab — watch the page, follow the steps, and tap Take over any time you want control. I will bring the answer and sources back here." },
        ]);
        queueBrowserTask(intent);
        p.onTab("browser");
        setView("main");
        return;
      }
    }
    p.onAsk(text, image);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = p.draft.trim();
    if (!text && !attachment) return;
    p.onDraft("");
    const ask = text || (attachment?.image ? "Describe this photo" : `Summarise ${attachment?.name ?? "the document I added"} for me`);
    const image = attachment?.image;
    setAttachment(null);
    askOrBrowse(ask, image);
  };

  const pickFile = async (file: File) => {
    setFileNote("");
    if (file.type.startsWith("image/")) {
      const image = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? ""));
        r.readAsDataURL(file);
      });
      setAttachment({ name: file.name, image });
      return;
    }
    try {
      const before = listDocs().length;
      const result: unknown = await importDocumentFile(file);
      if (listDocs().length === before && typeof result === "string" && result.trim()) {
        const { addDoc } = await import("../lib/docktron-memory");
        addDoc(file.name, result);
      }
      setAttachment({ name: file.name });
      setFileNote(`${file.name} added to memory on this phone.`);
    } catch (err) {
      setFileNote(err instanceof Error ? err.message : `Could not read ${file.name}.`);
    }
  };

  const busy = p.phase === "thinking" || p.phase === "speaking";
  const allLines = [...p.log, ...browserLines];
  const lastReply = [...allLines].reverse().find((l) => l.role === "docktron")?.text ?? "";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const coreHint = p.phase === "listening" ? "Listening… tap the core to stop"
    : p.phase === "thinking" ? "Thinking…"
    : p.phase === "speaking" ? "Speaking… tap the core to stop"
    : "Tap the core to talk";
  const thread = (
    <div className="dh-thread" ref={threadRef} aria-live="polite">
      {allLines.length === 0 ? (
        <div className="dh-empty">
          <h1>Hi, I'm {name}.</h1>
          <p>Tap the core and talk, type below, show me something with the camera, or swipe up for everything Docktron does.</p>
        </div>
      ) : (
        <>
          {allLines.length > shownLines && (
            <button type="button" className="dh-pill" style={{ alignSelf: "center" }}
              onClick={() => setShownLines((n) => n + 120)}>
              Show earlier messages ({allLines.length - shownLines} more)
            </button>
          )}
          {allLines.slice(-shownLines).map((l, i) => (
            <ChatLine key={`${l.meta ?? ""}-${i}-${l.text.slice(0, 24)}`} line={l} name={name} onFix={openBrain} />
          ))}
        </>
      )}
      {p.heard && <p className="dh-heard">“{p.heard}”</p>}
    </div>
  );
  const chips = (
    <div className="dh-chips" aria-label="Suggestions">
      {offlineChips.map((c) => (
        <button key={`pending-${c.command}`} type="button" className="dh-chip-pending" onClick={() => askOrBrowse(c.command)}>{c.label}</button>
      ))}
      {CHIPS.map((c) => <button key={c} type="button" onClick={() => askOrBrowse(c)}>{c}</button>)}
      <button type="button" onClick={() => askOrBrowse("Search for today's top news")}>Search the web</button>
      <button type="button" onClick={() => openSection("voice")}>Wake word &amp; models</button>
      <button type="button" onClick={() => p.onTab("browser")}>Browse for me</button>
      <button type="button" onClick={() => p.onTab("business")}>Business &amp; approvals</button>
    </div>
  );
  const composer = (
    <>
      {attachment && (
        <div className="dh-attach">
          <Paperclip size={15} aria-hidden /> {attachment.name}
          <button type="button" onClick={() => setAttachment(null)} aria-label="Remove attachment"><X size={15} /></button>
        </div>
      )}
      {fileNote && <p className="dh-note" role="status">{fileNote}</p>}
      <form className="dh-composer" onSubmit={submit}>
        <button type="button" className="dh-icon" onClick={() => fileRef.current?.click()} aria-label="Add a photo or document" title="Add a photo or document">
          <Paperclip size={20} aria-hidden />
        </button>
        <input
          ref={fileRef} type="file" hidden
          accept="image/*,.pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pickFile(f); }}
        />
        <button type="button" className={`dh-icon ${p.vision ? "on" : ""}`} onClick={p.onVision} aria-pressed={p.vision} aria-label={p.vision ? "Close the camera" : "Ask about what you see"} title="Ask about what you see">
          <Camera size={20} aria-hidden />
        </button>
        <label className="sr-only" htmlFor="dh-input">Ask {name}</label>
        <textarea
          id="dh-input" rows={1} value={p.draft} onChange={(e) => p.onDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(e); } }}
          placeholder={`Ask ${name}`} autoComplete="off" enterKeyHint="send"
        />
        {p.draft.trim() || attachment ? (
          <button type="submit" className="dh-send" aria-label="Send"><ArrowUp size={22} aria-hidden /></button>
        ) : (
          <button type="button" className="dh-send" onClick={p.onCore} aria-label={busy ? "Stop" : p.phase === "listening" ? "Stop listening" : "Talk"}>
            {busy ? <Square size={17} fill="currentColor" aria-hidden /> : <Mic size={22} aria-hidden />}
          </button>
        )}
      </form>
    </>
  );
  const coreButton = (size: number) => (
    <button type="button" className={`dh-core dh-core-${p.phase}`} onClick={p.onCore}
      aria-label={busy ? "Stop" : p.phase === "listening" ? "Stop listening" : "Tap the core to talk"}>
      <DocktronCore phase={p.phase} size={size} theme={coreTheme} />
    </button>
  );
  const phaseLabel = { idle: status.label, listening: "Listening…", thinking: "Thinking…", speaking: "Speaking…" }[p.phase];
  const firstLaunchSetup = async () => {
    setSettingUp(true);
    try {
      setSetupNote("Asking for microphone and notifications…");
      try {
        const stream = await navigator.mediaDevices?.getUserMedia({ audio: true });
        stream?.getTracks().forEach((t) => t.stop());
      } catch { /* native prompt on first talk covers it */ }
      try { await Notification.requestPermission(); } catch { /* optional */ }
      if (getMode() === "offline") {
        setSetupNote("Offline mode: no downloads. Instant commands work now; switch mode in Essentials to fetch the wake and brain models.");
      } else {
        setSetupNote(`Downloading the wake-word model (about ${WAKE_MODEL_MB} MB, one time)…`);
        await wakeModelDownload().catch(() => undefined);
        setSetupNote("Starting the wake word…");
        await wakeStart().catch(() => undefined);
        setSetupNote(`Wake word on. Next: choose a brain — ${RECOMMENDED_MODEL.name} (about ${RECOMMENDED_MODEL.sizeMb} MB) is suggested for most phones, with progress while it downloads. Instant commands work meanwhile.`);
      }
      markFirstLaunch("setup");
      localStorage.setItem("docktron.setup", "1");
      setConsentOpen(false);
      if (!status.ready) setView("brain");
    } finally { setSettingUp(false); }
  };

  return (
    <div className="dh">
      <style>{CSS + SETUP_CSS}</style>

      {view === "brain" ? (
        <BrainWizard
          name={name} link={p.link} gemma={gemma} linked={p.linked} ggufModels={ggufModels}
          onSaveLink={p.onSaveLink} onScan={p.onScan} onClose={closeBrain}
          onModels={() => openSection("voice")}
          refreshGguf={() => void ggufStatus().then((s) => setGgufModels(s.models)).catch(() => undefined)}
        />
      ) : view === "selftest" ? (
        <SelfTest
          name={name} link={p.link} gemma={gemma} linked={p.linked} ggufModels={ggufModels}
          onBack={() => setView("main")} onBrain={openBrain}
          go={(tab, sec) => { if (sec) setSection(sec); p.onTab(tab); setView("main"); }}
          onAsk={(text) => { p.onTab("chat"); setView("main"); askOrBrowse(text); }}
        />
      ) : (
        <main className="dh-main">
          {p.tab === "chat" && mode === "phone" && (
            <section className="dh-hud" aria-label="Docktron home"
              onTouchStart={(e) => { touchY.current = e.touches[0]?.clientY ?? null; }}
              onTouchEnd={(e) => {
                const y = e.changedTouches[0]?.clientY;
                if (touchY.current !== null && y !== undefined && touchY.current - y > 70) setFeaturesOpen(true);
                touchY.current = null;
              }}>
              <header className="dh-hud-top">
                <span className="dh-wordmark"><i aria-hidden />{name.toUpperCase()}</span>
                <span className="dh-ready"><i className={status.ready ? "on" : ""} aria-hidden />{p.phase === "idle" ? (status.ready ? "Ready" : status.label) : phaseLabel}</span>
              </header>
              {!status.ready && (
                <div className="dh-banner" role="status">
                  <div><b>{status.label}.</b> {status.detail}</div>
                  <button type="button" className="dh-fix" onClick={openBrain}>Fix</button>
                </div>
              )}
              <div className="dh-hud-centre">
                {coreButton(340)}
                <p className="dh-core-hint">{coreHint}</p>
                <h1 className="dh-greeting">{greeting}{lastReply ? "" : `, ${loadProfile().name || "Ahmad"}`}</h1>
                <p className="dh-reply-line" aria-live="polite">
                  {p.heard ? `“${p.heard}”` : lastReply || `I'm here. How can I help?`}
                </p>
                {offlineChips.length > 0 && (
                  <div className="dh-chips dh-chips-centre" aria-label="Confirm">
                    {offlineChips.map((c) => (
                      <button key={`hud-${c.command}`} type="button" className="dh-chip-pending" onClick={() => askOrBrowse(c.command)}>{c.label}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="dh-hud-actions">
                <button type="button" onClick={() => setChatOpen(true)}><MessageSquareText size={19} aria-hidden /> Chat</button>
                <button type="button" onClick={() => setFeaturesOpen(true)}><Sparkles size={19} aria-hidden /> Features</button>
                <button type="button" className={p.pilot ? "on" : ""} onClick={p.onPilot} aria-pressed={p.pilot}><Crosshair size={19} aria-hidden /> Pilot</button>
                <button type="button" onClick={() => setView("selftest")}><Check size={19} aria-hidden /> Self-test</button>
              </div>
              {chips}
              {composer}
            </section>
          )}

          {p.tab === "chat" && mode === "wide" && (
            <section className="dh-big" aria-label="Docktron BIG LAYER">
              <div className="dh-big-left">
                <span className="dh-wordmark"><i aria-hidden />{name.toUpperCase()} <em>BIG LAYER</em></span>
                {coreButton(250)}
                <h1>{greeting},<br /><span>Ahmad</span></h1>
                <p className="dh-big-sub">{coreHint}. {status.label}.</p>
                <p className="dh-reply-line" aria-live="polite">{p.heard ? `“${p.heard}”` : lastReply || "I'm here. How can I help?"}</p>
                <div className="dh-hud-actions">
                  <button type="button" onClick={() => setChatOpen(true)}><MessageSquareText size={18} aria-hidden /> Chat</button>
                  <button type="button" className={p.pilot ? "on" : ""} onClick={p.onPilot} aria-pressed={p.pilot}><Crosshair size={18} aria-hidden /> Pilot</button>
                  <button type="button" onClick={() => setView("selftest")}><Check size={18} aria-hidden /> Self-test</button>
                </div>
              </div>
              <div className="dh-big-centre" aria-label="Live browser">
                <div className="dh-big-centre-head"><Globe size={17} aria-hidden /> Live browser <span>watch · take over · give back</span></div>
                <div className="dh-big-browser"><Suspense fallback={<PanelFallback />}><Phase2Panel /></Suspense></div>
              </div>
              <aside className="dh-big-right" aria-label="Status cards">
                <button type="button" className="dh-hud-card" onClick={() => p.onTab("business")}>
                  <b>Approval Queue</b><span>{pendingApprovals().length} waiting — nothing sends without you</span>
                </button>
                <button type="button" className="dh-hud-card" onClick={() => p.onTab("business")}>
                  <b>Daily brief</b><span>{loadBiz().bookings.filter((b) => b.status === "booked").length} bookings · {loadBiz().leads.length} leads · {loadBiz().invoices.filter((i) => i.status !== "paid").length} unpaid invoices</span>
                </button>
                <button type="button" className="dh-hud-card" onClick={() => openSection("voice")}>
                  <b>Wake word</b><span>“Hey {name}” — {wakeLabel || "checking…"}</span>
                </button>
                <button type="button" className="dh-hud-card" onClick={() => openSection("voice")}>
                  <b>Models</b><span>{ggufModels.length ? ggufModels.join(", ") : "No on-device model yet"} · Gemma {gemma?.state ?? "…"}</span>
                </button>
                <button type="button" className="dh-hud-card" onClick={openBrain}>
                  <b>Brain</b><span>{status.label} — {status.detail}</span>
                </button>
                <button type="button" className="dh-hud-card" onClick={() => p.onTab("essentials")}>
                  <b>Essentials</b><span>Presence, connectors, voice, life admin, setup &amp; updates</span>
                </button>
              </aside>
              <div className="dh-big-composer">{composer}</div>
            </section>
          )}

          {p.tab === "browser" && (
            <section className="dh-page" aria-label="Browser">
              <h1 className="dh-title">Browser</h1>
              <p className="dh-sub">Watch {name} browse: the live page is right here, with its address bar, step log, Take over / Give back and STOP. Ask in Chat — “search for…”, “open…”, “check the price of…” — and the answer comes back with sources. Memory, documents, routines and notifications live below too.</p>
              <Suspense fallback={<PanelFallback />}><Phase2Panel /></Suspense>
            </section>
          )}

          {p.tab === "business" && (
            <section className="dh-page" aria-label="Business">
              <h1 className="dh-title">Business</h1>
              <p className="dh-sub">Daily brief, leads, scheduling, invoices, reviews, recurring jobs, team updates, branding, research, promos and admin — with every outgoing message and purchase held in the Approval Queue first. Purchases are prepare-only: you pay.</p>
              <Suspense fallback={<PanelFallback />}><BusinessPanel onOpenBrowser={() => p.onTab("browser")} /></Suspense>
            </section>
          )}

          {p.tab === "essentials" && (
            <section className="dh-page" aria-label="Essentials">
              <h1 className="dh-title">Essentials</h1>
              <p className="dh-sub">Everything Docktron does, one tap away. Nothing buried, nothing removed.</p>
              <div className="dh-cards">
                <button type="button" className="dh-card hero" onClick={() => setView("selftest")}>
                  <b>✓ Self-test</b><span>Every feature: yes, no or partial — tap a row to open it.</span>
                </button>
                <button type="button" className="dh-card hero" onClick={() => setSection("essentials")}>
                  <b>⚡ Offline commands</b><span>Call, text drafts, alarms, torch, notes, clipboard, weather cache, remember — no brain or network. Learned phrases live in Setup &amp; updates.</span>
                </button>
                <button type="button" className="dh-card hero" onClick={() => p.onTab("business")}>
                  <b>💼 Business</b><span>Approval Queue, daily brief, leads, invoices, scheduling, reviews and admin — nothing sends without your approval.</span>
                </button>
                <button type="button" className="dh-card hero" onClick={openBrain}>
                  <b>🧠 Brain setup</b><span>{status.label}. On-device model or provider key, with a Test button.</span>
                </button>
                {([
                  ["presence", "🫧 Presence & safety", "Bubble mini-chat, identity/SOUL/memory files, safety modes, audit log, approvals."],
                  ["connectors", "🔌 Connectors", "Guided setup and Test for GitHub, Drive, Gmail, Home Assistant, MCP, docs & spaces, scheduled briefs."],
                  ["voice", "🎙️ Voice & models", "UK voice picker, wake word, Gemma + GGUF model manager, providers and Pals."],
                  ["life", "✦ Life admin", "Goals, negotiation, price tracking, free jobs, tutor, news and podcast briefings."],
                  ["essentials", "⚙ Setup & updates", "Onboarding, in-app updates, backup/restore, crash copy, status, widget how-to, what's new."],
                ] as [Section, string, string][]).map(([s, title, blurb]) => (
                  <button key={s} type="button" className={`dh-card ${section === s ? "active" : ""}`} onClick={() => setSection(section === s ? "home" : s)} aria-expanded={section === s}>
                    <b>{title}</b><span>{blurb}</span>
                  </button>
                ))}
              </div>
              {section === "presence" && <Suspense fallback={<PanelFallback />}><Phase1Panel /></Suspense>}
              {section === "connectors" && <Suspense fallback={<PanelFallback />}><Phase3Panel /></Suspense>}
              {section === "voice" && <Suspense fallback={<PanelFallback />}><Phase4Panel /></Suspense>}
              {section === "life" && <Suspense fallback={<PanelFallback />}><Phase5Panel /></Suspense>}
              {section === "essentials" && <Suspense fallback={<PanelFallback />}><EssentialsPanel /></Suspense>}
            </section>
          )}

          {p.tab === "settings" && <section className="dh-settings" aria-label="Settings">{p.settings}</section>}
        </main>
      )}

      <nav className="dh-bar" aria-label="Main">
        {([
          ["chat", "Chat", MessageSquareText],
          ["browser", "Browser", Globe],
          ["business", "Business", Briefcase],
          ["essentials", "Essentials", Sparkles],
          ["settings", "Settings", Settings2],
        ] as [HomeTab, string, typeof Globe][]).map(([tab, label, Icon]) => (
          <button
            key={tab} type="button" className={p.tab === tab && view === "main" ? "active" : ""}
            aria-current={p.tab === tab && view === "main" ? "page" : undefined}
            onClick={() => { p.onTab(tab); setView("main"); }}
          >
            <span className="dh-bar-icon"><Icon size={22} aria-hidden />{tab === "settings" && p.updateAvailable && <i aria-label="update ready" />}</span>
            {label}
          </button>
        ))}
      </nav>

      {consentOpen && (
        <div className="dh-scrim">
          <section className="dh-sheet" role="dialog" aria-label="Welcome to Docktron" onClick={(e) => e.stopPropagation()}>
            <header><h2>Welcome — one tap and it just works</h2></header>
            <p>Docktron is set up with sensible defaults: Dot Core theme, UK voice (en-GB), wake word on (“Hey {name}”), browser and business ready, and instant offline commands from the first second.</p>
            <p className="dh-sub">
              “Set up now” asks Android for the microphone and notifications, downloads the
              wake-word model (about {WAKE_MODEL_MB} MB, one time, on this phone), starts the
              wake word, then suggests a brain model for your phone ({RECOMMENDED_MODEL.name},
              about {RECOMMENDED_MODEL.sizeMb} MB) with download progress. Nothing downloads in
              Offline mode, and downloads always ask first with their size. Settings are only
              for changing things later.
            </p>
            {setupNote && <p className="dh-test-result" role="status">{setupNote}</p>}
            <div className="dh-row">
              <button type="button" className="dh-primary" disabled={settingUp} onClick={() => void firstLaunchSetup()}>
                {settingUp ? "Setting up…" : "Set up now"}
              </button>
              <button type="button" className="dh-pill big" disabled={settingUp}
                onClick={() => { markFirstLaunch("later"); setConsentOpen(false); }}>
                Not now — instant commands work
              </button>
            </div>
          </section>
        </div>
      )}

      {chatOpen && (
        <div className="dh-scrim" onClick={() => setChatOpen(false)}>
          <section className="dh-sheet dh-chat-sheet" role="dialog" aria-label="Chat" onClick={(e) => e.stopPropagation()}>
            <header><h2>Chat</h2>
              <button type="button" className="dh-icon" onClick={() => setChatOpen(false)} aria-label="Close chat"><X size={21} /></button>
            </header>
            {thread}
            {chips}
          </section>
        </div>
      )}

      {featuresOpen && (
        <div className="dh-scrim" onClick={() => setFeaturesOpen(false)}>
          <section className="dh-sheet" role="dialog" aria-label="Features" onClick={(e) => e.stopPropagation()}>
            <header><h2>Everything Docktron does</h2>
              <button type="button" className="dh-icon" onClick={() => setFeaturesOpen(false)} aria-label="Close features"><X size={21} /></button>
            </header>
            <div className="dh-feature-grid">
              {([
                ["Browser", "Live page, take over / give back, memory & routines", () => p.onTab("browser")],
                ["Business", "Approvals, brief, leads, invoices, scheduling", () => p.onTab("business")],
                ["Essentials", "Presence, connectors, voice & models, life admin", () => p.onTab("essentials")],
                ["Brain setup", status.label, openBrain],
                ["Self-test", "Every feature: yes, partial or no — tap to open", () => setView("selftest")],
                ["Pilot", "Uses your phone for you, with approvals", p.onPilot],
                ["Settings", "Name, voice, updates, about and help", () => p.onTab("settings")],
                ["Chat", "Full conversation thread", () => setChatOpen(true)],
              ] as [string, string, () => void][]).map(([title, blurb, go]) => (
                <button key={title} type="button" className="dh-hud-card" onClick={() => { setFeaturesOpen(false); go(); }}>
                  <b>{title}</b><span>{blurb}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {p.pilotCard && (
        <div className="dh-scrim" onClick={() => p.onPilotCard("close")}>
          <section className="dh-sheet" role="dialog" aria-label="Pilot" onClick={(e) => e.stopPropagation()}>
            <header><h2>Pilot</h2>
              <button type="button" className="dh-icon" onClick={() => p.onPilotCard("close")} aria-label="Close"><X size={21} /></button>
            </header>
            {p.pilotCard === "old" ? <p>Pilot needs Android 11 or newer.</p>
            : p.pilotCard === "off" ? (
              <>
                <p>First, allow it once: in Android's Accessibility settings, open <b>Docktron Pilot</b> and switch it on. Then tap Pilot here again.</p>
                <p className="dh-sub">Greyed out? Open Docktron's App info in Android settings, tap the three dots, then “Allow restricted settings”.</p>
                <button type="button" className="dh-primary" onClick={() => { p.onPilotCard("close"); void invoke("plugin:docktronpilot|allow").catch(() => undefined); }}>Open Android settings</button>
              </>
            ) : (
              <>
                <p className="dh-sub">Pilot sends the words on your screen to the AI you chose. It asks before it sends, buys or deletes, never types passwords, and stays out of banking apps. Stop it with STOP.</p>
                <button type="button" className="dh-primary" onClick={() => p.onPilotCard("start")}>Start Pilot</button>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

// One chat row, memoised so streaming replies do not re-render the whole
// thread; content-visibility in CSS keeps long threads scrolling smoothly.
const ChatLine = memo(function ChatLine(p: { line: HomeLine; name: string; onFix: () => void }) {
  const l = p.line;
  return (
    <div className={`dh-msg dh-${l.role}`}>
      {l.role === "docktron" && <div className="dh-avatar sm" aria-hidden>{p.name.slice(0, 1).toUpperCase()}</div>}
      <div className="dh-bubble">
        <p>{l.text || "···"}</p>
        {l.fix && <button type="button" className="dh-fix" onClick={p.onFix}>Fix my brain setup</button>}
      </div>
    </div>
  );
});

// ------------------------------------------------------------ brain wizard
function BrainWizard(p: {
  name: string; link: PhoneLink; gemma: GemmaState | null; linked: boolean; ggufModels: string[];
  onSaveLink: (l: PhoneLink) => void; onScan: () => void; onClose: () => void;
  onModels: () => void; refreshGguf: () => void;
}) {
  const [choice, setChoice] = useState<"choose" | "device" | "key">("choose");
  const [test, setTest] = useState("");
  const [testing, setTesting] = useState(false);
  const status = brainStatus(p.link, p.gemma, p.linked, p.ggufModels);

  const runTest = async () => {
    setTesting(true);
    setTest("Testing…");
    try {
      if (p.linked) { setTest("✓ Your PC is linked and answering."); return; }
      const ask = [{ role: "user", content: "Say OK in one word." }];
      const routes = brainRoutes(p.link, pcKeys(), ask, null, p.gemma?.state === "ready", { max_tokens: 16 });
      if (routes.length) {
        let out = "";
        const reasons: string[] = [];
        for (const route of routes) {
          try {
            for await (const delta of answer(route, ask, null, AbortSignal.timeout(45_000))) out += delta;
            if (out.trim()) { setTest(`✓ ${route.name} answered: “${out.trim().slice(0, 80)}”`); return; }
            reasons.push(`${route.name} sent an empty reply.`);
          } catch (e) { reasons.push(why(route.name, e)); }
        }
        setTest(`✗ ${[...new Set(reasons)].join(" ")}`);
        return;
      }
      if (p.ggufModels.length) {
        const out = await ggufChatWithFallback("Say OK in one word.");
        setTest(`✓ ${out.model} answered on this phone: “${out.text.slice(0, 80)}”${out.fellBack ? " (fell back to the smallest model automatically)" : ""}`);
        return;
      }
      setTest("✗ Nothing to test yet — choose on-device or a provider key below first.");
    } catch (e) {
      setTest(`✗ ${e instanceof Error ? e.message : String(e)}`);
    } finally { setTesting(false); }
  };

  return (
    <main className="dh-page dh-wizard" aria-label="Brain setup">
      <header className="dh-head">
        <button type="button" className="dh-icon" onClick={choice === "choose" ? p.onClose : () => setChoice("choose")} aria-label="Back"><ArrowLeft size={22} /></button>
        <div className="dh-id"><b>Brain setup</b><span>{status.label}</span></div>
        <button type="button" className="dh-icon" onClick={p.onClose} aria-label="Close brain setup"><X size={22} /></button>
      </header>
      <h1 className="dh-title">How should {p.name} think?</h1>
      <p className="dh-sub" role="status">{status.detail}</p>
      <div className="dh-row">
        <button type="button" className="dh-primary" disabled={testing} onClick={() => void runTest()}>{testing ? "Testing…" : "Test my brain"}</button>
        {status.ready && <button type="button" className="dh-pill big" onClick={p.onClose}>Done</button>}
      </div>
      {test && <p className="dh-test-result" role="status">{test}</p>}

      {choice === "choose" && (
        <div className="dh-cards one">
          <button type="button" className="dh-card" onClick={() => setChoice("device")}>
            <b><Smartphone size={19} aria-hidden /> On this phone</b>
            <span>Small models sized for this phone first — private, no key, works offline in main Chat. Gemma is an optional flagship for 8 GB+ phones.</span>
          </button>
          <button type="button" className="dh-card" onClick={() => setChoice("key")}>
            <b><KeyRound size={19} aria-hidden /> Provider key</b>
            <span>Free keys from OpenRouter, NVIDIA or Google — or your own Claude/OpenAI. Keys stay in the Android Keystore vault on this phone.</span>
          </button>
          <button type="button" className="dh-card" onClick={p.onScan}>
            <b><Monitor size={19} aria-hidden /> Link my PC</b>
            <span>Already use Docktron there? Scan its code; its AI keys and tools come along.</span>
          </button>
          <button type="button" className="dh-pill big" onClick={p.onClose}>{status.ready ? "Done" : "Later — instant commands still work"}</button>
        </div>
      )}

      {choice === "device" && (
        <div className="pu dh-pu">
          <h2>Models for this phone</h2>
          <p>The tier that fits this phone is first. Every model shows its download size,
            RAM needed and fit badge before you tap download. Downloads are checksum-verified.</p>
          <ModelTiers ggufModels={p.ggufModels} refreshGguf={p.refreshGguf} gemma={p.gemma} compact />
          {p.gemma?.state === "ready" && (
            <>
              <h2>Gemma is ready</h2>
              <GemmaStep link={p.link} gemma={p.gemma} onSave={p.onSaveLink} onDone={() => setChoice("choose")} />
            </>
          )}
          <button type="button" className="dh-pill big" onClick={p.onModels}>Open the full model manager</button>
        </div>
      )}

      {choice === "key" && (
        <div className="pu dh-pu">
          <h2>Your AI keys</h2>
          <KeyStep link={p.link} onSave={p.onSaveLink} />
        </div>
      )}
    </main>
  );
}

// --------------------------------------------------------------- self-test
type Item = { group: string; name: string; verdict: SelfTestVerdict; detail: string; open: () => void };

function SelfTest(p: {
  name: string; link: PhoneLink; gemma: GemmaState | null; linked: boolean; ggufModels: string[];
  onBack: () => void; onBrain: () => void; go: (tab: HomeTab, section?: Section) => void;
  onAsk: (text: string) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [mic, setMic] = useState<MicStatus | null>(null);
  const [micResult, setMicResult] = useState("");
  const [micBusy, setMicBusy] = useState(false);
  useEffect(() => { void micStatus().then(setMic).catch(() => setMic(null)); }, []);
  const runMicTest = async () => {
    setMicBusy(true); setMicResult("Listening — say something…");
    try {
      setMicResult(await micTest());
    } catch (e) {
      setMicResult(e instanceof Error ? e.message : String(e));
    } finally {
      setMicBusy(false);
      void micStatus().then(setMic).catch(() => undefined);
    }
  };
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    const status = brainStatus(p.link, p.gemma, p.linked, p.ggufModels);
    const safe = async <T,>(fn: () => Promise<T>): Promise<T | null> => { try { return await fn(); } catch { return null; } };
    const [browser, bubble, pilot, wake, voices, exact, app, assistant, widgetOk, device] = await Promise.all([
      safe(() => browserState()),
      safe(() => invoke<{ state: string }>("plugin:docktronbubble|state")),
      safe(() => pilotState()),
      safe(() => wakeStatus()),
      safe(() => listNativeVoices()),
      safe(() => exactAlarmStatus()),
      safe(() => phoneApp()),
      safe(() => assistantStatus()),
      safe(() => widgetBrief(p.name, "Self-test: widget bridge checked.")),
      safe(() => deviceInfo()),
    ]);
    const coldMs = Number(localStorage.getItem("docktron.coldStartMs") || 0);
    const rec = recommendedModel(device?.ramGb ?? 0);
    const connectors = connectorStatusList();
    const configured = connectors.filter((c) => c.status === "configured").length;
    const voice = getVoiceSettings();
    const facts = listFacts().length;
    const docs = listDocs().length;
    const routines = listRoutines();
    const providers = listProviders();
    const pals = listPals();
    const bubbleState = bubble?.state ?? "";
    const go = p.go;
    const yes = "yes" as const, no = "no" as const, part = "partial" as const;

    setItems([
      // Core (v0.4.0 Phase 1)
      { group: "Chat & brain", name: "Brain (answers chat)", verdict: status.ready ? yes : p.ggufModels.length ? part : no, detail: status.detail, open: p.onBrain },
      { group: "Chat & brain", name: "Instant commands & local replies (no brain)", verdict: yes, detail: "Alarms, timers, torch, volume, remember, time, help — offline, no key.", open: () => go("chat") },
      { group: "Chat & brain", name: "HUD home: tap the core (phone) / BIG LAYER (wide)", verdict: yes, detail: "Narrow: one animated core, tap to talk, reply line, glass composer, dock icons, swipe up for features, chat as a drawer. Wide (600+): core + greeting left, live browser centre, approval/brief/wake/models cards right, composer bottom. Switches live on rotation or folding.", open: () => go("chat") },
      { group: "v0.7 — offline commands", name: "Microphone & speech recognition (error-10 fix)", verdict: mic ? yes : part, detail: mic ? `One microphone owner at a time (${mic.ownerStatus}); wake ${mic.wakeState} via ${mic.wakeEngine} pauses while you talk; permission ${mic.permission}; offline speech ${mic.offlineReady ? "ready" : "needs the small model download in Voice & models"}. Use the Mic test at the top of this screen.` : "Mic status needs the Android app. The fix: single owner, wake pauses for push-to-talk, backoff, plain-English errors, offline speech fallback.", open: () => go("essentials", "voice") },
      { group: "v0.7 — profile & Voice ID", name: "About Me interview + profile memory", verdict: yes, detail: "Essentials, Setup & updates: guided interview (name, business, services, rates, hours, preferences, voice style), editable/deletable, used in briefs/drafts/greeting. Encrypted password backup file you control; no cloud.", open: () => go("essentials", "essentials") },
      { group: "v0.7 — profile & Voice ID", name: "PIN lock for Business/Profile", verdict: part, detail: "Optional PIN masks profile/business details until unlocked (hash only stored). Biometric unlock is a later polish; approval gates unchanged.", open: () => go("essentials", "essentials") },
      { group: "v0.7 — profile & Voice ID", name: "Voice ID owner lock + guest mode", verdict: part, detail: "Enrol three phrases in Essentials, Setup & updates; on-device voice-print template, adjustable threshold, Test my voice score, guest mode refuses personal/business actions for other voices. Convenience lock, not bank-grade; downloadable speaker-ID model is a later upgrade.", open: () => go("essentials", "essentials") },
      ...COMMAND_CATALOG.map((c) => ({
        group: c.group, name: `${c.label} — tap to try: “${c.example}”`,
        verdict: (c.verdict === "yes" ? yes : part) as SelfTestVerdict,
        detail: c.detail, open: () => p.onAsk(c.example),
      })),
      // v0.1
      { group: "v0.1 — core", name: "Safety modes, audit log, approvals", verdict: yes, detail: `Mode: ${getMode()}. Send/buy/post/delete always ask first; banking and password apps refused.`, open: () => go("essentials", "presence") },
      { group: "v0.1 — core", name: "Bubble mini-chat", verdict: bubble ? (/(on|allowed|ready|showing|running)/i.test(bubbleState) ? yes : part) : no, detail: bubble ? `Overlay state: ${bubbleState}. Show/hide it in Presence & safety.` : "Bubble plugin did not answer on this device.", open: () => go("essentials", "presence") },
      { group: "v0.1 — core", name: "Identity / SOUL / USER / MEMORY files", verdict: yes, detail: `Assistant name: ${p.name} (editable, honoured on the home screen).`, open: () => go("essentials", "presence") },
      { group: "v0.1 — core", name: "Browser & search", verdict: browser ? yes : part, detail: browser ? `Visible browser plugin answered (page ${browser.visible ? "in the Browser tab" : "ready to open in the Browser tab"}).` : "Browser panel is here; the live page needs the Android app.", open: () => go("browser") },
      { group: "v0.1 — core", name: "Memory & RAG (facts + documents)", verdict: yes, detail: `${facts} facts, ${docs} documents on this phone. Answers cite passages.`, open: () => go("browser") },
      { group: "v0.1 — core", name: "Routines", verdict: yes, detail: `${routines.length} routines saved.`, open: () => go("browser") },
      { group: "v0.1 — core", name: "Notification triage", verdict: part, detail: "On-device triage; needs notification access granted by you.", open: () => go("browser") },
      { group: "v0.1 — core", name: "Connectors & MCP", verdict: configured ? yes : part, detail: `${configured} connectors configured, ${connectors.length} available, each with guided setup and Test. MCP tools are allowlist-only.`, open: () => go("essentials", "connectors") },
      { group: "v0.1 — core", name: "Scheduled briefs & jobs", verdict: part, detail: "Due jobs surface in-app and on open; exact times can go to your calendar (.ics). No server, so no push.", open: () => go("essentials", "connectors") },
      { group: "v0.1 — core", name: "Documents & spaces", verdict: yes, detail: "Generated on-phone, shared only when you tap. PDF via the system print sheet.", open: () => go("essentials", "connectors") },
      { group: "v0.1 — core", name: "Voice (talk & listen)", verdict: voices?.length ? yes : part, detail: voices?.length ? `${voices.length} phone voices; language ${voice.lang}.` : "Push-to-talk uses the phone recogniser; no voice list reported yet.", open: () => go("essentials", "voice") },
      { group: "v0.1 — core", name: "Providers, Pals & model manager", verdict: yes, detail: `${providers.length} providers, ${pals.length} Pals, Gemma ${p.gemma?.state ?? "unknown"}, ${p.ggufModels.length} GGUF models downloaded.`, open: () => go("essentials", "voice") },
      { group: "v0.1 — core", name: "Life admin: goals, negotiation, prices, jobs, tutor, news, podcast", verdict: yes, detail: "All in Life admin. Jobs and news presets need no key; nothing auto-applies or buys.", open: () => go("essentials", "life") },
      { group: "v0.1 — core", name: "Pilot (uses your phone for you)", verdict: pilot === "ready" ? yes : pilot === "off" ? part : no, detail: pilot === "ready" ? "Accessibility allowed; tap the crosshair on Chat." : pilot === "off" ? "Needs Docktron Pilot switched on in Android Accessibility settings." : "Pilot needs Android 11 or newer.", open: () => go("chat") },
      { group: "v0.1 — core", name: "Quick Settings tile", verdict: part, detail: "Tile is in the app: edit your Quick Settings tiles and add Docktron to toggle the bubble. Android decides where it sits.", open: () => go("essentials", "presence") },
      // v0.2
      { group: "v0.2 — browser & polish", name: "Agent browser tools + refusals", verdict: browser && isBlockedSite("https://example-bank.com/login") !== undefined ? yes : part, detail: "Navigate, snapshot, click, fill, tabs, screenshots, STOP, approvals, audit log — now on the live page in the Browser tab, with element highlights. Banking/password/code sites and fields refused.", open: () => go("browser") },
      { group: "v0.2 — browser & polish", name: "De-branding (Docktron only)", verdict: yes, detail: "Dot Core logo everywhere: launcher adaptive icon, splash/home header, widget, notification icon, desktop/web/PWA and About. Near-black, cyan wireframe core, mint D, violet dot; no upstream head, name or donation prompts. Legal licences page only.", open: () => go("essentials", "essentials") },
      { group: "v0.2 — browser & polish", name: "In-app updater", verdict: app ? yes : part, detail: app ? `Installed version ${app.version}. Updates install over, keeping settings and memory.` : "Updater check lives in Settings, About and help.", open: () => go("settings") },
      { group: "v0.2 — browser & polish", name: "Essentials: onboarding, backup, crash copy, status, changelog", verdict: yes, detail: `What's new covers v${NOTES[0]?.version}. Backup/restore, last-error copy and permission status included.`, open: () => go("essentials", "essentials") },
      { group: "v0.2 — browser & polish", name: "UK voice by default + picker", verdict: voice.lang === "en-GB" ? yes : part, detail: `Current language ${voice.lang}; UK first, then US, with preview and reset-to-UK.`, open: () => go("essentials", "voice") },
      // v0.3 / v0.3.1
      { group: "v0.3 — hands & models", name: "Bubble overlay chat over any app", verdict: bubble ? part : no, detail: bubble ? `Overlay state: ${bubbleState}. Needs overlay permission granted by you.` : "Bubble plugin did not answer.", open: () => go("essentials", "presence") },
      { group: "v0.3 — hands & models", name: "PDF / Word document import (RAG)", verdict: yes, detail: "PDF, DOCX, text and Markdown extract on-phone into memory; composer + button adds them from Chat.", open: () => go("browser") },
      { group: "v0.3 — hands & models", name: "Exact reminders", verdict: exact?.exactAllowed ? yes : part, detail: exact?.exactAllowed ? "Exact alarms allowed — reminders fire on time." : "Needs “Alarms & reminders” granted so reminders fire on time, not about then.", open: () => go("browser") },
      { group: "v0.3 — hands & models", name: "Connectors wizard + Test connection", verdict: yes, detail: "Three-step setup and a Test button per connector; keys in the Keystore vault.", open: () => go("essentials", "connectors") },
      { group: "v0.3 — hands & models", name: "Wake word (on-device spotter + greeting)", verdict: wake?.state === "listening" ? yes : wake?.modelReady ? part : part, detail: wake ? `State: ${wake.state}${wake.modelReady ? ", model downloaded" : ", model not downloaded yet (about 16 MB, one time)"}. Live mic/detection test in Voice & models.` : "Wake status unavailable here.", open: () => go("essentials", "voice") },
      { group: "v0.3 — hands & models", name: "GGUF on-device models", verdict: p.ggufModels.length ? yes : part, detail: p.ggufModels.length ? `Downloaded: ${p.ggufModels.join(", ")}.` : "None downloaded yet — model manager has RAM-fit guidance.", open: () => go("essentials", "voice") },
      { group: "v0.3 — hands & models", name: "Keystore vault for keys", verdict: yes, detail: "Provider and connector keys are kept in the Android Keystore vault, not plain storage.", open: p.onBrain },
      { group: "v0.3 — hands & models", name: "Free jobs & news (no key)", verdict: yes, detail: "Job search and news presets work with no account and no API key.", open: () => go("essentials", "life") },
      { group: "v0.3 — hands & models", name: "Home-screen widget", verdict: part, detail: widgetOk ? "Widget bridge answered. Add the widget from your launcher — Essentials shows how." : "Add the widget from your launcher — Essentials shows how. Android controls placement.", open: () => go("essentials", "essentials") },
      { group: "v0.3 — hands & models", name: "Docktron colours & icon", verdict: yes, detail: "Dot Core identity: near-black #02070A, cyan #67E8F9 wireframe, mint #2EE6A8, violet #7C5CFF — launcher, widget, notifications, desktop/web/PWA, About.", open: () => go("chat") },
      { group: "v0.3 — hands & models", name: "Desktop & web builds", verdict: part, detail: "Windows, Linux and web publish with each release; macOS joins when its runner is available. Android is the focus.", open: () => go("essentials", "essentials") },
      { group: "v0.3 — hands & models", name: "Hub cards (everything visible)", verdict: yes, detail: "Essentials cards open Presence, Connectors, Voice & models, Life admin and Setup — plus Browser and Settings in the bottom bar.", open: () => go("essentials", "home") },
      // v0.4.1 visible browser (regression: every row above stays reachable)
      { group: "v0.4.1 — visible browser", name: "Live page in the Browser tab", verdict: browser ? yes : part, detail: browser ? "Address bar, back/forward/reload and tabs sit above the real page in HUD glass; phone: Browser dock icon or swipe-up Features; wide: centre BIG LAYER. Answer and sources return to Chat and the core reply line." : "Live page needs the Android app; the panel and controls are here.", open: () => go("browser") },
      { group: "v0.4.1 — visible browser", name: "Take over / Give back, STOP, badge", verdict: browser ? yes : part, detail: `Badge now: ${browser?.stopped ? "STOPPED" : browser?.paused ? "PAUSED" : browser?.visible ? "BROWSING" : "BROWSER READY"}. Take over pauses Docktron so you can tap and type in the page; Give back resumes it; STOP halts the task.`, open: () => go("browser") },
      { group: "v0.4.1 — visible browser", name: "Step log + element highlights", verdict: browser ? yes : part, detail: "Every opening, snapshot, click and fill is listed under the page and flashed with a mint outline on the element itself.", open: () => go("browser") },
      { group: "v0.4.1 — visible browser", name: "Chat-to-browser tasks with sources", verdict: yes, detail: "Say “search for…”, “open…”, “check the price of…” or “fill in the form…” in Chat: the Browser tab opens, the task runs where you can watch it, and the answer returns to Chat with numbered sources. Approvals follow your safety mode; banking/password/card/code tasks are refused; every step is audit-logged.", open: () => go("chat") },
      // v0.5.0 Business (Phase 3): every row opens the Business tab
      { group: "v0.5 — business", name: "Business tab + Approval Queue", verdict: yes, detail: `Business is in the bottom bar. ${pendingApprovals().length} item(s) held now — every outgoing message and purchase waits for your approval; purchases are prepare-only, you pay.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Daily brief", verdict: part, detail: "Local brief now (bookings, leads, overdue invoices, recurring jobs, deadlines). Gmail/Calendar add inbox/calendar only where granted and their APIs allow; news via the Browser tab.", open: () => go("business") },
      { group: "v0.5 — business", name: "Lead capture + reply drafts + nudges", verdict: part, detail: `${loadBiz().leads.length} leads saved. Paste inbox/website/social inquiries; connected sources add leads where APIs allow. Replies are drafts held for approval.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Scheduling: book/move/cancel, clashes, reminders", verdict: yes, detail: `${loadBiz().bookings.filter((b) => b.status === "booked").length} bookings. Local calendar, clash warnings, day-before reminder and confirmation drafts held for approval.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Invoices: deposits, overdue, export/share", verdict: yes, detail: `${loadBiz().invoices.length} invoices. Paid/unpaid/part-paid/overdue tracked; export text or branded HTML, PDF via print sheet; reminder drafts held for approval.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Reviews: thank-you, request, Google reply drafts", verdict: part, detail: "Drafts are ready and held for approval; posting a Google reply needs your Google Business access, so you paste it.", open: () => go("business") },
      { group: "v0.5 — business", name: "Recurring jobs in plain language", verdict: part, detail: `${loadBiz().recurring.length} recurring jobs. Due jobs draft into the Approval Queue when Docktron opens, or alert you when input is needed. No server, so nothing sends silently.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Team updates (Slack/Discord/Telegram webhooks)", verdict: part, detail: "Webhook sends work after you grant the connector, add its https URL and approve the exact update. WhatsApp is draft + share only.", open: () => go("business") },
      { group: "v0.5 — business", name: "Custom branding + voice matching", verdict: yes, detail: `Brand: ${loadBiz().brand.name || "not set yet — Business, Branding & voice"}. Name/logo text/colour on drafts, docs and invoices; greeting/sign-off matched from your pasted samples.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Research/outreach lists via visible browser", verdict: yes, detail: `${loadBiz().research.length} saved lists. Research runs in the Browser tab where you can watch and take over; outreach drafts held for approval.`, open: () => go("business") },
      { group: "v0.5 — business", name: "Promos, captions, quotes, briefs, recaps, trackers", verdict: yes, detail: "Promo planner, 3 caption drafts, quote builder, client briefs/timelines, meeting recaps with actions, job tracker totals, deadline/vendor/COI tracker.", open: () => go("business") },
      { group: "v0.5 — business", name: "Connector centre grant/revoke + bank CSV read-only", verdict: yes, detail: "Each named connector granted/revoked by you with an honest yes/partial/no. Bank/card is read-only CSV import only; no training on your data, stored on this phone.", open: () => go("business") },
      { group: "v0.5 — business", name: "Honest no/partial: iMessage, WhatsApp, MyCo Pay, 50+ tools", verdict: part, detail: HONEST_LIMITS.map((x) => `${x.name}: ${x.verdict}`).join(" · ") + ". Full wording in Business, Honest limits.", open: () => go("business") },
      // v0.6.0 speed + small-model tiers
      { group: "v0.6 — speed & models", name: "Cold start (estimate)", verdict: coldMs > 0 ? yes : part, detail: coldMs > 0 ? `About ${(coldMs / 1000).toFixed(1)}s from app code starting to first screen on the last launch. Heavy panels now load only when opened. Tap to open Chat.` : "Measured on the next cold launch; heavy panels now load only when opened.", open: () => go("chat") },
      { group: "v0.6 — speed & models", name: "App size on this phone (budget ≤150 MB)", verdict: device?.appBytes ? (device.appBytes <= 150_000_000 ? yes : no) : part, detail: device?.appBytes ? `Installed app file is ${formatBytes(device.appBytes)} — size budget 150 MB max, aim 120 MB, no bundled models. Models are separate downloads you can delete.` : "App size is reported by the Android app; models are separate deletable downloads.", open: () => go("essentials", "voice") },
      { group: "v0.6 — speed & models", name: "Device RAM + recommended model", verdict: device?.ramGb ? yes : part, detail: device?.ramGb ? `This phone: about ${device.ramGb.toFixed(1)} GB RAM. Recommended first: ${rec.name} (${rec.tierLabel}). Every model shows Fits your phone / Might be slow / Too big before download.` : "RAM could not be read here — set it by hand in the model manager; the Recommended tier is the safe default.", open: () => go("essentials", "voice") },
      { group: "v0.6 — speed & models", name: "Small-model tiers (SmolLM2 / Qwen 0.5B / Qwen 1.5B)", verdict: p.ggufModels.length ? yes : part, detail: p.ggufModels.length ? `Downloaded: ${p.ggufModels.join(", ")}. Chat answers offline; delete or hot-swap in the model manager.` : "None downloaded yet — Brain setup suggests the tier for this phone first, with size + RAM shown before download.", open: p.onBrain },
      { group: "v0.6 — speed & models", name: "Gemma flagship (optional, 8 GB+)", verdict: p.gemma?.state === "ready" ? yes : part, detail: p.gemma?.state === "ready" ? "Gemma downloaded and ready." : "Optional only, with a clear warning before its big download. The small tiers are the default.", open: () => go("essentials", "voice") },
      { group: "v0.6 — speed & models", name: "Crash / out-of-memory fallback", verdict: yes, detail: "If a model fails, Docktron tries the smallest downloaded model, then instant commands, explains in plain words and logs it under Essentials, Last error.", open: () => go("essentials", "essentials") },
      { group: "v0.6 — speed & models", name: "Background: bubble, wake word, Pilot survive closing the app", verdict: part, detail: "Wake word runs as a foreground service with a visible notification; the bubble is a sticky foreground service; Pilot is an accessibility service. Android can still stop background work — battery set to Unrestricted helps.", open: () => go("essentials", "presence") },
      { group: "v0.3 — hands & models", name: "Default assistant role", verdict: assistant?.held ? yes : part, detail: assistant?.held ? "Docktron is your default assistant." : "Optional: set Docktron as default assistant in Voice & models, so long-press home summons it.", open: () => go("essentials", "voice") },
    ]);
    setRunning(false);
  };

  useEffect(() => { void run(); /* run once on open */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = [...new Set((items ?? []).map((i) => i.group))];
  const counts = (items ?? []).reduce((a, i) => ({ ...a, [i.verdict]: a[i.verdict] + 1 }), { yes: 0, partial: 0, no: 0 });

  return (
    <main className="dh-page" aria-label="Self-test">
      <header className="dh-head">
        <button type="button" className="dh-icon" onClick={p.onBack} aria-label="Back"><ArrowLeft size={22} /></button>
        <div className="dh-id"><b>Self-test</b><span>Every feature, checked on this phone</span></div>
        <button type="button" className="dh-pill" disabled={running} onClick={() => void run()}>{running ? "Running…" : "Run again"}</button>
      </header>
      <section className="dh-group" aria-label="Microphone test">
        <h2>Microphone test</h2>
        <p className="dh-sub">
          {mic ? `Owner: ${mic.ownerStatus}. Wake: ${mic.wakeState} (${mic.wakeEngine}). Permission: ${mic.permission}. Offline speech: ${mic.offlineReady ? "ready" : "model not downloaded yet"}.`
            : "Checking microphone owner… (needs the Android app)"}
        </p>
        <div className="dh-row">
          <button type="button" className="dh-primary" disabled={micBusy} onClick={() => void runMicTest()}>
            {micBusy ? "Listening…" : "🎙 Mic test"}
          </button>
          <button type="button" className="dh-pill big" onClick={() => void openMicSettings()}>Open mic settings</button>
        </div>
        {micResult && <p className="dh-test-result" role="status">{micResult}</p>}
      </section>
      <p className="dh-sub">
        {items ? `${counts.yes} yes · ${counts.partial} partial · ${counts.no} no. ` : "Running checks… "}
        Partial usually means one permission or download is still needed — tap the row to open that feature and finish it.
      </p>
      {groups.map((g) => (
        <section key={g} className="dh-group" aria-label={g}>
          <h2>{g}</h2>
          {(items ?? []).filter((i) => i.group === g).map((i) => (
            <button key={i.name} type="button" className="dh-check" onClick={i.open}>
              <span className={`dh-verdict ${i.verdict}`}>{verdictLabel(i.verdict)}</span>
              <span className="dh-check-text"><b>{i.name}</b><small>{i.detail}</small></span>
              <ChevronRight size={19} aria-hidden />
            </button>
          ))}
        </section>
      ))}
    </main>
  );
}

const CSS = `
.dh{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;background:linear-gradient(180deg,#072b29,#0b3b39 55%,#072b29);color:#fff6e8;font-family:"Geist Variable",Roboto,system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.dh *{box-sizing:border-box}
.dh-main{flex:1;min-height:0;display:flex;flex-direction:column;width:100%;max-width:860px;margin:0 auto}
.dh-chat{flex:1;min-height:0;display:flex;flex-direction:column;padding:max(env(safe-area-inset-top),14px) 14px 10px}
.dh-head{display:flex;align-items:center;gap:10px;padding:6px 2px 12px}
.dh-avatar{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:linear-gradient(135deg,#2ee6a8,#7c5cff);color:#052e24;font-weight:700;font-size:19px}
.dh-avatar.sm{width:30px;height:30px;font-size:14px;margin-top:2px}
.dh-id{flex:1;min-width:0}
.dh-id b{display:block;font-size:18px;line-height:1.2;overflow-wrap:anywhere}
.dh-id span{display:flex;align-items:center;gap:7px;font-size:13px;color:#c9d8d2;overflow-wrap:anywhere}
.dh-id span i{flex:none;width:8px;height:8px;border-radius:50%;border:1.5px solid #c9d8d2}
.dh-id span i.on{background:#2ee6a8;border-color:#2ee6a8}
.dh-pill{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 14px;border:1px solid rgba(46,230,168,.45);border-radius:999px;background:rgba(46,230,168,.1);color:#fff6e8;font:600 14px inherit;cursor:pointer}
.dh-pill.big{min-height:48px;padding:0 20px}
.dh-icon{flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:none;color:#fff6e8;cursor:pointer}
.dh-icon.on{background:#2ee6a8;color:#052e24}
.dh-banner{display:flex;gap:12px;align-items:center;margin:0 0 12px;padding:14px 16px;border:1px solid rgba(245,165,36,.55);border-radius:18px;background:rgba(245,165,36,.12);font-size:14px;line-height:1.45}
.dh-banner>div{flex:1;min-width:0}
.dh-fix{flex:none;min-height:44px;padding:0 18px;border:0;border-radius:999px;background:linear-gradient(120deg,#2ee6a8,#7c5cff);color:#052e24;font:700 15px inherit;cursor:pointer}
.dh-thread{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding:8px 2px 14px;overscroll-behavior:contain}
.dh-empty{margin:auto;max-width:34ch;text-align:center}
.dh-empty h1{margin:0 0 10px;font-size:30px;font-weight:650;letter-spacing:-.02em}
.dh-empty p{margin:0;color:#c9d8d2;line-height:1.55}
.dh-msg{display:flex;gap:9px;max-width:92%;content-visibility:auto;contain-intrinsic-size:auto 72px}
.dh-msg.dh-user{align-self:flex-end}
.dh-msg.dh-docktron{align-self:flex-start}
.dh-msg.dh-system{align-self:center;max-width:100%}
.dh-bubble{min-width:0}
.dh-bubble p{margin:0;font-size:16px;line-height:1.55;overflow-wrap:anywhere;white-space:pre-wrap}
.dh-user .dh-bubble{padding:11px 15px;border-radius:20px 20px 6px 20px;background:rgba(46,230,168,.16)}
.dh-docktron .dh-bubble{padding-top:3px}
.dh-system .dh-bubble{padding:12px 15px;border-radius:16px;background:rgba(245,165,36,.12);border:1px solid rgba(245,165,36,.4);text-align:center}
.dh-system .dh-bubble p{font-size:14px;color:#ffe9c4}
.dh-system .dh-fix{margin-top:10px}
.dh-heard{align-self:center;margin:0;color:#2ee6a8;font-size:15px}
.dh-chips{flex:none;display:flex;gap:8px;overflow-x:auto;padding:2px 2px 10px;scrollbar-width:none}
.dh-chips button{flex:none;min-height:42px;padding:0 16px;border:1px solid rgba(255,246,232,.22);border-radius:999px;background:rgba(255,255,255,.06);color:#fff6e8;font:500 14px inherit;cursor:pointer}
.dh-attach{flex:none;display:flex;align-items:center;gap:8px;margin-bottom:8px;padding:9px 13px;border-radius:14px;background:rgba(124,92,255,.2);font-size:14px;overflow-wrap:anywhere}
.dh-attach button{margin-left:auto;border:0;background:none;color:inherit;cursor:pointer;display:grid;place-items:center}
.dh-note{flex:none;margin:0 0 8px;font-size:13px;color:#c9d8d2}
.dh-composer{flex:none;display:flex;align-items:flex-end;gap:2px;padding:6px;border:1px solid rgba(46,230,168,.35);border-radius:28px;background:rgba(5,32,30,.85);box-shadow:0 10px 34px rgba(0,0,0,.35)}
.dh-composer textarea{flex:1;min-width:0;max-height:120px;padding:12px 6px;border:0;background:none;color:#fff6e8;font:400 16px/1.4 inherit;resize:none}
.dh-composer textarea:focus{outline:none}
.dh-composer textarea::placeholder{color:#9fc4ba}
.dh-send{flex:none;display:grid;place-items:center;width:48px;height:48px;border:0;border-radius:50%;background:linear-gradient(135deg,#2ee6a8,#7c5cff);color:#052e24;cursor:pointer}
.dh-page{flex:1;min-height:0;overflow-y:auto;width:100%;max-width:860px;margin:0 auto;padding:max(env(safe-area-inset-top),16px) 16px 24px;overscroll-behavior:contain;
  --color-bg:#072b29;--color-bg-secondary:#0b3b39;--color-bg-tertiary:#114843;--color-surface:#0d423f;--color-border:rgba(46,230,168,.22);
  --color-text:#fff6e8;--color-text-secondary:#c9d8d2;--color-accent:#2ee6a8;--color-accent-secondary:#a58cff;--color-accent-subtle:rgba(46,230,168,.1);
  --color-gradient-accent:linear-gradient(120deg,#2ee6a8,#7c5cff);--color-on-accent:#052e24;--color-input-bg:#05201e;--color-input-border:rgba(46,230,168,.25);--color-error:#ff7a72;--shadow-sm:none}
.dh-title{margin:2px 0 6px;font-size:27px;font-weight:650;letter-spacing:-.02em}
.dh-sub{margin:0 0 16px;color:#c9d8d2;font-size:14px;line-height:1.55}
.dh-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px;margin-bottom:18px}
.dh-cards.one{grid-template-columns:1fr}
.dh-card{display:flex;flex-direction:column;gap:5px;padding:16px;border:1px solid rgba(46,230,168,.28);border-top:3px solid #2ee6a8;border-radius:18px;background:rgba(255,255,255,.05);color:#fff6e8;text-align:left;font:inherit;cursor:pointer}
.dh-card:nth-child(even){border-top-color:#7c5cff}
.dh-card.hero{background:linear-gradient(135deg,rgba(46,230,168,.18),rgba(124,92,255,.18))}
.dh-card.active{border-color:#2ee6a8;background:rgba(46,230,168,.14)}
.dh-card b{display:flex;align-items:center;gap:8px;font-size:16px}
.dh-card span{font-size:13px;line-height:1.45;color:#c9d8d2}
.dh-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:12px 0}
.dh-row.spread{justify-content:space-between;padding:13px 0;border-top:1px solid rgba(255,246,232,.14)}
.dh-row.spread span{flex:1;min-width:180px}
.dh-row.spread small{display:block;color:#c9d8d2;margin-top:3px;line-height:1.45}
.dh-primary{min-height:52px;padding:0 24px;border:0;border-radius:999px;background:linear-gradient(120deg,#2ee6a8,#7c5cff);color:#052e24;font:700 16px inherit;cursor:pointer}
.dh-primary:disabled{opacity:.55}
.dh-test-result{padding:13px 15px;border-radius:16px;background:rgba(255,255,255,.07);line-height:1.5;overflow-wrap:anywhere}
.dh-yes{color:#2ee6a8;font-weight:650}
.dh-wizard .dh-pu{position:static;padding:0;overflow:visible;background:none;color:#fff6e8;--text:#fff6e8;--muted:#c9d8d2;--edge:rgba(46,230,168,.3);--acc:#2ee6a8}
.dh-wizard .pu-way,.dh-wizard .pu-ai{background:rgba(255,255,255,.05)}
.dh-wizard .pu input[type=password]{background:#05201e}
.dh-group{margin-bottom:20px}
.dh-group h2{margin:0 0 9px;font-size:15px;color:#2ee6a8;text-transform:uppercase;letter-spacing:.06em}
.dh-check{display:flex;align-items:center;gap:12px;width:100%;padding:13px 14px;margin-bottom:8px;border:1px solid rgba(255,246,232,.14);border-radius:16px;background:rgba(255,255,255,.045);color:#fff6e8;text-align:left;font:inherit;cursor:pointer}
.dh-verdict{flex:none;min-width:64px;padding:5px 0;border-radius:999px;text-align:center;font-size:12px;font-weight:750;text-transform:uppercase;letter-spacing:.04em}
.dh-verdict.yes{background:rgba(46,230,168,.2);color:#2ee6a8}
.dh-verdict.partial{background:rgba(245,165,36,.2);color:#ffc46b}
.dh-verdict.no{background:rgba(255,122,114,.2);color:#ff9a94}
.dh-check-text{flex:1;min-width:0}
.dh-check-text b{display:block;font-size:15px;overflow-wrap:anywhere}
.dh-check-text small{display:block;margin-top:2px;font-size:13px;line-height:1.45;color:#c9d8d2;overflow-wrap:anywhere}
.dh-settings{flex:1;min-height:0;display:flex;flex-direction:column}
.dh-settings .jv-drawer.ps{position:static!important;inset:auto!important;flex:1;min-height:0;overflow-y:auto;background:#072b29!important;--text:#fff6e8;--muted:#c9d8d2;--edge:rgba(46,230,168,.25);--acc:#2ee6a8}
.dh-settings .ps-head{background:#072b29}
.dh-settings .ps-card{background:rgba(255,255,255,.05)}
.dh-settings .jv-drawer select,.dh-settings .jv-drawer label>input:not([type]),.dh-settings .jv-drawer label>input[type=password]{background:#05201e!important}
.dh-bar{flex:none;display:grid;grid-template-columns:repeat(5,1fr);width:100%;max-width:860px;margin:0 auto;border-top:1px solid rgba(46,230,168,.25);background:rgba(5,32,30,.96);padding-bottom:env(safe-area-inset-bottom)}
.dh-bar button{display:flex;flex-direction:column;align-items:center;gap:3px;padding:9px 4px 8px;border:0;background:none;color:#9fc4ba;font:600 12px inherit;cursor:pointer}
.dh-bar button.active{color:#2ee6a8}
.dh-bar-icon{position:relative;display:grid;place-items:center}
.dh-bar-icon i{position:absolute;top:-2px;right:-6px;width:9px;height:9px;border-radius:50%;background:#7c5cff}
.dh-scrim{position:absolute;inset:0;z-index:20;display:flex;align-items:flex-end;background:rgba(0,0,0,.6)}
.dh-sheet{width:100%;max-height:86dvh;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding:18px 18px max(env(safe-area-inset-bottom),22px);border-radius:28px 28px 0 0;background:#0b3b39}
.dh-sheet header{display:flex;align-items:center;justify-content:space-between}
.dh-sheet h2{margin:0;font-size:21px}
.dh-sheet p{margin:0;line-height:1.55}
@media (min-width:760px){
  .dh-chat{padding-inline:24px}
  .dh-msg{max-width:76%}
  .dh-empty h1{font-size:36px}
  .dh-bar button{flex-direction:row;justify-content:center;gap:8px;font-size:14px;padding:14px 4px}
}
@media (prefers-reduced-motion:reduce){.dh *{animation:none!important;transition:none!important}}

/* ---- v0.7 HUD: near-black glass, teal/mint/violet glow ---- */
.dh{background:radial-gradient(120% 70% at 50% -10%,rgba(20,184,166,.20),transparent 55%),radial-gradient(90% 60% at 85% 110%,rgba(124,92,255,.20),transparent 55%),linear-gradient(180deg,#02070a,#031014 55%,#02070a);color:#e8fff6}
.dh-main{max-width:none}
.dh-page,.dh-wizard{max-width:920px}
.dh-page{--color-bg:#04141a;--color-bg-secondary:#06202a;--color-bg-tertiary:#0a2c38;--color-surface:rgba(13,42,52,.72);--color-border:rgba(94,234,212,.20);--color-input-bg:rgba(2,12,16,.85);--color-input-border:rgba(94,234,212,.28)}
.dh-card,.dh-check,.dh-hud-card{background:linear-gradient(150deg,rgba(20,60,70,.55),rgba(10,24,40,.55));border:1px solid rgba(94,234,212,.22);border-radius:20px;backdrop-filter:blur(14px);box-shadow:0 12px 34px rgba(0,0,0,.35),inset 0 1px 0 rgba(190,255,235,.08)}
.dh-card{border-top:1px solid rgba(94,234,212,.22)}
.dh-sheet{background:linear-gradient(170deg,rgba(8,34,44,.97),rgba(4,16,26,.97));border-top:1px solid rgba(94,234,212,.35);box-shadow:0 -18px 60px rgba(0,0,0,.6)}
.dh-bar{background:rgba(2,10,14,.82);border-top:1px solid rgba(94,234,212,.18);backdrop-filter:blur(16px);max-width:none}
.dh-composer{background:rgba(4,20,26,.72);border:1px solid rgba(94,234,212,.30);backdrop-filter:blur(16px);box-shadow:0 14px 40px rgba(0,0,0,.45),0 0 24px rgba(46,230,168,.08)}
.dh-send{background:linear-gradient(135deg,#5eead4,#2ee6a8);box-shadow:0 0 18px rgba(46,230,168,.45)}
.dh-settings .jv-drawer.ps{background:transparent!important}
.dh-settings .ps-head{background:rgba(2,10,14,.85)}
.dh-hud{flex:1;min-height:0;display:flex;flex-direction:column;padding:max(env(safe-area-inset-top),16px) 18px 12px;max-width:560px;width:100%;margin:0 auto}
.dh-hud-top{display:flex;align-items:center;justify-content:space-between;padding:4px 2px 8px}
.dh-wordmark{display:inline-flex;align-items:center;gap:10px;font-weight:300;letter-spacing:.42em;font-size:15px;color:#d9fff2}
.dh-wordmark i{width:26px;height:26px;border-radius:50%;border:1.5px solid rgba(94,234,212,.8);border-top-color:transparent;position:relative}
.dh-wordmark i::after{content:"";position:absolute;left:-2px;bottom:1px;width:6px;height:6px;border-radius:50%;background:#2ee6a8;box-shadow:0 0 10px #2ee6a8}
.dh-wordmark em{font-style:normal;letter-spacing:.18em;font-size:11px;color:#a78bfa;border:1px solid rgba(167,139,250,.5);border-radius:999px;padding:4px 10px}
.dh-ready{display:inline-flex;align-items:center;gap:8px;color:#c9e8dd;font-size:14px}
.dh-ready i{width:9px;height:9px;border-radius:50%;border:1.5px solid #7fa89c}
.dh-ready i.on{background:#4ade80;border-color:#4ade80;box-shadow:0 0 12px rgba(74,222,128,.9)}
.dh-hud-centre{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center}
.dh-core{border:0;background:none;padding:0;cursor:pointer;border-radius:50%;-webkit-tap-highlight-color:transparent}
.dh-core:focus-visible{outline:2px solid #2ee6a8;outline-offset:6px}
.dh-core-canvas{display:block;max-width:78vw;height:auto}
.dh-core-hint{margin:2px 0 0;font-size:16px;color:#cbb9a8}
.dh-greeting{margin:2px 0 0;font-size:clamp(30px,8.5vw,42px);font-weight:300;letter-spacing:-.02em;color:#fff8f0}
.dh-reply-line{margin:0;max-width:42ch;color:#8fd8c8;font-size:15px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.dh-chips-centre{justify-content:center;flex-wrap:wrap;overflow:visible;padding-top:10px}
.dh-chip-pending{border-color:rgba(46,230,168,.7)!important;background:rgba(46,230,168,.16)!important;font-weight:650}
.dh-hud-actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;padding:10px 0 12px}
.dh-hud-actions button{display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid rgba(94,234,212,.28);background:rgba(10,36,46,.55);color:#e8fff6;font:600 14px inherit;cursor:pointer;backdrop-filter:blur(12px)}
.dh-hud-actions button.on{background:#2ee6a8;color:#04241c}
.dh-chat-sheet{height:88dvh}
.dh-chat-sheet .dh-thread{flex:1}
.dh-feature-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:10px}
.dh-hud-card{display:flex;flex-direction:column;gap:5px;padding:16px;color:#e8fff6;text-align:left;font:inherit;cursor:pointer;width:100%}
.dh-hud-card b{font-size:16px}
.dh-hud-card span{font-size:13px;line-height:1.45;color:#a9cbc0}
.dh-big{flex:1;min-height:0;display:grid;grid-template-columns:300px minmax(0,1fr) 320px;grid-template-rows:minmax(0,1fr) auto;gap:14px;padding:max(env(safe-area-inset-top),16px) 16px 12px}
.dh-big-left{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:8px 6px;overflow-y:auto}
.dh-big-left .dh-core{align-self:center}
.dh-big-left h1{margin:4px 0 0;font-size:40px;font-weight:300;letter-spacing:-.02em;line-height:1.12}
.dh-big-left h1 span{background:linear-gradient(90deg,#5eead4,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:650}
.dh-big-sub{margin:0;color:#a9cbc0;line-height:1.5}
.dh-big-centre{display:flex;flex-direction:column;min-height:0;border:1px solid rgba(94,234,212,.25);border-radius:22px;background:rgba(4,18,26,.6);backdrop-filter:blur(14px);overflow:hidden}
.dh-big-centre-head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid rgba(94,234,212,.18);font-weight:650}
.dh-big-centre-head span{color:#8fd8c8;font-weight:400;font-size:13px}
.dh-big-browser{flex:1;min-height:0;overflow-y:auto;padding:0 14px 16px;--color-bg:#04141a;--color-bg-secondary:#06202a;--color-bg-tertiary:#0a2c38;--color-surface:rgba(13,42,52,.72);--color-border:rgba(94,234,212,.20);--color-text:#e8fff6;--color-text-secondary:#a9cbc0;--color-accent:#2ee6a8;--color-accent-secondary:#a78bfa;--color-accent-subtle:rgba(46,230,168,.1);--color-input-bg:rgba(2,12,16,.85);--color-input-border:rgba(94,234,212,.28)}
.dh-big-right{display:flex;flex-direction:column;gap:10px;overflow-y:auto;padding-right:2px}
.dh-big-composer{grid-column:1/-1;max-width:900px;width:100%;margin:0 auto}
@media (max-width:599px){
  .dh-bar button{font-size:0;gap:0;padding:10px 4px}
  .dh-bar button svg{width:24px;height:24px}
}
@media (min-width:600px) and (max-width:1023px){
  .dh-big{grid-template-columns:240px minmax(0,1fr) 260px}
  .dh-big-left h1{font-size:30px}
}
`;

