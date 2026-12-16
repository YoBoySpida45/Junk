import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildDataset, Dataset } from '../src/engine/dataset';
import { CareerState, createCareer, Era, simTo } from '../src/engine';

let cached: Dataset | null = null;
export function loadDataset(): Dataset {
  if (!cached)
    cached = buildDataset(
      readFileSync(resolve(__dirname, '../data/nascar_simulator_2008_2012_2016_2019_2026.csv'), 'utf8'),
      readFileSync(resolve(__dirname, '../data/nascar_points_and_playoffs_2008_2012_2016_2019_2026.csv'), 'utf8'),
    );
  return cached;
}

const seasons = new Map<string, CareerState>();
/** A completed Watch-mode season for an era (cached; callers get a deep copy). */
export function completedSeason(era: Era, seed = 7): CareerState {
  const key = `${era}:${seed}`;
  if (!seasons.has(key)) {
    const ds = loadDataset();
    const s = createCareer(ds, { era, mode: 'watch', seed });
    simTo(s, ds, { label: 'end', eventId: null, series: null });
    seasons.set(key, s);
  }
  return structuredClone(seasons.get(key)!);
}
