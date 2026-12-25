/**
 * What changed in each version of Docktron, newest first. It ships inside the app, so
 * "What's new" works without internet. A test fails when the app's version has no notes here.
 * Highlights only: the important, user-facing changes in each release.
 */
export type Notes = { version: string; items: [title: string, text: string][] };

export const NOTES: Notes[] = [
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
