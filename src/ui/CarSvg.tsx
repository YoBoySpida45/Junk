import React, { useId } from 'react';
import { Livery, luminance, NumberArt, SeriesId } from '../engine';
import { NUMBER_STYLES } from './numberStyle';
import type { BerArt } from './berArt';

export type CarView = 'top' | 'left' | 'right';

interface Props {
  number: string;
  livery: Livery;
  series: SeriesId;
  view: CarView;
  art?: NumberArt | null;
  /** BIG EVIL Racing number kit for this car, when one matches. */
  ber?: BerArt | null;
  width?: number;
  title?: string;
}

function panelColors(livery: Livery, art?: NumberArt | null) {
  if (!art || art.contrast === 'auto') return null;
  return art.contrast === 'light' ? '#ffffff' : '#111111';
}

/** Number panel: uploaded artwork (scaled/offset, clipped) or outlined text. */
function NumberMark({ number, livery, series, art, ber, cx, cy, w, h, clipId }: { number: string; livery: Livery; series: SeriesId; art?: NumberArt | null; ber?: BerArt | null; cx: number; cy: number; w: number; h: number; clipId: string }) {
  const panel = panelColors(livery, art);
  const x = cx - w / 2;
  const y = cy - h / 2;
  if (art) {
    const iw = w * art.scale;
    const ih = h * art.scale;
    return (
      <g>
        <clipPath id={clipId}>
          <rect x={x} y={y} width={w} height={h} rx={h * 0.12} />
        </clipPath>
        {panel ? <rect x={x} y={y} width={w} height={h} rx={h * 0.12} fill={panel} /> : null}
        <image
          href={art.dataUrl}
          x={cx - iw / 2 + (art.offsetX / 100) * w}
          y={cy - ih / 2 + (art.offsetY / 100) * h}
          width={iw}
          height={ih}
          preserveAspectRatio="xMidYMid meet"
          clipPath={`url(#${clipId})`}
        />
      </g>
    );
  }
  if (ber) {
    // Kit artwork keeps its own proportions, fitted inside the number area.
    const k = Math.min((w * 1.02) / ber.w, (h * 1.02) / ber.h);
    const iw = ber.w * k;
    const ih = ber.h * k;
    // Show only this kit's cell of the sprite sheet: the nested viewport clips the rest.
    return (
      <svg x={cx - iw / 2} y={cy - ih / 2} width={iw} height={ih} viewBox={`${ber.x} ${ber.y} ${ber.w} ${ber.h}`} overflow="hidden">
        <image href={ber.href} x={0} y={0} width={ber.sheetW} height={ber.sheetH} />
      </svg>
    );
  }
  return <GeneratedNumber number={number} livery={livery} series={series} cx={cx} cy={cy} w={w} h={h} />;
}

/** Original series number style drawn from layers: extrusion, shadow, outer and inner outline, fill. */
export function GeneratedNumber({ number, livery, series, cx, cy, w, h, panel = true }: { number: string; livery: Livery; series: SeriesId; cx: number; cy: number; w: number; h: number; panel?: boolean }) {
  const st = NUMBER_STYLES[series];
  const len = Math.max(1, number.length);
  const fs = Math.min(h * 0.96, (w * 0.86) / (len * st.charW));
  const light = luminance(livery.primary) > 0.5;
  const outerColor = light ? '#111111' : '#ffffff';
  const innerColor = livery.numberStroke === livery.numberFill ? (light ? '#ffffff' : '#111111') : livery.numberStroke;
  const deep = light ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.75)';
  const y = st.dy * fs;
  const common = { x: 0, y, textAnchor: 'middle' as const, fontFamily: st.font, fontWeight: st.weight, fontSize: fs, strokeLinejoin: 'round' as const };
  const layers: React.ReactNode[] = [];
  for (let k = st.extrude; k >= 1; k--) {
    const d = (k * fs) / 40;
    layers.push(<text key={`x${k}`} {...common} x={d} y={y + d} fill={deep} stroke={deep} strokeWidth={fs * st.inner * 2}>{number}</text>);
  }
  if (st.shadow) {
    const d = fs * st.shadow;
    layers.push(<text key="sh" {...common} x={d} y={y + d} fill={livery.accent} stroke={livery.accent} strokeWidth={fs * st.inner * 2}>{number}</text>);
  }
  if (st.outer) layers.push(<text key="o" {...common} fill={outerColor} stroke={outerColor} strokeWidth={fs * st.outer * 2}>{number}</text>);
  layers.push(<text key="f" {...common} fill={livery.numberFill} stroke={innerColor} strokeWidth={fs * st.inner * 2} paintOrder="stroke fill">{number}</text>);
  const barW = Math.min(w * 0.9, len * st.charW * fs * 1.05);
  return (
    <g>
      {panel ? <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={h * 0.16} fill={light ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)'} /> : null}
      <g transform={`translate(${cx} ${cy}) skewX(${st.skew})`}>
        {layers}
        {st.underline ? <rect x={-barW / 2} y={y + fs * 0.1} width={barW} height={Math.max(1.2, fs * 0.08)} rx={fs * 0.04} fill={livery.accent} stroke={innerColor} strokeWidth={Math.max(0.6, fs * 0.02)} /> : null}
      </g>
    </g>
  );
}

function SideBody({ livery, truck }: { livery: Livery; truck: boolean }) {
  if (truck) {
    // Pickup silhouette: tall cab, flat bed.
    return (
      <g>
        <path d="M8 66 L8 46 Q10 38 22 36 L70 34 L92 12 Q96 8 104 8 L150 8 Q156 8 158 14 L160 34 L226 34 Q234 35 234 44 L234 66 Z" fill={livery.primary} stroke="#111" strokeWidth={2} />
        <path d="M98 14 L148 14 L150 32 L82 34 Z" fill="#1c2733" opacity={0.85} />
        <rect x={160} y={30} width={70} height={6} fill={livery.secondary} />
        <path d="M8 56 L234 56 L234 66 L8 66 Z" fill={livery.secondary} />
        <path d="M8 50 L234 50 L234 53 L8 53 Z" fill={livery.accent} />
      </g>
    );
  }
  return (
    <g>
      <path d="M6 64 L6 50 Q8 42 22 40 L72 36 Q86 20 112 16 L150 16 Q170 18 186 34 L222 38 Q234 40 236 50 L236 64 Z" fill={livery.primary} stroke="#111" strokeWidth={2} />
      <path d="M90 33 Q104 22 118 21 L150 21 Q162 22 174 33 Z" fill="#1c2733" opacity={0.85} />
      <path d="M6 56 L236 56 L236 64 L6 64 Z" fill={livery.secondary} />
      <path d="M6 50 L236 50 L236 53 L6 53 Z" fill={livery.accent} />
      <rect x={224} y={33} width={12} height={5} fill="#111" />
    </g>
  );
}

export function CarSvg({ number, livery, series, view, art, ber, width = 220, title }: Props) {
  const uid = useId().replace(/:/g, '');
  const truck = series === 'TRUCK';
  const label = title ?? `#${number} ${truck ? 'truck' : 'car'}, ${view === 'top' ? 'roof' : view === 'left' ? 'left door' : 'right door'} view`;
  if (view === 'top') {
    return (
      <svg viewBox="0 0 110 230" width={width * 0.5} role="img" aria-label={label}>
        <title>{label}</title>
        <rect x={10} y={8} width={90} height={214} rx={truck ? 10 : 26} fill={livery.primary} stroke="#111" strokeWidth={2} />
        {truck ? <rect x={16} y={130} width={78} height={84} rx={4} fill={livery.secondary} stroke="#111" strokeWidth={1} /> : null}
        <rect x={50} y={8} width={10} height={214} fill={livery.accent} opacity={0.9} />
        <path d={truck ? 'M20 40 L90 40 L86 62 L24 62 Z' : 'M22 56 L88 56 L82 80 L28 80 Z'} fill="#1c2733" opacity={0.85} />
        <path d={truck ? 'M24 118 L86 118 L88 126 L22 126 Z' : 'M28 160 L82 160 L88 180 L22 180 Z'} fill="#1c2733" opacity={0.85} />
        <NumberMark number={number} livery={livery} series={series} art={art} ber={ber} cx={55} cy={truck ? 90 : 120} w={66} h={truck ? 44 : 64} clipId={`${uid}t`} />
      </svg>
    );
  }
  const flip = view === 'right';
  return (
    <svg viewBox="0 0 242 82" width={width} role="img" aria-label={label}>
      <title>{label}</title>
      <g transform={flip ? 'translate(242,0) scale(-1,1)' : undefined}>
        <SideBody livery={livery} truck={truck} />
        <circle cx={52} cy={64} r={14} fill="#151515" />
        <circle cx={52} cy={64} r={6} fill="#999" />
        <circle cx={190} cy={64} r={14} fill="#151515" />
        <circle cx={190} cy={64} r={6} fill="#999" />
      </g>
      {/* Door number is drawn unmirrored so it reads correctly on both sides. */}
      <NumberMark number={number} livery={livery} series={series} art={art} ber={ber} cx={truck ? 122 : 124} cy={truck ? 49 : 49} w={truck ? 76 : 84} h={truck ? 30 : 30} clipId={`${uid}s`} />
    </svg>
  );
}

export function CarViews({ number, livery, series, art, ber }: { number: string; livery: Livery; series: SeriesId; art?: NumberArt | null; ber?: BerArt | null }) {
  return (
    <div className="carviews">
      <figure>
        <CarSvg number={number} livery={livery} series={series} view="left" art={art} ber={ber} width={220} />
        <figcaption>Left door</figcaption>
      </figure>
      <figure>
        <CarSvg number={number} livery={livery} series={series} view="top" art={art} ber={ber} width={150} />
        <figcaption>Roof</figcaption>
      </figure>
      <figure>
        <CarSvg number={number} livery={livery} series={series} view="right" art={art} ber={ber} width={220} />
        <figcaption>Right door</figcaption>
      </figure>
    </div>
  );
}
