// Docktron hub (Phase 1): one adaptive page, tab per phase. Phone: tabs wrap
// on top, single column. Tablet/desktop: same tabs, panels in two columns.
import { useNavigate, useSearchParams } from "react-router";
import { getAssistantName, getMode } from "../lib/docktron-safety";
import { getLang, t } from "../lib/docktron-i18n";
import { Phase1Panel } from "../components/docktron/Phase1Panel";
import { Phase2Panel } from "../components/docktron/Phase2Panel";
import { Phase3Panel } from "../components/docktron/Phase3Panel";
import { Phase4Panel } from "../components/docktron/Phase4Panel";
import { Phase5Panel } from "../components/docktron/Phase5Panel";
import { EssentialsPanel } from "../components/docktron/EssentialsPanel";

export const DOCKTRON_TABS = [
  { id: "browser", labelKey: "browser" },
  { id: "essentials", labelKey: "presence" },
  { id: "presence", labelKey: "presence" },
  { id: "connectors", labelKey: "connectors" },
  { id: "voice", labelKey: "voice" },
  { id: "life", labelKey: "life" },
] as const;
export type DocktronTab = (typeof DOCKTRON_TABS)[number]["id"];

export function DocktronPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const lang = getLang();
  const tab = (DOCKTRON_TABS.some((x) => x.id === params.get("tab")) ? params.get("tab") : "presence") as DocktronTab;
  return (
    <div style={{ overflowY: "auto", height: "100%", padding: 16, boxSizing: "border-box" }}>
      <button type="button" onClick={() => navigate("/")} style={{ marginBottom: 12, padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14, border: "1px solid var(--color-border)", background: "transparent", color: "inherit" }}>‹ Back to chat</button>
      <header style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "baseline", marginBottom: 14 }}>
        <h2 style={{ margin: 0, fontSize: 22 }}>{getAssistantName()}</h2>
        <span style={{ fontSize: 13, opacity: 0.8 }}>
          {t("docktron", lang)} · mode: {getMode()} · phone-only, no cloud account
        </span>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
        <button type="button" onClick={() => setParams({ tab: "browser" })} style={{ padding: "16px 14px", borderRadius: 14, cursor: "pointer", textAlign: "left", border: "1px solid var(--color-border)", background: tab === "browser" ? "var(--color-accent)" : "var(--color-bg-secondary)", color: tab === "browser" ? "#fff" : "inherit" }}>
          <strong style={{ fontSize: 17, display: "block" }}>🌐 Browser</strong>
          <span style={{ fontSize: 13, opacity: 0.85 }}>Docktron opens pages, reads them, clicks and fills forms for you.</span>
        </button>
        <button type="button" onClick={() => setParams({ tab: "essentials" })} style={{ padding: "16px 14px", borderRadius: 14, cursor: "pointer", textAlign: "left", border: "1px solid var(--color-border)", background: tab === "essentials" ? "var(--color-accent)" : "var(--color-bg-secondary)", color: tab === "essentials" ? "#fff" : "inherit" }}>
          <strong style={{ fontSize: 17, display: "block" }}>✦ Essentials</strong>
          <span style={{ fontSize: 13, opacity: 0.85 }}>Setup, updates, backup, permissions and what's new.</span>
        </button>
      </div>
      <nav style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }} aria-label="Docktron sections">
        {DOCKTRON_TABS.map((x) => (
          <button key={x.id} type="button" onClick={() => setParams({ tab: x.id })} style={{
            padding: "8px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14,
            border: "1px solid var(--color-border)",
            background: tab === x.id ? "var(--color-accent)" : "transparent",
            color: tab === x.id ? "#fff" : "inherit",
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
