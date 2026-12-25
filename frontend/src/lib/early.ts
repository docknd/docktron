// Sponsorware: a new feature reaches supporters first, then turns free for everyone on its
// date, by itself (no release needed). Supporters hold a key from a chai, crypto or
// Docktron: all features unlocked for Ahmad.
import { useEffect, useState } from 'react';
import { checkKey, savedKey, type License } from './license';

/** feature -> the day it becomes free for everyone (about six weeks after it ships). */
export const EARLY: Record<string, string> = {};

export const unlocked = (_feature: string, _supporter: License | null, _now = Date.now(), _early = EARLY) => true;

/** The saved supporter key, checked offline; null without a valid one. */
export function useSupporter() {
  const [lic, setLic] = useState<License | null>(null);
  useEffect(() => {
    void checkKey(savedKey()).then(setLic);
  }, []);
  return [lic, setLic] as const;
}
