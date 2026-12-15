// Original, generated racing-number styles: one per series. Every car gets one, so
// no car depends on a matching number asset in the CSV. Fonts are SIL OFL
// families bundled from @fontsource (no network needed).
import type { SeriesId } from '../engine';

export interface NumberStyle {
  name: string;
  font: string;
  weight: number;
  /** Average digit width as a fraction of the font size (for fitting). */
  charW: number;
  /** Horizontal slant in degrees (negative leans forward). */
  skew: number;
  /** Inner outline width as a fraction of the font size. */
  inner: number;
  /** Second, outer outline (0 = none). */
  outer: number;
  /** Offset drop shadow as a fraction of the font size. */
  shadow: number;
  /** Stacked 3D extrusion layers. */
  extrude: number;
  /** Speed bar under the number. */
  underline: boolean;
  /** Vertical nudge (fraction of font size) to centre the digits optically. */
  dy: number;
}

export const NUMBER_STYLES: Record<SeriesId, NumberStyle> = {
  CUP: { name: 'Cup speedline', font: "'Saira Extra Condensed', 'Arial Narrow', Impact, sans-serif", weight: 800, charW: 0.44, skew: -11, inner: 0.07, outer: 0.15, shadow: 0, extrude: 0, underline: false, dy: 0.36 },
  OREILLY: { name: "O'Reilly tall block", font: "Teko, 'Arial Narrow', Impact, sans-serif", weight: 600, charW: 0.47, skew: 0, inner: 0.075, outer: 0, shadow: 0.07, extrude: 0, underline: false, dy: 0.33 },
  TRUCK: { name: 'Truck heavy slab', font: "Bungee, 'Arial Black', Impact, sans-serif", weight: 400, charW: 0.74, skew: 0, inner: 0.06, outer: 0, shadow: 0, extrude: 4, underline: false, dy: 0.36 },
  ARCA: { name: 'ARCA retro script', font: "'Racing Sans One', 'Arial Black', Impact, sans-serif", weight: 400, charW: 0.6, skew: -4, inner: 0.08, outer: 0, shadow: 0, extrude: 0, underline: true, dy: 0.34 },
};

export const numberFont = (series: SeriesId) => NUMBER_STYLES[series].font;
