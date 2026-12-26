// Docktron hub: one adaptive page, tab per phase. Phone: home cards and
// tabs wrap on top, single column. Tablet/desktop: same, panels two columns.
// Home cards make every headline feature one obvious tap away: each jumps
// to its tab and scrolls to its section anchor (?tab=…&section=…).
import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { getAssistantName, getMode } from "../lib/docktron-safety";
import { getLang, t } from "../lib/docktron-i18n";
import { Phase1Panel } from "../components/docktron/Phase1Panel";
import { Phase2Panel } from "../components/docktron/Phase2Panel";
import { Phase3Panel } from "../components/docktron/Phase3Panel";
import { Phase4Panel } from "../components/docktron/Phase4Panel";
import { Phase5Panel } from "../components/docktron/Phase5Panel";
import { EssentialsPanel } from "../components/docktron/EssentialsPanel";
import { ModelManager, modelSectionFor } from "../components/docktron/ModelManager";
import { hydrateKeys } from "../lib/docktron-native";

export const DOCKTRON_TABS = [
  { id: "browser", labelKey: "browser" },
  { id: "essentials", labelKey: "presence" },
  { id: "presence", labelKey: "presence" },
  { id: "connectors", labelKey: "connectors" },
  { id: "voice", labelKey: "voice" },
  { id: "life", labelKey: "life" },
] as const;
export type DocktronTab = (typeof DOCKTRON_TABS)[number]["id"];

const HOME_CARDS: {
  icon: string; title: string; blurb: string; tab: DocktronTab; section?: string;
}[] = [
  { icon: "🧠", title: "Models — GGUF · LiteRT-LM · Hugging Face", blurb: "Model Manager: download GGUF or LiteRT-LM models, or paste a Hugging Face link.", tab: "voice", section: "models" },
  { icon: "🌐", title: "Browser", blurb: "Docktron opens pages, reads them, clicks and fills forms for you.", tab: "browser" },
  { icon: "✦", title: "Essentials", blurb: "Setup, updates, backup, permissions and what's new.", tab: "essentials" },
  { icon: "🫧", title: "Bubble chat", blurb: "A floating mini-chat over any app — ask without leaving what you're doing.", tab: "presence", section: "bubble" },
  { icon: "🎙️", title: "Wake word", blurb: "Say the wake phrase to start talking. Opt-in; uses battery while listening.", tab: "voice", section: "wake" },
  { icon: "🔌", title: "Connectors", blurb: "GitHub, Drive, Gmail, Home Assistant and more — guided setup, test each one.", tab: "connectors", section: "connectors" },
  { icon: "⏰", title: "Reminders", blurb: "Routines with exact reminders that fire on time, not “about then”.", tab: "browser", section: "routines" },
  { icon: "🧩", title: "Widget", blurb: "Put Docktron on your home screen — how to add the widget.", tab: "essentials", section: "widget" },
];

export function DocktronPage() {
  useEffect(() => { void hydrateKeys().catch(() => undefined); }, []);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const lang = getLang();
  const tab = (DOCKTRON_TABS.some((x) => x.id === params.get("tab")) ? params.get("tab") : "presence") as DocktronTab;
  const section = params.get("section");
  const modelSection = modelSectionFor(section);

  // Jump to the section anchor once its panel has rendered.
  useEffect(() => {
    if (!section) return;
    const timers = [80, 300, 700].map((ms) => setTimeout(() => {
      document.getElementById(`docktron-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, ms));
    return () => timers.forEach(clearTimeout);
  }, [tab, section]);

  const go = (next: DocktronTab, nextSection?: string) =>
    setParams(nextSection ? { tab: next, section: nextSection } : { tab: next });

  if (modelSection) {
    return (
      <div style={{ overflowY: "auto", height: "100%", padding: 16, boxSizing: "border-box" }}>
        <button type="button" onClick={() => navigate("/docktron")} style={{ marginBottom: 12, padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14, border: "1px solid var(--color-border)", background: "transparent", color: "inherit" }}>‹ Back to Docktron</button>
        <ModelManager initialSection={modelSection} />
      </div>
    );
  }

  return (
    <div style={{ overflowY: "auto", height: "100%", padding: 16, boxSizing: "border-box" }}>
      <button type="button" onClick={() => navigate("/")} style={{ marginBottom: 12, padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14, border: "1px solid var(--color-border)", background: "transparent", color: "inherit" }}>‹ Back to chat</button>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "baseline", marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 22 }}>{getAssistantName()}</h2>
        <span style={{ fontSize: 13, opacity: 0.8 }}>
          {t("docktron", lang)} · v0.3.0 · mode: {getMode()} · phone-first, no cloud account
        </span>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
        {HOME_CARDS.map((card, i) => {
          const active = tab === card.tab && (card.section ? section === card.section : !section);
          return (
            <button key={card.title} type="button" onClick={() => go(card.tab, card.section)} style={{
              padding: "16px 14px", borderRadius: 14, cursor: "pointer", textAlign: "left",
              border: "1px solid var(--color-border)",
              borderTop: `3px solid ${i % 2 ? "var(--docktron-violet, #7c5cff)" : "var(--docktron-mint, #2ee6a8)"}`,
              background: active ? "var(--color-gradient-accent)" : "var(--color-bg-secondary)",
              color: active ? "var(--color-on-accent, #fff)" : "inherit",
            }}>
              <strong style={{ fontSize: 17, display: "block" }}>{card.icon} {card.title}</strong>
              <span style={{ fontSize: 13, opacity: 0.85 }}>{card.blurb}</span>
            </button>
          );
        })}
      </div>
      <nav style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }} aria-label="Docktron sections">
        {DOCKTRON_TABS.map((x) => (
          <button key={x.id} type="button" onClick={() => go(x.id)} style={{
            padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14,
            border: "1px solid var(--color-border)",
            background: tab === x.id ? "var(--color-gradient-accent)" : "transparent",
            color: tab === x.id ? "var(--color-on-accent, #fff)" : "inherit",
            fontWeight: tab === x.id ? 600 : 400,
          }}>{x.id === "essentials" ? "Essentials" : t(x.labelKey, lang)}</button>
        ))}
      </nav>
      {tab === "presence" ? <Phase1Panel /> : null}
      {tab === "browser" ? <Phase2Panel /> : null}
      {tab === "connectors" ? <Phase3Panel /> : null}
      {tab === "voice" ? <Phase4Panel /> : null}
      {tab === "life" ? <Phase5Panel /> : null}
      {tab === "essentials" ? <EssentialsPanel /> : null}
    </div>
  );
}
