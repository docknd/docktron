// Shared Docktron panel UI (Phase 1). Plain, adaptive: one column on a
// phone, two columns from md up. Uses the app's CSS variables only.
import type { CSSProperties, ReactNode } from "react";

export const cardStyle: CSSProperties = {
  background: "var(--color-bg-secondary)", border: "1px solid var(--color-border)",
  borderRadius: 12, padding: 16, minWidth: 0,
};
export const inputStyle: CSSProperties = {
  width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 8,
  border: "1px solid var(--color-border)", background: "var(--color-bg)",
  color: "var(--color-text, inherit)", fontSize: 14,
};
export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section style={cardStyle}>
      <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>{title}</h3>
      {hint ? <p style={{ margin: "0 0 12px", fontSize: 13, opacity: 0.75 }}>{hint}</p> : null}
      {children}
    </section>
  );
}
export function Btn({ onClick, children, danger, disabled }: {
  onClick: () => void; children: ReactNode; danger?: boolean; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{
      padding: "8px 14px", borderRadius: 8, cursor: disabled ? "default" : "pointer",
      border: "1px solid var(--color-border)", fontSize: 14,
      background: danger ? "var(--color-error)" : "var(--color-accent)",
      color: "#fff", opacity: disabled ? 0.5 : 1,
    }}>{children}</button>
  );
}
export function GhostBtn({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} style={{
      padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 14,
      border: "1px solid var(--color-border)", background: "transparent", color: "inherit",
    }}>{children}</button>
  );
}
export function Row({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>{children}</div>;
}
export function Note({ children }: { children: ReactNode }) {
  return <p style={{ fontSize: 13, opacity: 0.8, margin: "10px 0 0" }}>{children}</p>;
}
export function Grid({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", alignItems: "start" }}>
      {children}
    </div>
  );
}
export function download(name: string, text: string, type = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
