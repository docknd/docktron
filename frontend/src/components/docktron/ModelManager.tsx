import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  MODEL_CATALOGUE, ggufChat, ggufDownload, ggufStatus, litertDownload,
  litertSelect, litertStatus, ramFit,
} from "../../lib/docktron-providers-pals";
import { loadHfToken, resolveHfLink, saveHfToken, type HfFile } from "../../lib/docktron-hf";
import { Btn, GhostBtn, Grid, Note, Row, Section, inputStyle } from "./ui";

export type ModelSection = "models-gguf" | "models-litert" | "models-hf";

export function modelSectionFor(value: string | null | undefined): ModelSection | null {
  if (value === "models-gguf" || value === "models-litert" || value === "models-hf") return value;
  return value === "models" ? "models-gguf" : null;
}

interface GemmaStatus { state: string; done?: number; lowMemory?: boolean }

const SECTION_OPTIONS: { id: ModelSection; label: string }[] = [
  { id: "models-gguf", label: "1 · GGUF models" },
  { id: "models-litert", label: "2 · LiteRT-LM models" },
  { id: "models-hf", label: "3 · Hugging Face link" },
];

export function ModelManager({
  initialSection = "models-gguf",
  onBack,
  backLabel = "Back to Docktron",
}: {
  initialSection?: ModelSection | "models";
  onBack?: () => void;
  backLabel?: string;
}) {
  const [section, setSection] = useState<ModelSection>(() => modelSectionFor(initialSection) ?? "models-gguf");
  const [gemma, setGemma] = useState<GemmaStatus | null>(null);
  const [deviceRam, setDeviceRam] = useState(8);
  const [ggufModel, setGgufModel] = useState(MODEL_CATALOGUE.find((m) => m.engine === "GGUF")?.name ?? "");
  const [ggufState, setGgufState] = useState("not checked yet");
  const [ggufPrompt, setGgufPrompt] = useState("Say hello in one sentence.");
  const [ggufOut, setGgufOut] = useState("");
  const [litertState, setLitertState] = useState("not checked yet");
  const [hfLink, setHfLink] = useState("");
  const [hfToken, setHfToken] = useState("");
  const [hfFiles, setHfFiles] = useState<HfFile[]>([]);
  const [hfState, setHfState] = useState("");
  const [customUrl, setCustomUrl] = useState("");

  useEffect(() => { setSection(modelSectionFor(initialSection) ?? "models-gguf"); }, [initialSection]);
  useEffect(() => { void loadHfToken().then(setHfToken); }, []);

  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setHfState(e instanceof Error ? e.message : String(e)); }
  };
  const refreshGemma = () => {
    invoke<GemmaStatus>("plugin:docktronbrain|gemmastatus").then(setGemma).catch(() => setGemma(null));
  };
  const refreshGguf = () => {
    ggufStatus().then((v) => setGgufState(
      v.loaded ? `loaded: ${v.loaded}`
        : v.models.length ? `downloaded: ${v.models.join(", ")}`
          : "no GGUF model downloaded yet",
    )).catch((e: unknown) => setGgufState(e instanceof Error ? e.message : "Model status unavailable."));
  };
  const refreshLitert = () => {
    litertStatus().then((v) => setLitertState(
      v.selected ? `selected: ${v.selected}` : v.models.length ? `downloaded: ${v.models.join(", ")}` : "no LiteRT-LM model downloaded yet",
    )).catch((e: unknown) => setLitertState(e instanceof Error ? e.message : "Model status unavailable."));
  };
  useEffect(() => { refreshGemma(); refreshGguf(); refreshLitert(); }, []);

  const downloadCustom = async () => {
    let url: URL;
    try { url = new URL(customUrl.trim()); }
    catch { throw new Error("Enter a direct HTTPS link to a model file."); }
    if (url.protocol !== "https:") throw new Error("Custom model links must use HTTPS.");
    let name: string;
    try { name = decodeURIComponent(url.pathname.split("/").pop() ?? ""); }
    catch { throw new Error("The model file name in that link is invalid."); }
    if (section === "models-gguf" && /\.gguf$/i.test(name)) {
      await ggufDownload(url.toString(), name, { token: hfToken });
      refreshGguf();
    } else if (section === "models-litert" && /\.litertlm$/i.test(name)) {
      await litertDownload(url.toString(), name, { token: hfToken });
      await litertSelect(name);
      refreshLitert();
    } else {
      throw new Error(section === "models-gguf"
        ? "Link must end in .gguf."
        : "Link must end in .litertlm.");
    }
    setHfState(`downloaded and selected: ${name}`);
  };

  const downloadHfFile = async (file: HfFile) => {
    const poll = window.setInterval(() => {
      const getStatus = file.engine === "GGUF" ? ggufStatus() : litertStatus();
      void getStatus.then((v) => {
        if (!v.downloading) return;
        const amount = v.totalBytes
          ? `${Math.round((v.downloadedBytes! / v.totalBytes) * 100)}%`
          : `${Math.round(v.downloadedBytes! / 1e6)} MB`;
        setHfState(`downloading ${v.downloading}… ${amount}`);
      }).catch(() => undefined);
    }, 1000);
    try {
      setHfState(`downloading ${file.fileName}… (Wi-Fi recommended, resumable)`);
      if (file.engine === "GGUF") {
        await ggufDownload(file.downloadUrl, file.fileName, { sha256: file.sha256, token: hfToken });
        refreshGguf();
      } else {
        await litertDownload(file.downloadUrl, file.fileName, { sha256: file.sha256, token: hfToken });
        await litertSelect(file.fileName);
        refreshLitert();
      }
      setHfState(`downloaded and selected: ${file.fileName} — ask Docktron or use the chat test`);
    } finally {
      window.clearInterval(poll);
    }
  };

  return (
    <Grid>
      <Section id="models" title="🧠 Model Manager — GGUF · LiteRT-LM · Hugging Face" hint="Models download in-app, run on this phone, and are never bundled with Docktron.">
        {onBack ? <Row><GhostBtn onClick={onBack}>‹ {backLabel}</GhostBtn></Row> : null}
        <nav aria-label="Model sections" style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "12px 0" }}>
          {SECTION_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={section === option.id}
              onClick={() => { setSection(option.id); setHfState(""); }}
              style={{
                padding: "9px 12px", borderRadius: 10, cursor: "pointer",
                border: "1px solid var(--color-border)",
                background: section === option.id ? "var(--color-gradient-accent)" : "transparent",
                color: section === option.id ? "var(--color-on-accent, #fff)" : "inherit",
                fontWeight: section === option.id ? 600 : 400,
              }}
            >{option.label}</button>
          ))}
        </nav>
        <label style={{ fontSize: 13 }}>Phone RAM (GB){" "}
          <input style={{ ...inputStyle, width: 76 }} type="number" min={1} value={deviceRam}
            onChange={(e) => setDeviceRam(Number(e.target.value) || 8)} />
        </label>

        {section === "models-gguf" ? (
          <section id="docktron-models-gguf" aria-labelledby="models-gguf-title" style={{ scrollMarginTop: 12 }}>
            <h4 id="models-gguf-title" style={{ margin: "16px 0 6px" }}>1 · GGUF models</h4>
            <p style={{ fontSize: 14 }}>GGUF status: {ggufState}</p>
            {MODEL_CATALOGUE.filter((m) => m.engine === "GGUF").map((m) => (
              <p key={m.name} style={{ fontSize: 13, margin: "8px 0" }}>
                <strong>{m.name}</strong> · ~{m.sizeGb} GB · RAM {ramFit(m, deviceRam)}
                <br /><span style={{ opacity: 0.75 }}>{m.note}</span>
              </p>
            ))}
            <Row>
              <select value={ggufModel} onChange={(e) => setGgufModel(e.target.value)} aria-label="GGUF model">
                {MODEL_CATALOGUE.filter((m) => m.engine === "GGUF").map((m) => (
                  <option key={m.name} value={m.name}>{m.name} (~{m.sizeGb} GB)</option>
                ))}
              </select>
              <Btn onClick={() => void run(async () => {
                const entry = MODEL_CATALOGUE.find((m) => m.name === ggufModel);
                if (!entry) throw new Error("Pick a GGUF model first.");
                setGgufState(`downloading ${entry.name}… (Wi-Fi recommended)`);
                await ggufDownload(entry);
                refreshGguf();
              })}>Download GGUF</Btn>
              <GhostBtn onClick={refreshGguf}>Refresh status</GhostBtn>
            </Row>
            <h5 style={{ margin: "16px 0 6px" }}>Custom GGUF link (direct HTTPS)</h5>
            <Row>
              <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)} placeholder="https://…/model.gguf"
                aria-label="Custom GGUF link" />
              <Btn onClick={() => void run(downloadCustom)}>Download &amp; use</Btn>
            </Row>
            <Row>
              <input style={{ ...inputStyle, flex: 1, minWidth: 200 }} value={ggufPrompt}
                onChange={(e) => setGgufPrompt(e.target.value)} placeholder="Test the GGUF model…" />
              <Btn onClick={() => void run(async () => {
                setGgufOut("thinking on-device…");
                setGgufOut(await ggufChat(ggufPrompt) || "(empty reply)");
              })}>Chat test</Btn>
            </Row>
            {ggufOut ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, maxHeight: 220, overflowY: "auto" }}>{ggufOut}</pre> : null}
          </section>
        ) : null}

        {section === "models-litert" ? (
          <section id="docktron-models-litert" aria-labelledby="models-litert-title" style={{ scrollMarginTop: 12 }}>
            <h4 id="models-litert-title" style={{ margin: "16px 0 6px" }}>2 · LiteRT-LM models</h4>
            <p style={{ fontSize: 14 }}>
              LiteRT-LM: {litertState}. Gemma: {gemma
                ? `${gemma.state}${gemma.done ? ` · ${Math.round(gemma.done * 100)}%` : ""}${gemma.lowMemory ? " · low-memory phone" : ""}`
                : "status unavailable here (Android app only)"}
            </p>
            {MODEL_CATALOGUE.filter((m) => m.engine === "LiteRT-LM").map((m) => (
              <p key={m.name} style={{ fontSize: 13, margin: "8px 0" }}>
                <strong>{m.name}</strong> · ~{m.sizeGb} GB · RAM {ramFit(m, deviceRam)}
                <br /><span style={{ opacity: 0.75 }}>{m.note}</span>
              </p>
            ))}
            <Row>
              <Btn onClick={() => void run(async () => { await invoke("plugin:docktronbrain|gemmaget"); refreshGemma(); refreshLitert(); })}>Download Gemma</Btn>
              <GhostBtn onClick={() => { refreshGemma(); refreshLitert(); }}>Refresh</GhostBtn>
              <GhostBtn onClick={() => void run(async () => { await invoke("plugin:docktronbrain|gemmadelete"); refreshGemma(); refreshLitert(); })}>Delete Gemma</GhostBtn>
            </Row>
            <h5 style={{ margin: "16px 0 6px" }}>Any .litertlm link (direct HTTPS)</h5>
            <Row>
              <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)} placeholder="https://…/model.litertlm"
                aria-label="Custom LiteRT-LM link" />
              <Btn onClick={() => void run(downloadCustom)}>Download &amp; use</Btn>
            </Row>
            <Note>LiteRT-LM files you download appear in the installed-model list and become the selected on-device model.</Note>
          </section>
        ) : null}

        {section === "models-hf" ? (
          <section id="docktron-models-hf" aria-labelledby="models-hf-title" style={{ scrollMarginTop: 12 }}>
            <h4 id="models-hf-title" style={{ margin: "16px 0 6px" }}>3 · Hugging Face — paste a link</h4>
            <Note>Check a model page, repo, resolve, blob or tree link to list GGUF and LiteRT-LM files. Gated-model tokens are kept in the Android Keystore.</Note>
            <Row>
              <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} value={hfLink}
                onChange={(e) => setHfLink(e.target.value)}
                placeholder="https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF" aria-label="Hugging Face link" />
              <Btn onClick={() => void run(async () => {
                setHfState("checking Hugging Face…");
                const r = await resolveHfLink(hfLink, deviceRam, hfToken);
                setHfFiles(r.files);
                setHfState(`${r.repo}${r.gated ? " (gated)" : ""} — ${r.files.length} model file(s), smallest first`);
              })}>Check</Btn>
            </Row>
            <Row>
              <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} type="password" value={hfToken}
                onChange={(e) => setHfToken(e.target.value)} placeholder="HF token (only for gated models, optional)"
                aria-label="Hugging Face token" />
              <GhostBtn onClick={() => void run(async () => {
                await saveHfToken(hfToken);
                setHfState("HF token saved in Keystore vault");
              })}>Save token</GhostBtn>
            </Row>
            {hfState ? <p role="status" aria-live="polite" style={{ fontSize: 14 }}>{hfState}</p> : null}
            {hfFiles.map((file) => (
              <Row key={`${file.path}:${file.engine}`}>
                <span style={{ fontSize: 13, flex: 1, minWidth: 220 }}>
                  <strong>{file.fileName}</strong> · {file.engine}<br />
                  {file.ramWarning}{file.sha256 ? " · SHA-256 verified after download" : ""}
                </span>
                <Btn onClick={() => void run(() => downloadHfFile(file))}>Download &amp; use</Btn>
              </Row>
            ))}
          </section>
        ) : null}
        {hfState && section !== "models-hf" ? <Note>{hfState}</Note> : null}
        <Note>GGUF and LiteRT-LM run on this phone with no cloud service. Download over Wi-Fi; choose a model that fits your available RAM.</Note>
      </Section>
    </Grid>
  );
}
