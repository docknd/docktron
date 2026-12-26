/**
 * What changed in each version of Docktron, newest first. It ships inside the app, so
 * "What's new" works without internet. A test fails when the app's version has no notes here.
 * Highlights only: the important, user-facing changes in each release.
 */
export type Notes = { version: string; items: [title: string, text: string][] };

export const NOTES: Notes[] = [
  {
    version: '1.1.1',
    items: [
      ['Microphone permission fixed', 'Tapping the core now shows Android\'s real microphone prompt. If the mic is blocked for good, Docktron shows an Open Settings button instead of looping, and rechecks when you come back.'],
      ['Settings buttons fixed', 'Every native command is now registered and allowed, so Make default assistant, wake word, voice models and Pilot settings work instead of saying Plugin not found.'],
      ['Persona Vault', 'Per-site fake identity: disposable alias (SimpleLogin key or manual alias), random name and strong password generated on-device, stored in the encrypted Keystore vault, approval before signup, delete anytime. Banking/payment/password-manager sites refused.'],
      ['Near-black cyan HUD', 'The core and background match the flagship look again: near-black glass, cyan ice-blue dots, sleek glass settings, proper icons.'],
    ],
  },
  {
    version: '1.1.0',
    items: [
      ['Hey Docktron, one stream', 'The wake word now runs on the same microphone stream as speech recognition — it hears the wake phrase, then your sentence, without ever closing and reopening the mic. It also listens for how the name sounds: Dock Tron, Doc Tron.'],
      ['Voice ID for sensitive actions', 'Enrol three short clips in Settings. Sending, posting, Pilot and vault actions then check it is really you before they run; everyday chat stays open. The speaker model downloads once, checksum-checked.'],
      ['Summon anywhere Android allows', 'Screen on, charging or app open for the wake word; screen-off summon via making Docktron your default assistant or the Quick Settings tile, in Settings.'],
    ],
  },
  {
    version: '1.0.0',
    items: [
      ['Cockpit layouts', 'Phone, tablet portrait and tablet landscape each get their own stage: core and captions stay visible while the live browser page sits beside or below, with Take over, Give back and STOP always in reach. Rotate or fold and it rearranges itself.'],
      ['Talk while browsing', 'Ask Docktron to search and watch the real page open in the app. It narrates what it is doing, asks before anything that sends or pays, and refuses banking and password pages.'],
      ['Proof in CI', 'Every build now screenshots the HUD at five phone and tablet sizes, idle and browsing, so layout breakage is caught before it reaches you.'],
    ],
  },
  {
    version: '0.9.0',
    items: [
      ['Live conversation', 'Docktron sends after about a second of silence, speaks sentence by sentence in a UK voice, reopens the mic for follow-ups, and a tap interrupts instantly. Double-tap the core or press Volume Down twice to stop everything.'],
      ['Instant commands + one brain', 'Timers with a ticking pill, alarms, torch, volume, brightness, battery, media and open-app work offline in about a tenth of a second. One on-device brain only (Gemma) — the second model runtime is gone, so the app is smaller. Optional free Google, NVIDIA or OpenRouter keys live in Android Keystore; offline is the default.'],
      ['Jarvis speed and presence', 'Safe commands pre-warm while you are still speaking, tap feedback is instant with a cyan ripple, Pilot shows where it will tap (or Coach mode highlights for you), and touching the screen pauses Pilot immediately.'],
      ['Spoken setup', 'First launch: one mic prompt, a UK greeting, three quick questions, then voice models download in the background.'],
    ],
  },
  {
    version: '0.8.0',
    items: [
      ['Clean HUD, real listening', 'Docktron is one Dot Core on near-black glass, edge to edge with no white bars on phone or tablet. Listening only shows when the microphone is really recording — the core moves with your actual voice level.'],
      ['Tabs frozen', 'Business, Essentials, Self-test and Chat tabs are removed from the app and parked in the backlog. Swipe up for the conversation, gear for settings.'],
      ['Hidden telemetry', 'Tap the version number three times in Settings to see who owns the mic, live level, voice detection, partial words and the last error, and save a log to Downloads.'],
    ],
  },
  {
    version: '0.7.0',
    items: [
      ['Tap the core — the HUD is back', 'On your phone Docktron is simple again: one living particle core on near-black glass. Tap it to talk, it answers in a UK voice, one reply line, a slim composer and small dock icons — swipe up for every feature, chat lives in a drawer. On tablet, desktop and web it opens into BIG LAYER: core and greeting left, the live browser centre, approval, brief, wake and model cards right, composer at the bottom. It switches by itself when you rotate or fold — no restart. Five core themes in Settings, Design: Dot Core (default), Neural, Humanoid, Universe and Reactor.'],
      ['Defaults that just work', 'Fresh installs open with Dot Core, UK voice, wake word on, browser and business ready. One first-launch screen asks for mic and notifications and shows the one-time download sizes (wake model about 16 MB, suggested brain about 490 MB) before fetching anything — never in Offline mode. Settings are for changing things, not enabling basics.'],
      ['Offline commands, instantly', 'Docktron now understands plain commands before any AI: call by name, text and WhatsApp drafts, alarms and timers, torch, volume and brightness, settings pages, open apps, notes, clipboard, storage, battery, time and date — no brain, no key, no network, and fully working in Offline mode.'],
      ['Approval before anything leaves', 'Calling, sending, sharing and deleting always ask first with tap chips, and drafts open ready for you to press send — Docktron never sends silently. Banking and password apps, screens and secrets are refused, and every command is audit-logged.'],
      ['It learns your phrasing', 'Say “when I say lights out, I mean torch off”, or correct Docktron with “no, I meant …”, and it remembers your words on this phone. Ambiguous commands ask with tap chips instead of guessing. View or delete learned phrases in Essentials, Setup & updates.'],
      ['Read my screen, cached weather, remember', '“Read my screen” summarises the visible words through Pilot with codes and passwords hidden. Weather shows its last fetched copy with a timestamp when offline. “Remember that…” and “what do you remember?” keep facts on this phone.'],
      ['Microphone fixed (no more “error 10”)', 'Talking to Docktron no longer fights the wake word for the microphone: one owner at a time, the wake word pauses while you talk and resumes after, restarts back off instead of hammering the speech service, and every speech error is explained in plain English. If the phone speech service keeps failing, offline speech on the phone takes over (small one-time model download in Voice & models). Test it in the self-test: Mic test at the top.'],
      ['About Me + Voice ID owner lock', 'Essentials, Setup & updates: a guided About Me interview (business, services, rates, hours, preferences, voice style) saved on this phone for briefs and drafts, an optional PIN lock, and a password-encrypted backup file you control — no cloud. Enrol your voice from three phrases for an on-device owner check with guest mode for other voices; it is a convenience lock, not bank-grade.'],
      ['Tap-to-try self-test', 'Every offline command is a self-test row: tap it and Docktron runs the example in Chat so you can see it work.'],
      ['Update downloads that actually finish', 'The updater now downloads resumably from GitHub\'s real release hosts, keeps its place if the connection drops, retries with backoff, checks space first, and tells you the real cause (HTTP code, blocked host, checksum, no space) with a Copy error button — never a generic “check your internet”.'],
    ],
  },
  {
    version: '0.6.0',
    items: [
      ['Faster, smaller Docktron', 'Chat now opens sooner — heavy panels load only when you open them — and the app itself is much smaller, with native code optimised and stripped. Long chats scroll smoothly.'],
      ['Small models sized for your phone', 'Brain setup now suggests the right tier first: SmolLM2 360M for any phone, Qwen2.5 0.5B as the recommended default, and Qwen2.5 1.5B for 6 GB+ phones. Every model shows “Fits your phone”, “Might be slow” or “Too big”, with its download size and RAM needed before you tap. Downloads show progress and are checksum-verified.'],
      ['Gemma is optional now', 'Gemma 4 E2B is demoted to an optional flagship for 8 GB+ phones, with a clear warning before its big download. The small tiers answer in main Chat, offline, with no key.'],
      ['Never a dead end', 'If a model fails or runs out of memory, Docktron automatically tries the smallest downloaded model, then instant commands, explains in plain words and logs it under Last error. You can delete or hot-swap models any time in Essentials, Voice & models.'],
      ['Bubble, wake word and Pilot stay on', 'The bubble and wake word run as foreground services with visible notifications, so they survive closing the app. The self-test now shows cold-start time, app size, device RAM and the recommended model.'],
    ],
  },
  {
    version: '0.5.1',
    items: [
      ['Bottom bar fixed', 'Chat, Browser, Business, Essentials and Settings now sit in one row of five — Settings no longer wraps underneath on your phone.'],
      ['Docktron icon everywhere', 'The home-screen launcher icon and web icons are now the Docktron “D” in teal, mint and violet. The old upstream swirl and red orb icons are gone, along with leftover donation images.'],
      ['Business on desktop and web too', 'The Business tab now appears in the Docktron hub and sidebar on desktop, web and tablet, matching the phone bottom bar.'],
      ['Full re-check', 'Every feature from v0.1 to v0.5 was re-verified against the shipped app: safety, bubble, browser, wake word, models, connectors, life admin, Pilot and Business, each with its tap path in the self-test.'],
    ],
  },
  {
    version: '0.5.0',
    items: [
      ['Business, in the bottom bar', 'A new Business tab sits between Browser and Essentials: daily brief, leads, scheduling, invoices, reviews, recurring jobs, team updates, branding, research, promos, quotes and admin — each as a clear card.'],
      ['Approval Queue first, always', 'Every outgoing message and purchase is held in the Approval Queue until you approve it. Purchases are prepare-only: Docktron gets them ready, you pay.'],
      ['Invoices, bookings and leads that work locally', 'Draft branded invoices with deposits and overdue flags, book/move/cancel with clash warnings and day-before reminders, capture leads and draft replies in your voice — all stored on this phone.'],
      ['Honest limits, in the app', 'iMessage is impossible on Android, personal WhatsApp automation is draft-and-share only, there is no MyCo Pay, and 50+ tools means the connector framework plus named connectors you grant or revoke — each labelled yes, partial or no.'],
    ],
  },
  {
    version: '0.4.1',
    items: [
      ['Watch Docktron browse', 'The Browser tab now shows the live page itself, with its address bar, back, forward, reload and tabs above it and a step log below. Snapshots, clicks and fills flash on the element Docktron is using, and a BROWSING, PAUSED or STOPPED badge always shows who has the page.'],
      ['Take over, give back, stop', 'Tap Take over and Docktron pauses while you tap and type in the page yourself; Give back hands it over and the task carries on. STOP halts a browsing task at once.'],
      ['Ask in chat, watch it happen', 'Say “search for…”, “open…”, “check the price of…” or “fill in the form…” in Chat and the Browser tab opens to run it where you can see it. The answer comes back to Chat with its sources. Approvals follow your safety mode, and banking, payment, password and code pages are still refused.'],
    ],
  },
  {
    version: '0.4.0',
    items: [
      ['A clean chat-first home', 'Docktron now opens on a calm chat screen in its own teal, mint and violet — your assistant name and avatar at the top, the conversation in the middle, and Chat, Browser, Essentials and Settings always in the bottom bar. The old red head display is gone from the home screen.'],
      ['Brain setup that never dead-ends', 'A guided setup chooses how Docktron thinks: download Gemma or a GGUF model to run on this phone, or add a provider key kept in the Keystore vault — with a Test button and clear status. If an answer ever fails, Docktron explains why and offers a Fix button instead of giving up.'],
      ['Instant answers with no brain', 'Alarms, timers, torch, volume, remembering things, the time and help all work immediately, offline and with no AI set up.'],
      ['Self-test for everything', 'Essentials and the home screen open a self-test listing every Docktron feature from v0.1 to today as yes, no or partial, each row opening that feature. Nothing from earlier versions has been removed.'],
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
