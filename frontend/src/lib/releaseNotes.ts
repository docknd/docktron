/**
 * What changed in each version of Docktron, newest first. It ships inside the app, so
 * "What's new" works without internet. A test fails when the app's version has no notes here.
 * Highlights only: the important, user-facing changes in each release.
 */
export type Notes = { version: string; items: [title: string, text: string][] };

export const NOTES: Notes[] = [
  {
    version: '0.3.5',
    items: [
      ['Models open inline', 'GGUF, LiteRT-LM and Hugging Face now open their model section directly in Settings, with a clear way back to AI and keys.'],
      ['One microphone owner', 'Push-to-talk waits for wake-word audio and its recogniser to release the microphone, shows live speech, and resumes wake listening only after speech ends.'],
    ],
  },
  {
    version: '0.3.4',
    items: [
      ['Model rows now open', 'Tapping GGUF, LiteRT-LM or Hugging Face in AI and keys closes Settings and jumps straight to that model section.'],
    ],
  },
  {
    version: '0.3.3',
    items: [
      ['Speech error 10 fixed', 'One microphone owner: the wake word pauses while you talk, the recogniser restarts cleanly with backoff instead of hammering your phone speech service, and errors now explain themselves in plain English.'],
    ],
  },
  {
    version: '0.3.2',
    items: [
      ['Any model: GGUF, LiteRT-LM, Hugging Face', 'Paste a Hugging Face link in Model manager and Docktron lists its GGUF and LiteRT-LM files with size, RAM warning and SHA-256, then downloads (resumable) and uses your pick. Any .litertlm works, not just Gemma; gated models take your HF token from the Keystore vault.'],
    ],
  },
  {
    version: '0.3.1',
    items: [
      ['Wake word that actually listens', 'The wake phrase now uses a dedicated on-device keyword spotter: download the small model once in Voice, Wake word, switch it on, and say the phrase. No internet, no beeps, with a live test screen, sensitivity control and auto-off timer.'],
      ['Hey Docktron, and default assistant', 'Say the wake phrase and Docktron answers back in a UK voice, then starts listening and replies aloud and in chat. You can also set Docktron as your default assistant, so long-press home or the power button summons it like Gemini.'],
      ['Desktop and web builds confirmed', 'Windows, Linux and web builds are published with every release alongside Android; macOS joins them when its build runner is available.'],
    ],
  },
  {
    version: '0.3.0',
    items: [
      ['Bubble mini-chat and home-screen widget', 'Tap the floating bubble for a mini-chat over any app, and put Docktron on your home screen with the new widget. Essentials shows how to add it.'],
      ['Wake word, opt-in', 'Say the wake phrase to start talking hands-free. Off by default, with a clear listening indicator and a battery warning while it is on.'],
      ['Exact reminders', 'Routines can now set exact alarms, so reminders fire on time rather than approximately. One Android permission, granted by you.'],
      ['GGUF models on-device', 'Download and chat with GGUF models alongside Gemma, with RAM-fit guidance. Fully on your phone: no key, no cloud.'],
      ['PDF and Word documents', 'Import PDF, Word, text and Markdown files straight into memory; answers cite the passages they came from.'],
      ['Connectors, guided', 'A three-step setup wizard and a Test connection button for every connector. Keys are kept in the Android Keystore vault.'],
      ['Free jobs and news, no key', 'Job search and news presets now work with no account and no API key. Reed stays available with your own key.'],
      ['Docktron colours, more platforms', 'A deep-teal, mint and violet Docktron palette throughout, plus experimental desktop (Windows, macOS, Linux) and web builds alongside Android.'],
    ],
  },
  {
    version: '0.2.2',
    items: [
      ['Standard UK voice by default', 'Docktron now speaks and listens in standard UK English by default, with US English as the fallback. Other voices are there only if you choose them.'],
      ['Voice picker with preview', 'Settings, Voice and language: pick from the English voices on your phone, UK and US first, preview them, or reset to the UK default in one tap.'],
    ],
  },
  {
    version: '0.2.1',
    items: [
      ['Browser and Essentials, front and centre', 'A new bottom bar on your phone puts Chat, Browser, Essentials and Settings one tap away.'],
      ['Clearer version history', 'What\u2019s new now shows the highlights of each Docktron release, in order.'],
    ],
  },
  {
    version: '0.2.0',
    items: [
      ['Docktron agent browser', 'Docktron has its own browser: it opens pages, reads them, and can click and fill forms for you, with approval cards and a STOP button. Banking, payment and password sites are refused, and password, card and code fields are never filled.'],
      ['Browsing tasks with sources', 'Give Docktron a task and it browses step by step, showing its steps and where each answer came from.'],
      ['Updates from inside the app', 'Docktron tells you when a new version is available and installs it when you say so, keeping your settings and memory.'],
      ['Essentials', 'Guided setup, backup and restore, permission status, and error reporting in one place.'],
      ['Fully Docktron', 'A complete rebrand: Docktron throughout, with every feature unlocked.'],
    ],
  },
  {
    version: '0.1.0',
    items: [
      ['Meet Docktron', 'Your phone-only assistant: chat and voice, Pilot screen control with your approval, memory, routines, notifications, connectors, and on-device and bring-your-own-key models.'],
      ['Online on your conditions', 'Offline, Ask first or Online modes, an audit log of every action, and banking and password apps always refused.'],
    ],
  },
];

const SEEN = 'docktron.notes.seen';

/** The notes to show once after an update. A first install has nothing to compare, so it gets none. */
export function unseenNotes(version: string): Notes | null {
  const mine = version.split('-')[0];
  if (!mine || localStorage.getItem(SEEN) === mine) return null;
  const usedBefore = localStorage.getItem(SEEN) || localStorage.getItem('docktron.setup') || localStorage.getItem('docktron.settings');
  const notes = NOTES.find((n) => n.version === mine);
  if (usedBefore && notes) return notes;
  notesSeen(mine);
  return null;
}
export const notesSeen = (version: string) => localStorage.setItem(SEEN, version.split('-')[0]);
