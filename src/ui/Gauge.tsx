import type { ReactNode } from 'react';

/**
 * A round instrument (speedometer, tachometer, altimeter…): a 270° dial with ticks and numbers, a needle
 * and a digital read-out in the middle. Purely presentational – the owner polls its value. The dial is
 * drawn left to right whatever the page direction (numbers read like on a real dashboard).
 */
export interface GaugeProps {
  value: number;
  max: number;
  /** under the read-out (e.g. "קמ״ש") */
  unit?: string;
  /** numbers every `step` (default: about six of them) */
  step?: number;
  /** tick numbers are value / `labelDiv` (a tachometer in thousands) */
  labelDiv?: number;
  /** the dial is red from this value on (a redline) */
  redFrom?: number;
  /** the read-out (default: the value, rounded) */
  readout?: string;
  /** small text at the top of the dial (e.g. "×1000") */
  caption?: string;
  /** diameter, px */
  size?: number;
  className?: string;
  title?: string;
  children?: ReactNode;
}

const SWEEP = 270;
const START = -SWEEP / 2;

/** A pleasant dial range for a top speed (km/h): 0–20 … 0–320 (the needle rests at the top speed or below). */
export function gaugeScale(top: number): number {
  // (each ends on a round label: 280 = 7 × 40 for a 250 km/h car, like a real dashboard)
  const nice = [20, 30, 40, 60, 80, 100, 120, 140, 160, 180, 200, 240, 280, 300, 320, 360, 400];
  return nice.find((n) => n >= top - 0.5) ?? Math.ceil(top / 100) * 100;
}

/** numbers on a dial of 0..max: a round step giving about six of them, ending at max if it can */
export function gaugeStep(max: number): number {
  let best = max / 4;
  let score = Infinity;
  for (const s of [1, 2, 4, 5, 10, 20, 25, 30, 40, 50, 60, 80, 100, 200]) {
    const n = max / s;
    if (n > 8.001 || n < 2) continue;
    const sc = Math.abs(n - 6) + (n > 7 ? 1 : 0) + (Math.abs(n - Math.round(n)) < 1e-6 ? 0 : 3);
    if (sc <= score) {
      score = sc;
      best = s;
    }
  }
  return best;
}

const polar = (c: number, r: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [c + r * Math.sin(a), c - r * Math.cos(a)];
};

function arc(c: number, r: number, from: number, to: number): string {
  const [x0, y0] = polar(c, r, from);
  const [x1, y1] = polar(c, r, to);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function Gauge({ value, max, unit, step, labelDiv = 1, redFrom, readout, caption, size = 140, className, title, children }: GaugeProps) {
  const c = size / 2;
  const r = c - 5;
  const angleOf = (v: number) => START + SWEEP * Math.max(0, Math.min(1.03, v / Math.max(1e-6, max)));
  const big = step ?? gaugeStep(max);
  const minor = big / (big % 4 === 0 && big / 4 >= 1 ? 4 : 2);
  const ticks: ReactNode[] = [];
  const font = Math.max(8, Math.round(size * 0.075));
  for (let i = 0, v = 0; v <= max + 1e-6 && i < 200; i++, v = i * minor) {
    const major = Math.abs(v / big - Math.round(v / big)) < 1e-6;
    const a = angleOf(v);
    const [x0, y0] = polar(c, r - (major ? 9 : 5), a);
    const [x1, y1] = polar(c, r - 1, a);
    const red = redFrom !== undefined && v >= redFrom - 1e-6;
    ticks.push(<line key={`t${i}`} x1={x0} y1={y0} x2={x1} y2={y1} className={`gauge-tick${major ? ' major' : ''}${red ? ' red' : ''}`} />);
    if (major) {
      const [lx, ly] = polar(c, r - 9 - font * 0.95, a);
      ticks.push(
        <text key={`l${i}`} x={lx} y={ly} fontSize={font} className="gauge-num" textAnchor="middle" dominantBaseline="central">
          {Math.round((v / labelDiv) * 10) / 10}
        </text>,
      );
    }
  }
  return (
    <div className={`gauge ${className ?? ''}`} style={{ width: size, height: size }} title={title} dir="ltr">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={c} cy={c} r={r + 3} className="gauge-face" />
        <path d={arc(c, r - 1, START, START + SWEEP)} className="gauge-ring" />
        {redFrom !== undefined && redFrom < max && <path d={arc(c, r - 3, angleOf(redFrom), START + SWEEP)} className="gauge-red" />}
        {ticks}
        {caption && (
          <text x={c} y={c - r * 0.36} fontSize={font * 0.9} className="gauge-caption" textAnchor="middle" dominantBaseline="central">
            {caption}
          </text>
        )}
        <g className="gauge-needle" style={{ transform: `rotate(${angleOf(value)}deg)`, transformOrigin: `${c}px ${c}px` }}>
          <path d={`M ${c - 2.2} ${c + r * 0.12} L ${c} ${c - (r - 10)} L ${c + 2.2} ${c + r * 0.12} Z`} />
        </g>
        <circle cx={c} cy={c} r={Math.max(3, size * 0.035)} className="gauge-hub" />
        <text x={c} y={c + r * 0.5} fontSize={Math.round(size * 0.2)} className="gauge-readout" textAnchor="middle" dominantBaseline="central">
          {readout ?? Math.round(value)}
        </text>
        {unit && (
          <text x={c} y={c + r * 0.78} fontSize={font} className="gauge-unit" textAnchor="middle" dominantBaseline="central" direction="rtl">
            {unit}
          </text>
        )}
        {children}
      </svg>
    </div>
  );
}
