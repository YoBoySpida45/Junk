import type { BerArt } from './berArt';
import { BerCell } from './common';
import React, { useMemo } from 'react';
import { TrackShape } from '../engine';

type Pt = [number, number];
const W = 400;
const H = 240;

function stadium(cx: number, cy: number, halfStraight: number, r: number, bulge = 0): Pt[] {
  const pts: Pt[] = [];
  const n = 60;
  // Front straight (bottom, left->right) with optional tri-oval bulge.
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = cx - halfStraight + 2 * halfStraight * t;
    const b = bulge * Math.sin(Math.PI * t);
    pts.push([x, cy + r + b]);
  }
  for (let i = 1; i <= n; i++) {
    const a = Math.PI / 2 - (Math.PI * i) / n;
    pts.push([cx + halfStraight + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    pts.push([cx + halfStraight - 2 * halfStraight * t, cy - r]);
  }
  for (let i = 1; i < n; i++) {
    const a = -Math.PI / 2 - (Math.PI * i) / n;
    pts.push([cx - halfStraight + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function roundedPoly(corners: Pt[], r: number): Pt[] {
  const pts: Pt[] = [];
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const p0 = corners[(i - 1 + n) % n];
    const p1 = corners[i];
    const p2 = corners[(i + 1) % n];
    const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const a: Pt = [p1[0] + ((p0[0] - p1[0]) / d1) * Math.min(r, d1 / 2), p1[1] + ((p0[1] - p1[1]) / d1) * Math.min(r, d1 / 2)];
    const b: Pt = [p1[0] + ((p2[0] - p1[0]) / d2) * Math.min(r, d2 / 2), p1[1] + ((p2[1] - p1[1]) / d2) * Math.min(r, d2 / 2)];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      // Quadratic Bezier through the corner.
      const x = (1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * p1[0] + t * t * b[0];
      const y = (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * p1[1] + t * t * b[1];
      pts.push([x, y]);
    }
  }
  return pts;
}

export function trackPoints(shape: TrackShape): Pt[] {
  switch (shape) {
    case 'oval':
      return stadium(W / 2, H / 2, 95, 78);
    case 'tri':
      return stadium(W / 2, H / 2 - 8, 105, 74, 18);
    case 'super':
      return stadium(W / 2, H / 2 - 10, 120, 70, 22);
    case 'paperclip':
      return stadium(W / 2, H / 2, 135, 52);
    case 'triangle':
      return roundedPoly(
        [
          [60, 200],
          [345, 200],
          [190, 36],
        ],
        60,
      );
    case 'roval':
      return roundedPoly(
        [
          [70, 200],
          [200, 210],
          [330, 200],
          [350, 60],
          [250, 40],
          [230, 110],
          [180, 120],
          [150, 40],
          [60, 50],
        ],
        26,
      );
    case 'road':
    default:
      return roundedPoly(
        [
          [40, 200],
          [250, 210],
          [300, 170],
          [360, 190],
          [370, 90],
          [300, 60],
          [270, 110],
          [200, 100],
          [180, 30],
          [70, 40],
          [100, 120],
        ],
        22,
      );
  }
}

export function useTrackPath(shape: TrackShape) {
  return useMemo(() => {
    const pts = trackPoints(shape);
    const cum: number[] = [0];
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i % pts.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const at = (frac: number): Pt => {
      let f = frac % 1;
      if (f < 0) f += 1;
      const d = f * total;
      let lo = 0;
      let hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid;
      }
      const a = pts[lo];
      const b = pts[(lo + 1) % pts.length];
      const seg = cum[lo + 1] - cum[lo] || 1;
      const t = (d - cum[lo]) / seg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    };
    const d = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' L')} Z`;
    return { d, at, start: pts[Math.floor(pts.length * 0.0)] };
  }, [shape]);
}

export interface MapCar {
  key: string;
  frac: number; // lap fraction 0..1 (position on circuit)
  number: string;
  fill: string;
  text: string;
  stroke: string;
  highlight: boolean;
  pitting: boolean;
  /** BIG EVIL Racing number for this car, drawn instead of the text number. */
  ber?: BerArt | null;
}

export function TrackMap({ shape, cars, label, flag }: { shape: TrackShape; cars: MapCar[]; label: string; flag: 'green' | 'yellow' | 'checkered' }) {
  const { d, at } = useTrackPath(shape);
  const sf = at(0.03);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: '100%', height: 'auto', display: 'block' }}>
      <title>{label}</title>
      <path d={d} fill="none" stroke="#3a4350" strokeWidth={22} strokeLinejoin="round" />
      <path d={d} fill="none" stroke={flag === 'yellow' ? '#ffd400' : '#59636f'} strokeWidth={2} strokeDasharray={flag === 'yellow' ? '8 6' : undefined} />
      <rect x={sf[0] - 2} y={sf[1] - 13} width={4} height={26} fill="#fff" />
      {[...cars].reverse().map((c) => {
        const [x, y] = at(0.03 + c.frac);
        return (
          <g key={c.key} transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} opacity={c.pitting ? 0.55 : 1}>
            {c.highlight ? <circle r={11} fill="none" stroke="#ffd400" strokeWidth={2.5} /> : null}
            <rect x={-9} y={-6.5} width={18} height={13} rx={3} fill={c.fill} stroke="#000" strokeWidth={0.8} />
            {c.ber ? (
              <BerCell ber={c.ber} x={-8.5} y={-6} w={17} h={12} />
            ) : (
              <text y={3.6} textAnchor="middle" fontSize={c.number.length > 2 ? 7.5 : 9.5} fontWeight={900} style={{ fontFamily: "var(--numfont, Impact), Impact, 'Arial Black', sans-serif" }} fill={c.text} stroke={c.stroke} strokeWidth={1.2} paintOrder="stroke fill">
                {c.number}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
