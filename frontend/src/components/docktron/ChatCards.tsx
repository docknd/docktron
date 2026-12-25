// Renders Docktron chat cards (options / confirm / sources / list).
import type { DocktronCard } from "../../lib/docktron-cards";
import { audit, decision, getMode, type ActionKind } from "../../lib/docktron-safety";
import { Btn, GhostBtn, Row, cardStyle } from "./ui";

export function ChatCardView({ card, onPick }: { card: DocktronCard; onPick?: (text: string) => void }) {
  if (card.kind === "options") {
    return (
      <div style={cardStyle}>
        {card.title ? <strong>{card.title}</strong> : null}
        <Row>{card.options.map((o) => <GhostBtn key={o} onClick={() => onPick?.(o)}>{o}</GhostBtn>)}</Row>
      </div>
    );
  }
  if (card.kind === "confirm") {
    const action = (["send", "buy", "post", "delete"].includes(card.action) ? card.action : "send") as ActionKind;
    const verdict = decision(getMode(), action);
    return (
      <div style={cardStyle}>
        <strong>{card.title || "Approve this?"}</strong>
        <p style={{ fontSize: 14 }}>{card.detail}</p>
        <p style={{ fontSize: 12, opacity: 0.75 }}>
          Safety centre: {verdict} in {getMode()} mode. Nothing happens until you approve the exact payload above.
        </p>
        <Row>
          <Btn onClick={() => { audit(action, card.detail, true); onPick?.(`Approved: ${card.action}`); }}>Approve</Btn>
          <GhostBtn onClick={() => { audit(action, card.detail, false); onPick?.(`Denied: ${card.action}`); }}>Deny</GhostBtn>
        </Row>
      </div>
    );
  }
  if (card.kind === "sources") {
    return (
      <div style={cardStyle}>
        {card.title ? <strong>{card.title}</strong> : null}
        <ul style={{ margin: "8px 0 0", paddingInlineStart: 18, fontSize: 14 }}>
          {card.sources.map((s) => (
            <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div style={cardStyle}>
      {card.title ? <strong>{card.title}</strong> : null}
      <ul style={{ margin: "8px 0 0", paddingInlineStart: 18, fontSize: 14 }}>
        {card.items.map((i) => <li key={i}>{i}</li>)}
      </ul>
    </div>
  );
}
