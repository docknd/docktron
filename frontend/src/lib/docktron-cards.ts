// Docktron chat cards (Phase 1): options / confirm / sources / list cards.
// A model (or a routine) can emit a fenced ```docktron-card JSON block; the
// chat UI renders it as tappable options or an approval card instead of raw
// JSON. Parsing is strict: unknown shapes are left as plain text.
export type DocktronCard =
  | { kind: "options"; title: string; options: string[] }
  | { kind: "confirm"; title: string; detail: string; action: string }
  | { kind: "sources"; title: string; sources: { label: string; url: string }[] }
  | { kind: "list"; title: string; items: string[] };

export function parseCard(json: string): DocktronCard | null {
  try {
    const v = JSON.parse(json) as Record<string, unknown>;
    const title = typeof v.title === "string" ? v.title : "";
    if (v.kind === "options" && Array.isArray(v.options) && v.options.every((o) => typeof o === "string") && v.options.length > 0) {
      return { kind: "options", title, options: v.options.slice(0, 6) };
    }
    if (v.kind === "confirm" && typeof v.detail === "string" && typeof v.action === "string") {
      return { kind: "confirm", title, detail: v.detail, action: v.action };
    }
    if (v.kind === "sources" && Array.isArray(v.sources)) {
      const sources = v.sources.filter(
        (s): s is { label: string; url: string } =>
          !!s && typeof s === "object" && typeof (s as { label?: unknown }).label === "string" &&
          typeof (s as { url?: unknown }).url === "string" && /^https?:\/\//.test((s as { url: string }).url),
      );
      if (sources.length) return { kind: "sources", title, sources };
    }
    if (v.kind === "list" && Array.isArray(v.items) && v.items.every((o) => typeof o === "string")) {
      return { kind: "list", title, items: v.items.slice(0, 20) };
    }
    return null;
  } catch { return null; }
}

/** Split assistant text into plain segments and cards, in order. */
export function splitCards(text: string): ({ text: string } | { card: DocktronCard })[] {
  const parts: ({ text: string } | { card: DocktronCard })[] = [];
  const re = /```docktron-card\s*\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const card = parseCard(m[1]);
    if (!card) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ card });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length ? parts : [{ text }];
}
