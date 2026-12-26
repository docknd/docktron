import { useState } from "react";
import { Btn, GhostBtn, Note, Row, Section, download, inputStyle } from "./ui";
import {
  PROFILE_QUESTIONS, adaptTemplate, cosine, decryptBackup, deleteProfile,
  encryptBackup, enrolTemplate, guestMode, loadProfile, loadVoiceId, mask,
  pinSet, saveProfile, saveVoiceId, setGuestMode, setPin, verifyPin,
  type Profile,
} from "../../lib/docktron-profile";

/** Record ~2s and reduce it to a normalised voice-print vector on-device. */
async function captureVoicePrint(): Promise<number[]> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const bands = new Array<number>(24).fill(0);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const frames = 24;
    for (let f = 0; f < frames; f++) {
      await new Promise((r) => setTimeout(r, 80));
      analyser.getByteFrequencyData(data);
      for (let b = 0; b < 24; b++) {
        const start = Math.floor(Math.pow(2, b / 4) * 4);
        const end = Math.min(data.length, Math.floor(Math.pow(2, (b + 1) / 4) * 4));
        let sum = 0;
        for (let i = start; i < end; i++) sum += data[i];
        bands[b] += sum / Math.max(1, end - start) / frames;
      }
    }
    await ctx.close();
    const norm = Math.sqrt(bands.reduce((a, v) => a + v * v, 0)) || 1;
    return bands.map((v) => v / norm);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

const PHRASES = ["Hey Docktron, it's me", "Docktron, open my business", "Docktron, what's my day look like"];

export function AboutMePanel() {
  const [profile, setProfile] = useState<Profile>(() => loadProfile());
  const [step, setStep] = useState(-1);
  const [unlocked, setUnlocked] = useState(() => !pinSet());
  const [pin, setPinInput] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [voice, setVoice] = useState(() => loadVoiceId());
  const [samples, setSamples] = useState<number[][]>([]);
  const [guest, setGuest] = useState(() => guestMode());
  const [busy, setBusy] = useState(false);

  const save = (p: Profile) => { setProfile(saveProfile(p)); setNote("Profile saved on this phone. Docktron uses it in briefs, drafts and greetings."); };

  const record = async (forTest: boolean) => {
    setBusy(true);
    setNote(forTest ? "Listening — say a phrase…" : `Listening — say: “${PHRASES[samples.length] ?? PHRASES[0]}”`);
    try {
      const print = await captureVoicePrint();
      if (forTest && voice) {
        const score = cosine(voice.template, print);
        const adapted = adaptTemplate(voice.template, print, score, voice.threshold);
        if (adapted !== voice.template) {
          const next = { ...voice, template: adapted };
          saveVoiceId(next); setVoice(next);
        }
        setNote(`Voice match: ${Math.round(score * 100)}% (threshold ${Math.round(voice.threshold * 100)}%) — ${score >= voice.threshold ? "recognised as the owner" : "not recognised as the owner"}.`);
      } else {
        const next = [...samples, print];
        setSamples(next);
        if (next.length >= PHRASES.length) {
          const enrolled = { template: enrolTemplate(next), samples: next.length, threshold: voice?.threshold ?? 0.75, enrolledAt: new Date().toISOString() };
          saveVoiceId(enrolled); setVoice(enrolled); setSamples([]);
          setNote("Voice enrolled on this phone. The template never leaves the device. Convenience lock only — not bank-grade; PIN still protects Business/Profile.");
        } else setNote(`Sample ${next.length} of ${PHRASES.length} saved. Tap record for the next phrase.`);
      }
    } catch {
      setNote("Microphone unavailable or permission denied. Allow the microphone, then try again — or use the PIN lock instead.");
    } finally { setBusy(false); }
  };

  return (
    <Section title="👤 About Me, privacy & Voice ID"
      hint="Docktron interviews you once, keeps the profile on this phone, and uses it in briefs, drafts and greetings. Optional PIN lock hides it; encrypted backup is a file you control. No cloud backend.">
      {!unlocked ? (
        <>
          <Note>Profile is locked. Enter your PIN to view or edit it.</Note>
          <Row>
            <input style={{ ...inputStyle, flex: 1 }} type="password" inputMode="numeric" placeholder="PIN"
              value={pin} onChange={(e) => setPinInput(e.target.value)} />
            <Btn onClick={() => void verifyPin(pin).then((ok) => { setUnlocked(ok); setNote(ok ? "Unlocked." : "Wrong PIN."); })}>Unlock</Btn>
          </Row>
        </>
      ) : step >= 0 && step < PROFILE_QUESTIONS.length ? (
        <>
          <Note>{step + 1} of {PROFILE_QUESTIONS.length} — {PROFILE_QUESTIONS[step].ask}</Note>
          <Row>
            <input style={{ ...inputStyle, flex: 1 }} placeholder={PROFILE_QUESTIONS[step].hint}
              value={String(profile[PROFILE_QUESTIONS[step].key] ?? "")}
              onChange={(e) => setProfile({ ...profile, [PROFILE_QUESTIONS[step].key]: e.target.value })} />
          </Row>
          <Row>
            <GhostBtn onClick={() => setStep(Math.max(0, step - 1))}>Back</GhostBtn>
            {step < PROFILE_QUESTIONS.length - 1
              ? <Btn onClick={() => setStep(step + 1)}>Next</Btn>
              : <Btn onClick={() => { save(profile); setStep(-1); }}>Save profile</Btn>}
            <GhostBtn onClick={() => setStep(-1)}>Cancel</GhostBtn>
          </Row>
        </>
      ) : (
        <>
          {PROFILE_QUESTIONS.map((q) => (
            <Row key={q.key}>
              <span style={{ flex: 1, fontSize: 14 }}><strong>{q.ask}</strong><br />{mask(String(profile[q.key] ?? ""), unlocked) || "—"}</span>
            </Row>
          ))}
          <Row>
            <Btn onClick={() => setStep(0)}>{profile.name ? "Redo the About Me interview" : "Start the About Me interview"}</Btn>
            <GhostBtn onClick={() => { if (window.confirm("Delete your profile from this phone?")) { deleteProfile(); setProfile(loadProfile()); } }}>Delete profile</GhostBtn>
          </Row>
        </>
      )}

      <h4 style={{ margin: "14px 0 6px" }}>PIN lock for Business &amp; Profile</h4>
      <Row>
        <input style={{ ...inputStyle, flex: 1 }} type="password" inputMode="numeric"
          placeholder={pinSet() ? "New PIN (blank removes it)" : "Set a PIN"} value={pin} onChange={(e) => setPinInput(e.target.value)} />
        <Btn onClick={() => void setPin(pin).then(() => { setUnlocked(!pin); setNote(pin ? "PIN set. Profile and business details stay masked until unlocked." : "PIN removed."); })}>Save PIN</Btn>
        {pinSet() && unlocked && <GhostBtn onClick={() => setUnlocked(false)}>Lock now</GhostBtn>}
      </Row>

      <h4 style={{ margin: "14px 0 6px" }}>Encrypted backup (your file, your password)</h4>
      <Row>
        <input style={{ ...inputStyle, flex: 1 }} type="password" placeholder="Backup password"
          value={password} onChange={(e) => setPassword(e.target.value)} />
        <Btn onClick={() => {
          if (password.length < 6) { setNote("Use a backup password of at least 6 characters."); return; }
          void encryptBackup(JSON.stringify({ profile: loadProfile() }), password)
            .then((file) => { download("docktron-profile-backup.json", file, "application/json"); setNote("Encrypted backup saved. Keep the file and password somewhere safe — Docktron cannot recover them."); });
        }}>Export encrypted backup</Btn>
        <label style={{ fontSize: 14 }}>Restore <input type="file" accept=".json,application/json" onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          void f.text().then((text) => decryptBackup(text, password))
            .then((plain) => {
              const parsed = JSON.parse(plain) as { profile?: Profile };
              if (parsed.profile) { save(parsed.profile); setNote("Profile restored from your encrypted backup."); }
            })
            .catch(() => setNote("Could not restore — wrong password or not a Docktron encrypted backup."));
        }} /></label>
      </Row>

      <h4 style={{ margin: "14px 0 6px" }}>🎙 Voice ID owner lock</h4>
      <Note>
        {voice
          ? `Enrolled ${new Date(voice.enrolledAt).toLocaleDateString()} from ${voice.samples} phrases. Template stays on this phone, never uploaded. Convenience lock, not bank-grade — PIN/fingerprint remains the sensitive gate.`
          : "Not enrolled. Record three short phrases; Docktron builds an on-device voice template (never uploaded) to recognise you. A downloadable speaker-ID model can replace this simple voice-print later."}
      </Note>
      <Row>
        <Btn disabled={busy} onClick={() => void record(false)}>
          {busy ? "Listening…" : voice ? "Re-enrol my voice" : `Record phrase ${samples.length + 1} of ${PHRASES.length}`}
        </Btn>
        {voice && <GhostBtn disabled={busy} onClick={() => void record(true)}>Test my voice</GhostBtn>}
        {voice && <GhostBtn onClick={() => { saveVoiceId(null); setVoice(null); setNote("Voice template deleted."); }}>Delete voice template</GhostBtn>}
      </Row>
      {voice && (
        <Row>
          <label style={{ fontSize: 14, flex: 1 }}>
            Match threshold {Math.round(voice.threshold * 100)}%
            <input type="range" min={50} max={95} value={Math.round(voice.threshold * 100)}
              onChange={(e) => { const next = { ...voice, threshold: Number(e.target.value) / 100 }; saveVoiceId(next); setVoice(next); }} />
          </label>
        </Row>
      )}
      <Row>
        <label style={{ fontSize: 14 }}>
          <input type="checkbox" checked={guest} onChange={(e) => { setGuestMode(e.target.checked); setGuest(e.target.checked); }} />
          {" "}Guest mode — other voices get public info only (time, weather, general); personal/business actions refused
        </label>
      </Row>
      {note && <Note>{note}</Note>}
    </Section>
  );
}
