// Shared Docktron panel UI. Plain, adaptive: one column on a phone, two
// columns from md up. Docktron palette via CSS variables: deep teal,
// mint-to-violet gradient accent on cards and primary buttons.
import type { CSSProperties, ReactNode } from "react";

export const cardStyle: CSSProperties = {
  // Gradient accent border over the card surface (padding-box/border-box).
  background:
    "linear-gradient(var(--color-bg-secondary), var(--color-bg-secondary)) padding-box, var(--color-gradient-accent) border-box",
  border: "1px solid transparent",
  borderRadius: 14, padding: 16, minWidth: 0, boxShadow: "var(--shadow-sm)",
};
export const inputStyle: CSSProperties = {
  width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 8,
  border: "1px solid var(--color-input-border, var(--color-border))",
  background: "var(--color-input-bg, var(--color-bg))",
  color: "var(--color-text, inherit)", fontSize: 14,
};
export function Section({ title, hint, id, children }: { title: string; hint?: string; id?: string; children: ReactNode }) {
  return (
    <section id={id ? `docktron-${id}` : undefined} style={{ ...cardStyle, scrollMarginTop: 16 }}>
      <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>{title}</h3>
      {hint ? <p style={{ margin: "0 0 12px", fontSize: 13, opacity: 0.75 }}>{hint}</p> : null}
      {children}
    </section>
  );
}
export function Btn({ onClick, children, danger, disabled, big }: {
  onClick: () => void; children: ReactNode; danger?: boolean; disabled?: boolean; big?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{
      padding: big ? "14px 22px" : "9px 16px", borderRadius: 10,
      cursor: disabled ? "default" : "pointer", border: "none",
      fontSize: big ? 16 : 14, fontWeight: 600,
      background: danger ? "var(--color-error)" : "var(--color-gradient-accent)",
      color: "var(--color-on-accent, #fff)", opacity: disabled ? 0.5 : 1,
    }}>{children}</button>
  );
}
export function GhostBtn({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} style={{
      padding: "9px 16px", borderRadius: 10, cursor: "pointer", fontSize: 14, fontWeight: 500,
      border: "1px solid var(--color-accent-secondary, var(--color-border))",
      background: "var(--color-accent-subtle)", color: "inherit",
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
