// Phase 4 — Voice UI, providers, Pals, model manager.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  addTranscriptLine, getVoiceSettings, listNativeVoices, listTranscripts, listenOnce, resetVoiceToDefault,
  assistantRequest, assistantStatus, setVoiceSettings, speak, stopSpeaking, transcriptToSrt,
  wakeModelDownload, wakeStart, wakeStatus,
  wakeStop, type NativeVoice, type Transcript, type VoiceSettings, type WakeStatus,
} from "../../lib/docktron-voice";
import {
  MODEL_CATALOGUE, PROVIDER_PRESETS, activePal, addPal, addProvider, ggufChat,
  ggufDownload, ggufStatus, listPals, listProviders, providerBadge,
  providerChat, providerModels, ramFit, removeProvider, setActivePal,
  litertDownload, litertStatus, litertSelect,
  type Pal, type ProviderConfig,
} from "../../lib/docktron-providers-pals";
import { hydrateKeys } from "../../lib/docktron-native";
import { resolveHfLink, saveHfToken, loadHfToken, type HfFile } from "../../lib/docktron-hf";
import { Btn, GhostBtn, Grid, Note, Row, Section, download, inputStyle } from "./ui";

interface GemmaStatus { state: string; done?: number; lowMemory?: boolean }

export function Phase4Panel() {
  const [voice, setVoice] = useState<VoiceSettings>(getVoiceSettings());
  const [heard, setHeard] = useState("");
  const [sayText, setSayText] = useState("");
  const [transcripts, setTranscripts] = useState<Transcript[]>(listTranscripts());
  const [providers, setProviders] = useState<ProviderConfig[]>(listProviders());
  const [preset, setPreset] = useState(0);
  const [apiKey, setApiKey] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [chatText, setChatText] = useState("");
  const [chatOut, setChatOut] = useState("");
  const [pals, setPals] = useState<Pal[]>(listPals());
  const [palName, setPalName] = useState("");
  const [palPersona, setPalPersona] = useState("");
  const [currentPal, setCurrentPal] = useState<string | null>(activePal()?.id ?? null);
  const [gemma, setGemma] = useState<GemmaStatus | null>(null);
  const [deviceRam, setDeviceRam] = useState(8);
  const [status, setStatus] = useState("");
  const [nativeVoices, setNativeVoices] = useState<NativeVoice[]>([]);
  const [wakeState, setWakeState] = useState("off");
  const [wakeInfo, setWakeInfo] = useState<WakeStatus | null>(null);
  const [assistantRole, setAssistantRole] = useState<{ held: boolean; available: boolean } | null>(null);
  useEffect(() => { void assistantStatus().then(setAssistantRole); }, []);
  const [ggufModel, setGgufModel] = useState(
    MODEL_CATALOGUE.find((m) => m.engine === "GGUF")?.name ?? "",
  );
  const [ggufState, setGgufState] = useState("not checked yet");
  const [ggufPrompt, setGgufPrompt] = useState("Say hello in one sentence.");
  const [ggufOut, setGgufOut] = useState("");
  const [hfLink, setHfLink] = useState("");
  const [hfToken, setHfToken] = useState("");
  const [hfFiles, setHfFiles] = useState<HfFile[]>([]);
  const [hfState, setHfState] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  useEffect(() => { void loadHfToken().then(setHfToken); }, []);
  useEffect(() => { void listNativeVoices().then(setNativeVoices); }, []);

  const asText = (v: unknown, fallback: string): string => {
    if (typeof v === "string" && v.trim()) return v;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const text = o.text ?? o.reply ?? o.message ?? o.state ?? o.status;
      if (typeof text === "string" && text.trim()) return text;
      if (typeof o.listening === "boolean") return o.listening ? "listening" : "off";
      if (typeof o.loaded === "boolean") return o.loaded ? "loaded" : "not loaded";
    }
    return fallback;
  };
  const refreshWake = () => {
    wakeStatus()
      .then((v) => {
        setWakeInfo(v);
        setWakeState(v.state === "unavailable" ? "not available here (needs the Android app)" : v.state);
      })
      .catch(() => setWakeState("not available here (needs the Android app)"));
  };
  // Live test screen: poll level/detections while this panel is open.
  useEffect(() => {
    const t = setInterval(refreshWake, 700);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const refreshGguf = () => {
    ggufStatus()
      .then((v) => setGgufState(
        v.loaded ? `loaded: ${v.loaded}`
          : v.models.length ? `downloaded: ${v.models.join(", ")}`
            : "no GGUF model downloaded yet",
      ))
      .catch((e: unknown) => setGgufState(e instanceof Error ? e.message : "not available here (needs the Android app)"));
  };
  useEffect(refreshWake, []);
  useEffect(refreshGguf, []);

  const refreshGemma = () => {
    invoke<GemmaStatus>("plugin:docktronbrain|gemmastatus").then(setGemma).catch(() => setGemma(null));
  };
  useEffect(refreshGemma, []);
  const run = async (fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
  };
  const patchVoice = (patch: Partial<VoiceSettings>) => setVoice(setVoiceSettings(patch));

  return (
    <Grid>
      <Section title="Voice" hint="Push-to-talk via the phone's recogniser/voice, standard UK English by default. Hands-free wake word has its own switch below.">
        <Row>
          <Btn onClick={() => void run(async () => {
            const text = await listenOnce();
            setHeard(text || "(nothing heard)");
            if (text) setTranscripts(addTranscriptLine(text));
          })}>Tap to talk</Btn>
          <GhostBtn onClick={() => void stopSpeaking()}>Stop speaking</GhostBtn>
        </Row>
        {heard ? <Note>Heard: {heard}</Note> : null}
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Text to read aloud" value={sayText} onChange={(e) => setSayText(e.target.value)} />
          <GhostBtn onClick={() => void run(async () => speak(sayText))}>Speak</GhostBtn>
        </Row>
        <Row>
          <label style={{ fontSize: 13 }}>Language{" "}
            <select value={voice.lang} onChange={(e) => patchVoice({ lang: e.target.value })}>
              <option value="en-GB">English (UK) — default</option><option value="en-US">English (US)</option>
              <option value="en-IN">English (India)</option><option value="ar-SA">Arabic</option>
              <option value="ur-PK">Urdu</option><option value="bn-BD">Bengali</option><option value="es-ES">Spanish</option>
            </select>
          </label>
          <label style={{ fontSize: 13 }}>Rate{" "}
            <input type="range" min={0.6} max={1.6} step={0.1} value={voice.rate} onChange={(e) => patchVoice({ rate: Number(e.target.value) })} />
          </label>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={voice.male} onChange={(e) => patchVoice({ male: e.target.checked })} /> Male voice</label>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={voice.handsFree} onChange={(e) => patchVoice({ handsFree: e.target.checked })} /> Hands-free loop</label>
        </Row>
        <Row>
          <label style={{ fontSize: 13 }}>Voice{" "}
            <select value={voice.voiceName} onChange={(e) => patchVoice({ voiceName: e.target.value })}>
              <option value="">Auto (standard UK, then US)</option>
              {nativeVoices.map((v) => <option key={v.name} value={v.name}>{v.name} · {/en[-_]GB/i.test(v.lang) ? "English (UK)" : /en[-_]US/i.test(v.lang) ? "English (US)" : v.lang}</option>)}
            </select>
          </label>
          <GhostBtn onClick={() => void run(async () => speak("Hello, I am Docktron. This is my voice."))}>Preview voice</GhostBtn>
          <GhostBtn onClick={() => setVoice(resetVoiceToDefault())}>Reset to UK default</GhostBtn>
        </Row>
        <Note>Voice ID, if added, is a convenience gate only — never authentication for payments or unlock.</Note>
        {transcripts.map((t) => (
          <Row key={t.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 170 }}>{t.title} · {t.text.split("\n").length} lines</span>
            <GhostBtn onClick={() => download(`${t.title}.txt`, t.text)}>Text</GhostBtn>
            <GhostBtn onClick={() => download(`${t.title}.srt`, transcriptToSrt(t))}>SRT</GhostBtn>
          </Row>
        ))}
      </Section>

      <Section id="wake" title="🎙️ Wake word" hint="Say the wake phrase and Docktron opens — hands-free, no tapping. Off unless you switch it on.">
        <Note>
          <strong>Step 1 — download the wake-word model</strong> (about 16 MB, one time). It runs
          entirely on your phone: no internet, no beeps, nothing leaves the device.
        </Note>
        <Row>
          {wakeInfo?.modelReady ? (
            <span style={{ fontSize: 14 }}>✅ Wake-word model downloaded</span>
          ) : (
            <Btn onClick={() => void run(async () => {
              const v = await wakeModelDownload();
              setWakeInfo(v);
            })}>
              {wakeInfo?.modelState === "downloading"
                ? `Downloading… ${Math.round(((wakeInfo.modelDone ?? 0) / Math.max(1, wakeInfo.modelTotal ?? 1)) * 100)}%`
                : "Download wake model"}
            </Btn>
          )}
          {wakeInfo?.modelState === "error" ? (
            <span style={{ fontSize: 13 }}>⚠ {wakeInfo.modelError || "Download failed — tap to retry"}</span>
          ) : null}
        </Row>
        <Note><strong>Step 2 — switch it on</strong> and allow the microphone when Android asks.</Note>
        <Row>
          <label style={{ fontSize: 15, fontWeight: 600 }}>
            <input type="checkbox" checked={voice.wakeEnabled} onChange={(e) => {
              const on = e.target.checked;
              patchVoice({ wakeEnabled: on });
              void (async () => {
                try {
                  const v = on ? await wakeStart(voice.wakePhrase) : await wakeStop();
                  setWakeInfo(v);
                  setWakeState(v.state);
                } catch (err) {
                  patchVoice({ wakeEnabled: false });
                  setWakeState(err instanceof Error ? err.message : "not available here (needs the Android app + microphone permission)");
                }
              })();
            }} /> Wake word on
          </label>
          <input style={{ ...inputStyle, maxWidth: 220 }} value={voice.wakePhrase} aria-label="Wake phrase"
            onChange={(e) => patchVoice({ wakePhrase: e.target.value })} />
          <GhostBtn onClick={refreshWake}>Check</GhostBtn>
        </Row>
        <Row>
          <label style={{ fontSize: 13 }}>Engine{" "}
            <select value={voice.wakeEngine} onChange={(e) => patchVoice({ wakeEngine: e.target.value as VoiceSettings["wakeEngine"] })}>
              <option value="kws">On-device keyword spotting (recommended)</option>
              <option value="recogniser">Phone recogniser (fallback — may beep, may use network)</option>
            </select>
          </label>
          <label style={{ fontSize: 13 }}>Sensitivity{" "}
            <input type="range" min={0} max={1} step={0.05} value={voice.wakeSensitivity}
              onChange={(e) => patchVoice({ wakeSensitivity: Number(e.target.value) })} />
          </label>
          <label style={{ fontSize: 13 }}>Auto-off{" "}
            <select value={voice.wakeAutoOffMinutes} onChange={(e) => patchVoice({ wakeAutoOffMinutes: Number(e.target.value) })}>
              <option value={0}>Never</option><option value={30}>30 minutes</option>
              <option value={60}>1 hour</option><option value={240}>4 hours</option>
            </select>
          </label>
        </Row>
        <p style={{ fontSize: 14, marginTop: 10 }}>
          <span aria-hidden style={{
            display: "inline-block", width: 10, height: 10, borderRadius: 999, marginRight: 8,
            background: /listen/i.test(wakeState) ? "var(--docktron-mint, #2ee6a8)" : "var(--color-text-tertiary)",
          }} />
          {voice.wakeEnabled ? `Listening for “${voice.wakePhrase}” — ${wakeState}` : `Wake word is off — ${wakeState}`}
        </p>
        <Note>
          <strong>Step 3 — test it:</strong> with the wake word on, say “{voice.wakePhrase}” out loud.
          Microphone level: {Math.round(Math.min(1, (wakeInfo?.level ?? 0) * 4) * 100)}% ·
          Heard so far: {wakeInfo?.detections ?? 0}
          {wakeInfo?.lastDetectionAt ? ` · last heard ${new Date(wakeInfo.lastDetectionAt).toLocaleTimeString()}` : ""}
          . If it misses you, raise Sensitivity and toggle off/on. If it triggers by itself, lower it.
        </Note>
        <Row>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={voice.wakeGreeting}
            onChange={(e) => patchVoice({ wakeGreeting: e.target.checked })} /> Answer back (“Yes…?”)</label>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={voice.wakeAutoListen}
            onChange={(e) => patchVoice({ wakeAutoListen: e.target.checked })} /> Start listening straight away</label>
          <label style={{ fontSize: 13 }}>Your name{" "}
            <input style={{ ...inputStyle, maxWidth: 140 }} value={voice.userName} placeholder="e.g. Ahmad"
              onChange={(e) => patchVoice({ userName: e.target.value })} />
          </label>
        </Row>
        <Note>
          <strong>Make Docktron your default assistant</strong> — then long-press home, corner
          swipe or the power button summons Docktron like Gemini, and it starts listening.
          Status: {assistantRole === null ? "checking…" : assistantRole.held
            ? "✅ Docktron is your default assistant"
            : assistantRole.available ? "not set yet" : "not available on this phone"}.
        </Note>
        <Row>
          <Btn onClick={() => void run(async () => {
            setAssistantRole(await assistantRequest());
            window.setTimeout(() => void assistantStatus().then(setAssistantRole), 1500);
          })}>Set as default assistant</Btn>
          <GhostBtn onClick={() => void assistantStatus().then(setAssistantRole)}>Check again</GhostBtn>
        </Row>
        <Note>
          Honest limit: “Hey Google” with the screen off uses special always-on hardware access
          that Android reserves for privileged system assistants — no sideloaded app can use it.
          Docktron’s on-device keyword spotter above is the closest legal route: it listens while
          switched on (notification always showing), answers back, and starts listening.
        </Note>
        <Note>⚠ Battery: listening keeps the microphone on, so it uses more battery — the on-device engine uses far less than the recogniser fallback. Android can still stop background listening, it cannot start itself from boot on Android 14+, and with the screen off some phones pause the microphone — if it goes quiet, toggle it off and on here. A notification always shows while it listens; tap it to stop.</Note>
      </Section>

      <Section id="models" title="🧠 Model Manager — GGUF · LiteRT-LM · Hugging Face link" hint="On-device first. Download on Wi-Fi; verify before use; unload one engine before loading another.">
        <h4 id="docktron-models-litert" style={{ margin: "16px 0 6px", scrollMarginTop: 12 }}>2 · LiteRT-LM models</h4>
        <p style={{ fontSize: 14 }}>
          Gemma (LiteRT-LM): {gemma ? `${gemma.state}${gemma.done ? ` · ${Math.round(gemma.done * 100)}%` : ""}${gemma.lowMemory ? " · low-memory phone" : ""}` : "status unavailable here (Android app only)"}
        </p>
        <Row>
          <Btn onClick={() => void run(async () => { await invoke("plugin:docktronbrain|gemmaget"); refreshGemma(); })}>Download Gemma</Btn>
          <GhostBtn onClick={refreshGemma}>Refresh</GhostBtn>
          <GhostBtn onClick={() => void run(async () => { await invoke("plugin:docktronbrain|gemmadelete"); refreshGemma(); })}>Delete model</GhostBtn>
          <label style={{ fontSize: 13 }}>Phone RAM (GB){" "}
            <input style={{ ...inputStyle, width: 70 }} type="number" value={deviceRam} onChange={(e) => setDeviceRam(Number(e.target.value) || 8)} />
          </label>
        </Row>
        {MODEL_CATALOGUE.map((m) => (
          <p key={m.name} style={{ fontSize: 13, margin: "8px 0" }}>
            <strong>{m.name}</strong> · {m.engine} · ~{m.sizeGb} GB · RAM {ramFit(m, deviceRam)}
            {m.availableNow ? "" : m.engine === "GGUF" ? " · download in the GGUF box below" : " · catalogue only"}
            <br /><span style={{ opacity: 0.75 }}>{m.note}</span>
          </p>
        ))}
        <h4 id="docktron-models-gguf" style={{ margin: "16px 0 6px", scrollMarginTop: 12 }}>1 · GGUF models</h4>
        <p style={{ fontSize: 14 }}>GGUF status: {ggufState}</p>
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
            setGgufState("downloaded — ready to chat below");
            refreshGguf();
          })}>Download / load GGUF</Btn>
          <GhostBtn onClick={refreshGguf}>Refresh status</GhostBtn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 200 }} value={ggufPrompt}
            onChange={(e) => setGgufPrompt(e.target.value)} placeholder="Test the GGUF model…" />
          <Btn onClick={() => void run(async () => {
            setGgufOut("thinking on-device…");
            const v: unknown = await ggufChat(ggufPrompt);
            setGgufOut(asText(v, "(empty reply)"));
          })}>Chat test</Btn>
        </Row>
        {ggufOut ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, maxHeight: 220, overflowY: "auto" }}>{ggufOut}</pre> : null}

        <h4 id="docktron-models-hf" style={{ margin: "16px 0 6px", scrollMarginTop: 12 }}>3 · Hugging Face — paste a link, any GGUF or LiteRT-LM model</h4>
        <Note>Paste a model page or file link (or owner/repo). Docktron lists the .gguf / .litertlm files with size, RAM warning and SHA-256, then downloads and loads your pick. Gated models: accept the licence on Hugging Face and paste a token — it is kept in the Android Keystore vault.</Note>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} value={hfLink} onChange={(e) => setHfLink(e.target.value)}
            placeholder="https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF" aria-label="Hugging Face link" />
          <Btn onClick={() => void run(async () => {
            setHfState("checking Hugging Face…");
            const r = await resolveHfLink(hfLink, deviceRam, hfToken);
            setHfFiles(r.files);
            setHfState(`${r.repo}${r.gated ? " (gated)" : ""} — ${r.files.length} model file(s), smallest first`);
          })}>Check link</Btn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} type="password" value={hfToken} onChange={(e) => setHfToken(e.target.value)}
            placeholder="HF token (only for gated models, optional)" aria-label="Hugging Face token" />
          <GhostBtn onClick={() => void run(async () => { await saveHfToken(hfToken); setHfState("HF token saved in Keystore vault"); })}>Save token</GhostBtn>
        </Row>
        {hfState ? <p style={{ fontSize: 14 }}>{hfState}</p> : null}
        {hfFiles.map((f) => (
          <Row key={f.path}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 220 }}><strong>{f.fileName}</strong> · {f.engine}<br />{f.ramWarning}{f.sha256 ? " · SHA-256 verified after download" : ""}</span>
            <Btn onClick={() => void run(async () => {
              const poll = setInterval(() => {
                const st = f.engine === "GGUF" ? ggufStatus() : litertStatus();
                void st.then((v) => { if (v.downloading) setHfState(`downloading ${v.downloading}… ${v.totalBytes ? Math.round((v.downloadedBytes! / v.totalBytes) * 100) + "%" : Math.round(v.downloadedBytes! / 1e6) + " MB"}`); }).catch(() => undefined);
              }, 1000);
              try {
                setHfState(`downloading ${f.fileName}… (Wi-Fi recommended, resumable)`);
                if (f.engine === "GGUF") { await ggufDownload(f.downloadUrl, f.fileName, { sha256: f.sha256, token: hfToken }); refreshGguf(); }
                else { await litertDownload(f.downloadUrl, f.fileName, { sha256: f.sha256, token: hfToken }); await litertSelect(f.fileName); refreshGemma(); }
                setHfState(`downloaded and selected: ${f.fileName} — chat test below / ask Docktron`);
              } finally { clearInterval(poll); }
            })}>Download &amp; use</Btn>
          </Row>
        ))}
        <h4 style={{ margin: "16px 0 6px" }}>Custom link (.gguf or .litertlm direct https)</h4>
        <Row>
          <input style={{ ...inputStyle, flex: 1, minWidth: 220 }} value={customUrl} onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="https://…/model.gguf" aria-label="Custom model link" />
          <Btn onClick={() => void run(async () => {
            const name = decodeURIComponent(customUrl.split("/").pop() ?? "");
            if (/\.gguf$/i.test(name)) { await ggufDownload(customUrl, name, { token: hfToken }); refreshGguf(); }
            else if (/\.litertlm$/i.test(name)) { await litertDownload(customUrl, name, { token: hfToken }); await litertSelect(name); refreshGemma(); }
            else throw new Error("Link must end in .gguf or .litertlm");
            setHfState(`downloaded and selected: ${name}`);
          })}>Download &amp; use</Btn>
        </Row>
        <Note>GGUF runs fully on this phone — no key, no cloud. Bigger models answer better but need more RAM (see the fit badges above); if a model won't load, try a smaller one.</Note>
      </Section>

      <Section title="Providers (OpenAI-compatible)" hint="Your keys, your endpoints. Cloud calls are gated and badged; LAN providers work in Offline mode.">
        <Note>🔐 Keys are kept in the Android Keystore vault on this phone — encrypted at rest, never sent anywhere except to the provider you chose.</Note>
        <Row>
          <GhostBtn onClick={() => void run(async () => {
            await hydrateKeys();
            setProviders(listProviders());
            setStatus("Keys reloaded from the Android Keystore vault.");
          })}>Reload keys from Keystore</GhostBtn>
        </Row>
        <Row>
          <select value={preset} onChange={(e) => setPreset(Number(e.target.value))}>
            {PROVIDER_PRESETS.map((p, i) => <option key={p.name} value={i}>{p.name}</option>)}
          </select>
          <input style={{ ...inputStyle, flex: 1, minWidth: 150 }} type="password" placeholder="API key (blank for LAN)" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          <Btn onClick={() => { addProvider({ ...PROVIDER_PRESETS[preset], apiKey }); setApiKey(""); setProviders(listProviders()); }}>Add provider</Btn>
        </Row>
        <label style={{ fontSize: 13 }}><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Confirm cloud calls (Ask-first)</label>
        {providers.map((p) => (
          <Row key={p.id}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 190 }}>{p.name} [{providerBadge(p)}] · {p.model}</span>
            <GhostBtn onClick={() => void run(async () => setChatOut((await providerModels(p, confirmed)).join("\n") || "No models listed."))}>Models</GhostBtn>
            <GhostBtn onClick={() => void run(async () => setChatOut(await providerChat(p, chatText || "Say hello in one sentence.", confirmed)))}>Ask</GhostBtn>
            <GhostBtn onClick={() => { removeProvider(p.id); setProviders(listProviders()); }}>Remove</GhostBtn>
          </Row>
        ))}
        <Row><input style={{ ...inputStyle, flex: 1 }} placeholder="Message for Ask…" value={chatText} onChange={(e) => setChatText(e.target.value)} /></Row>
        {chatOut ? <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, maxHeight: 220, overflowY: "auto" }}>{chatOut}</pre> : null}
      </Section>

      <Section title="Pals" hint="JSON personas layered over your SOUL.md. One active at a time.">
        {pals.map((pal) => (
          <Row key={pal.id}>
            <label style={{ fontSize: 14, flex: 1, minWidth: 190 }}>
              <input type="radio" name="docktron-pal" checked={currentPal === pal.id}
                onChange={() => { setActivePal(pal.id); setCurrentPal(pal.id); }} />{" "}
              <strong>{pal.name}</strong> — {pal.persona.slice(0, 90)}
            </label>
          </Row>
        ))}
        <Row>
          <GhostBtn onClick={() => { setActivePal(null); setCurrentPal(null); }}>No Pal (just Docktron)</GhostBtn>
        </Row>
        <Row>
          <input style={{ ...inputStyle, maxWidth: 180 }} placeholder="New Pal name" value={palName} onChange={(e) => setPalName(e.target.value)} />
          <input style={{ ...inputStyle, flex: 1, minWidth: 180 }} placeholder="Persona, e.g. strict gym coach" value={palPersona} onChange={(e) => setPalPersona(e.target.value)} />
          <Btn onClick={() => { addPal(palName, palPersona); setPals(listPals()); setPalName(""); setPalPersona(""); }}>Add Pal</Btn>
        </Row>
      </Section>
      {status ? <Note>{status}</Note> : null}
    </Grid>
  );
}
