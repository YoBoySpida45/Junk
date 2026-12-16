import { describe, expect, test } from 'vitest';
import { applyEdit, createCareer, ERAS, SERIES } from '../src/engine';
import { BER_COUNT, berArtFor, berIdFromUrl } from '../src/ui/berArt';
import { loadDataset } from './helpers';

const ds = loadDataset();

describe('BIG EVIL Racing number kits', () => {
  test('kits are bundled and every series in every year uses some', () => {
    expect(BER_COUNT).toBeGreaterThan(400);
    for (const era of ERAS) {
      const s = createCareer(ds, { era, mode: 'watch', seed: 2 });
      for (const series of SERIES) {
        const ents = Object.values(s.entries).filter((e) => e.active && e.series === series);
        const withKit = ents.filter((e) => berArtFor(e));
        expect(withKit.length, `${era} ${series}`).toBeGreaterThan(0);
        for (const e of withKit) {
          const a = berArtFor(e)!;
          expect(a.id).toBe(berIdFromUrl(e.ber!.url));
          expect(a.href).toMatch(/^\.\/ber\/sheet-\d+-[0-9a-f]{10}\.webp$/);
          expect(a.x + a.w).toBeLessThanOrEqual(a.sheetW);
          expect(a.y + a.h).toBeLessThanOrEqual(a.sheetH);
        }
      }
    }
  });

  test('a renumbered car falls back to the generated style', () => {
    const s = createCareer(ds, { era: 2019, mode: 'watch', seed: 2 });
    const e = Object.values(s.entries).find((x) => x.active && berArtFor(x))!;
    const used = new Set(Object.values(s.entries).filter((x) => x.active && x.series === e.series).map((x) => x.number));
    const free = ['97', '98', '99', '96', '95'].find((n) => !used.has(n))!;
    applyEdit(s, ds, { kind: 'entryNumber', entryId: e.id, number: free });
    expect(berArtFor(s.entries[e.id])).toBeNull();
  });
});
