// Phase 4 — Voice UI, providers, Pals, model manager.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  addTranscriptLine, getVoiceSettings, listNativeVoices, listTranscripts, listenOnce, resetVoiceToDefault,
  setVoiceSettings, speak, stopSpeaking, transcriptToSrt, type NativeVoice, type Transcript, type VoiceSettings,
} from "../../lib/docktron-voice";
import {
  MODEL_CATALOGUE, PROVIDER_PRESETS, activePal, addPal, addProvider, listPals,
  listProviders, providerBadge, providerChat, providerModels, ramFit,
  removeProvider, setActivePal, type Pal, type ProviderConfig,
} from "../../lib/docktron-providers-pals";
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
  useEffect(() => { void listNativeVoices().then(setNativeVoices); }, []);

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
      <Section title="Voice" hint="Push-to-talk via the phone's recogniser/voice. Wake word is opt-in; true always-on listening needs a keyword model + mic service (not in this build) and can't start from boot on Android 14+.">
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
        <Row>
          <label style={{ fontSize: 13 }}><input type="checkbox" checked={voice.wakeEnabled} onChange={(e) => patchVoice({ wakeEnabled: e.target.checked })} /> Wake phrase (opt-in)</label>
          <input style={{ ...inputStyle, maxWidth: 200 }} value={voice.wakePhrase} onChange={(e) => patchVoice({ wakePhrase: e.target.value })} />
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

      <Section title="Model manager" hint="On-device first. Download on Wi-Fi; verify before use; unload one engine before loading another.">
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
            {m.availableNow ? "" : " · catalogue only"}<br /><span style={{ opacity: 0.75 }}>{m.note}</span>
          </p>
        ))}
        <Note>Honest partial: GGUF dual-engine needs a native plugin that is not in this tree yet; the catalogue and RAM badges are ready for it. No fake downloads.</Note>
      </Section>

      <Section title="Providers (OpenAI-compatible)" hint="Your keys, your endpoints. Cloud calls are gated and badged; LAN providers work in Offline mode.">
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
