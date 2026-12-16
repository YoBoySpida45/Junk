// Number art from BIG EVIL Racing + Designs (bigevilracing.com), licensed
// CC BY-NC-ND 3.0. Each car whose CSV entry links a BER number kit shows that
// kit's number layers, rendered unmodified to a transparent image (the kit's
// preview background and watermark layers are not shown). Cars without a kit,
// or renumbered away from it, use the original generated style.
import { useEffect, useState } from 'react';
import type { Entry } from '../engine';
import manifest from '../data/ber-numbers.json';

export interface BerArt {
  id: string;
  /** Sprite sheet holding this kit, and the sheet's size. */
  href: string;
  sheetW: number;
  sheetH: number;
  /** The kit's cell inside the sheet. */
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  url: string;
}

interface Manifest {
  sheets: [number, number][];
  /** Sheet file names; they carry a content hash so an old cached sheet is never used with a new layout. */
  files?: string[];
  kits: Record<string, { s: number; x: number; y: number; w: number; h: number; title: string; url: string }>;
}
const MAN = manifest as unknown as Manifest;
const M = MAN.kits ?? {};
export const BER_COUNT = Object.keys(M).length;
export const BER_CREDIT = 'Number art: BIG EVIL Racing + Designs (bigevilracing.com), CC BY-NC-ND 3.0';
export const BER_LICENSE_URL = 'https://creativecommons.org/licenses/by-nc-nd/3.0/';

export function berIdFromUrl(url: string | null | undefined): string | null {
  const m = url ? /\/viewdownload\/[^/]+\/(\d+)-/.exec(url) : null;
  return m ? m[1] : null;
}

/** The kit's number must still be the car's number (editor renumbers fall back). */
export function berArtFor(e: Pick<Entry, 'number' | 'ber' | 'historical'>): BerArt | null {
  const id = berIdFromUrl(e.ber?.url);
  const rec = id ? M[id] : undefined;
  if (!id || !rec) return null;
  // Only single-number kits ("#5 Hendrick Motorsports - 2021"); digit sets and
  // team packs without a number in the title use the generated style.
  const kitNumber = /#\s*([0-9]{1,3})\b/.exec(rec.title)?.[1] ?? null;
  if (kitNumber !== e.number) return null;
  const [sheetW, sheetH] = MAN.sheets[rec.s];
  return { id, href: `./ber/${MAN.files?.[rec.s] ?? `sheet-${rec.s}.webp`}`, sheetW, sheetH, x: rec.x, y: rec.y, w: rec.w, h: rec.h, title: rec.title, url: rec.url };
}

// Viewer preference: BER kits where available, or the original styles everywhere.
type Pref = 'ber' | 'generated';
// v2: BIG EVIL numbers are the default for everyone (earlier choices are not carried over).
const KEY = 'scss-number-art-v2';
const listeners = new Set<(p: Pref) => void>();
let current: Pref = (() => {
  try {
    return localStorage.getItem(KEY) === 'generated' ? 'generated' : 'ber';
  } catch {
    return 'ber';
  }
})();
export function setNumberArtPref(p: Pref) {
  current = p;
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* storage unavailable: keep for this visit */
  }
  listeners.forEach((f) => f(p));
}
export function useNumberArtPref(): Pref {
  const [p, setP] = useState(current);
  useEffect(() => {
    listeners.add(setP);
    return () => {
      listeners.delete(setP);
    };
  }, []);
  return p;
}

/** BER art for an entry if the viewer has BIG EVIL numbers on (the default). */
export function useBerFor(e: Pick<Entry, 'number' | 'ber' | 'historical'> | null | undefined): BerArt | null {
  const pref = useNumberArtPref();
  return e && pref === 'ber' ? berArtFor(e) : null;
}
