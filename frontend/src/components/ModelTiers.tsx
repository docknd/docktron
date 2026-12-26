// Small-model tiers (v0.6.0): the tier for this phone first, every model
// with its RAM-fit badge, download size and RAM needed BEFORE the download
// tap, live progress, checksum-verified downloads, delete and hot-swap.
// Gemma is demoted to an optional flagship with a clear warning.
import { useEffect, useRef, useState } from "react";
import { gemmaDelete, gemmaGet, type GemmaState } from "../lib/brain";
import {
  MODEL_CATALOGUE, ggufDelete, ggufDownload, ggufLoad, ggufProgress,
  type ModelEntry,
} from "../lib/docktron-providers-pals";
import {
  deviceInfo, formatBytes, manualRamGb, modelSizeLine, ramBadge,
  recommendedModel, recordLastError, setManualRamGb,
} from "../lib/docktron-models";

export function useDeviceRam(): { ramGb: number; appBytes: number; setManual: (gb: number) => void } {
  const [ramGb, setRamGb] = useState(0);
  const [appBytes, setAppBytes] = useState(0);
  useEffect(() => {
    let live = true;
    void deviceInfo().then((d) => {
      if (!live) return;
      setRamGb(d.ramGb);
      setAppBytes(d.appBytes);
    });
    return () => { live = false; };
  }, []);
  return {
    ramGb, appBytes,
    setManual: (gb: number) => { setManualRamGb(gb); setRamGb(gb); },
  };
}

export function ModelTiers(p: {
  ggufModels: string[];
  loaded?: string | null;
  refreshGguf: () => void;
  gemma: GemmaState | null;
  /** Compact wizard styling vs full model-manager styling. */
  compact?: boolean;
}) {
  const { ramGb, setManual } = useDeviceRam();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState<{ name: string; pct: number; text: string } | null>(null);
  const [gemmaWarned, setGemmaWarned] = useState(false);
  const timer = useRef<number | null>(null);
  const recommended = recommendedModel(ramGb);
  const ordered = [...MODEL_CATALOGUE].sort((a, b) =>
    (a === recommended ? -1 : b === recommended ? 1 : 0));

  useEffect(() => () => { if (timer.current) window.clearInterval(timer.current); }, []);

  const download = async (m: ModelEntry) => {
    setBusy(m.name);
    setNote(`Downloading ${m.name} — ${modelSizeLine(m)}. Keep Docktron open on Wi-Fi.`);
    setProgress({ name: m.name, pct: 0, text: "starting…" });
    timer.current = window.setInterval(() => {
      void ggufProgress().then((pr) => {
        if (pr.total > 0) {
          const pct = Math.min(100, Math.round((pr.downloaded / pr.total) * 100));
          setProgress({ name: m.name, pct, text: `${formatBytes(pr.downloaded)} of ${formatBytes(pr.total)} (${pct}%)` });
        }
      }).catch(() => undefined);
    }, 500);
    try {
      await ggufDownload(m);
      setNote(`${m.name} downloaded and checksum-verified. It can answer in Chat now, offline.`);
      p.refreshGguf();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Download failed. Try again on Wi-Fi.";
      recordLastError(`Model download ${m.name}: ${msg}`);
      setNote(msg);
    } finally {
      if (timer.current) window.clearInterval(timer.current);
      setProgress(null);
      setBusy("");
    }
  };

  const badgeColour = (b: string) =>
    b === "Fits your phone" ? "#2ee6a8" : b === "Might be slow" ? "#ffc46b" : b === "Too big" ? "#ff8a7a" : "#c9d8d2";

  return (
    <div>
      <p role="status">
        {ramGb > 0
          ? <>This phone has about <b>{ramGb.toFixed(1)} GB RAM</b>. For this phone, start with <b>{recommended.name}</b> ({recommended.tierLabel}).</>
          : <>Could not read this phone's RAM here — pick it below, or start with the <b>Recommended</b> tier.</>}
      </p>
      <label style={{ fontSize: 14 }}>
        Phone RAM{" "}
        <select
          aria-label="Phone RAM"
          value={manualRamGb() || ""}
          onChange={(e) => setManual(Number(e.target.value) || 0)}
        >
          <option value="">Read from phone{ramGb > 0 ? ` (about ${ramGb.toFixed(1)} GB)` : ""}</option>
          {[2, 3, 4, 6, 8, 12, 16].map((gb) => (
            <option key={gb} value={gb}>{gb} GB (set by hand)</option>
          ))}
        </select>
      </label>

      {ordered.map((m) => {
        const badge = ramBadge(m, ramGb);
        const have = m.engine === "GGUF"
          ? p.ggufModels.some((f) => f === m.fileName)
          : p.gemma?.state === "ready";
        const isLoaded = !!m.fileName && p.loaded === m.fileName;
        return (
          <section key={m.name} aria-label={m.name} style={{
            border: `1px solid ${m === recommended ? "rgba(46,230,168,.65)" : "rgba(255,246,232,.18)"}`,
            borderRadius: 18, padding: "14px 16px", margin: "12px 0",
          }}>
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
              <b style={{ flex: 1, minWidth: 180 }}>{m.name}</b>
              <span style={{ fontSize: 13, fontWeight: 700, color: badgeColour(badge) }}>{badge}</span>
            </div>
            <p style={{ margin: "6px 0", fontSize: 14 }}>
              {m.tierLabel}{m === recommended ? " · ★ for this phone" : ""} · {modelSizeLine(m)}
            </p>
            <p style={{ margin: "6px 0", fontSize: 14, opacity: 0.85 }}>{m.note}</p>
            {m.tier === "flagship" && !have && (
              <p role="alert" style={{ color: "#ffc46b", fontSize: 14 }}>
                ⚠ Optional flagship: this is a {formatBytes(m.sizeBytes)} download and needs an
                8 GB+ phone to run well. On smaller phones it may be very slow or close by itself —
                the small tiers above are the recommended default.
              </p>
            )}
            {progress?.name === m.name && (
              <>
                <progress max={100} value={progress.pct} aria-label={`${m.name} download`} style={{ width: "100%" }} />
                <p role="status" style={{ fontSize: 14 }}>{progress.text}</p>
              </>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              {have ? (
                <>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "#2ee6a8" }}>
                    ✓ Downloaded{isLoaded ? " · in use now" : ""}
                  </span>
                  {m.engine === "GGUF" && !isLoaded && (
                    <button type="button" className="dh-pill big" disabled={!!busy} onClick={() => {
                      setBusy(m.name);
                      void ggufLoad(m.fileName!)
                        .then(() => { setNote(`${m.name} is now the on-device model.`); p.refreshGguf(); })
                        .catch((e) => {
                          const msg = e instanceof Error ? e.message : "That model could not load.";
                          recordLastError(`Model load ${m.name}: ${msg}`);
                          setNote(`${msg} The smallest downloaded model will be tried automatically in Chat.`);
                        })
                        .finally(() => setBusy(""));
                    }}>Use this model</button>
                  )}
                  <button type="button" className="dh-pill big" disabled={!!busy} onClick={() => {
                    if (!window.confirm(`Delete ${m.name}? This frees ${formatBytes(m.sizeBytes)}.`)) return;
                    const del = m.engine === "GGUF" ? ggufDelete(m.fileName!) : gemmaDelete();
                    void del.then(() => { setNote(`${m.name} deleted.`); p.refreshGguf(); })
                      .catch((e) => setNote(e instanceof Error ? e.message : "Delete failed."));
                  }}>Delete</button>
                </>
              ) : m.engine === "GGUF" ? (
                <button type="button" className="dh-pill big" disabled={!!busy} onClick={() => void download(m)}>
                  {busy === m.name ? "Downloading…" : `Download (${formatBytes(m.sizeBytes)})`}
                </button>
              ) : (
                <>
                  {!gemmaWarned ? (
                    <button type="button" className="dh-pill big" onClick={() => setGemmaWarned(true)}>
                      I understand — show the Gemma download
                    </button>
                  ) : (
                    <button type="button" className="dh-pill big" disabled={p.gemma?.state === "loading"} onClick={() => {
                      setNote("Gemma is downloading on Wi-Fi. You can leave Docktron; it goes on.");
                      void gemmaGet().catch((e) => setNote(e instanceof Error ? e.message : "Gemma download failed."));
                    }}>
                      {p.gemma?.state === "loading" || p.gemma?.state === "waiting"
                        ? `Downloading Gemma… ${Math.round((p.gemma.done ?? 0) * 100)}%`
                        : `Download Gemma (${formatBytes(m.sizeBytes)}, Wi-Fi only)`}
                    </button>
                  )}
                </>
              )}
            </div>
          </section>
        );
      })}
      {note && <p role="status">{note}</p>}
      <p style={{ fontSize: 14, opacity: 0.85 }}>
        Downloads are checked against their published SHA-256 checksum before they can run.
        If a model fails or runs out of memory, Docktron automatically tries the smallest
        downloaded model, then instant commands — never a dead end.
      </p>
    </div>
  );
}
