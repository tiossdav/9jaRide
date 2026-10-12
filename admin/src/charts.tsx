import { useEffect, useRef, useState } from 'react';

export interface Series { key: string; label: string; color: string; values: number[] }
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A tidy scale for the vertical axis: [intervals] equal steps from zero, each a round number (1, 2, 3, 5, 10, 15, 25...) so the labels are
 * easy to read (0, 15, 30, 45, 60) and the highest value always fits under the top line. Money passes `whole: false` so steps may be fractions
 * of the unit; counts keep whole numbers.
 */
export function niceScale(max: number, intervals = 4, whole = true, emptyStep = 1): { max: number; step: number; ticks: number[] } {
  const top = Math.max(0, Number.isFinite(max) ? max : 0);
  let step = emptyStep; // nothing to show yet: a sensible empty scale (0 to 4 trips, or 0 to ₦100k), not a row of identical labels
  if (top > 0) {
    const raw = top / intervals;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const options = [1, 1.5, 2, 2.5, 3, 5, 7.5, 10];
    step = (options.map((m) => m * mag).find((v) => v >= raw - 1e-9 && (!whole || Number.isInteger(v)))) ?? 10 * mag;
    if (whole) step = Math.max(1, Math.ceil(step));
  }
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => i * step);
  return { max: step * intervals, step, ticks };
}

/** Naira on the vertical axis: ₦0, ₦25k, ₦50k, ₦1.5M. [kobo] is what the server stores. */
export function nairaAxis(kobo: number): string {
  const n = Math.round(kobo / 100);
  if (n >= 1_000_000) return `₦${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1000) return `₦${+(n / 1000).toFixed(1)}k`;
  return `₦${n}`;
}

/**
 * A smooth line through the points that never dips below or above them between two neighbours (monotone cubic interpolation), so a month of
 * zeros between two busy months stays flat on the baseline instead of wobbling under it.
 */
export function smoothPath(pts: { x: number; y: number }[]): string {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  const dx: number[] = [], slope: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1].x - pts[i].x); slope.push((pts[i + 1].y - pts[i].y) / (dx[i] || 1)); }
  const m: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++) m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  m.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / slope[i], b = m[i + 1] / slope[i], h = Math.hypot(a, b);
    if (h > 3) { const t = 3 / h; m[i] = t * a * slope[i]; m[i + 1] = t * b * slope[i]; }
  }
  let d = `M${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const c1x = pts[i].x + dx[i] / 3, c1y = pts[i].y + (m[i] * dx[i]) / 3;
    const c2x = pts[i + 1].x - dx[i] / 3, c2y = pts[i + 1].y - (m[i + 1] * dx[i]) / 3;
    d += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${pts[i + 1].x.toFixed(2)} ${pts[i + 1].y.toFixed(2)}`;
  }
  return d;
}

/** The width of an element, kept up to date as the window or the sidebar changes. Text in the chart is drawn at its real size, never stretched. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => { const w = Math.round(el.getBoundingClientRect().width); setW(w > 0 ? Math.max(260, w) : fallback); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fallback]);
  return [ref, w] as const;
}

/**
 * The monthly chart: one smooth line per series over the twelve months, a soft fill under each line, a readable vertical axis, a centred legend
 * and a tooltip with every series for the month under the pointer. It is drawn from the data it is given and nothing else.
 */
export function TrendChart({ series, yFormat = (n: number) => String(n), valueFormat, whole = true, emptyStep = 1, height = 300, label }: {
  series: Series[]; yFormat?: (n: number) => string; valueFormat?: (n: number) => string; whole?: boolean; emptyStep?: number; height?: number; label: string;
}) {
  const [ref, W] = useWidth(600);
  const [hot, setHot] = useState<number | null>(null);
  const L = 56, R = 18, TOP = 14, BOTTOM = 30;
  const H = height;
  const peak = Math.max(0, ...series.flatMap((s) => s.values));
  const scale = niceScale(peak, 4, whole, emptyStep);
  const x = (i: number) => L + (i * (W - L - R)) / (MONTHS.length - 1);
  const y = (v: number) => H - BOTTOM - (v / scale.max) * (H - BOTTOM - TOP);
  const fmt = valueFormat ?? yFormat;
  const every = (W - L - R) / (MONTHS.length - 1) < 36 ? 2 : 1;
  const id = label.replace(/\W+/g, '');
  return (
    <div className="trend" ref={ref} onMouseLeave={() => setHot(null)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.28" /><stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {scale.ticks.map((t) => <text key={t} x={L - 12} y={y(t) + 4} textAnchor="end" className="axis">{yFormat(t)}</text>)}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="baseline" />
        {/* on a phone the twelve names would touch, so every second one is written; the tooltip still names any month */}
        {MONTHS.map((m, i) => (i % every === 0 || hot === i) && <text key={m} x={x(i)} y={H - 8} textAnchor="middle" className={'axis' + (hot === i ? ' on' : '')}>{m}</text>)}
        {hot !== null && <line x1={x(hot)} x2={x(hot)} y1={TOP} y2={y(0)} className="hover-line" />}
        {series.map((s) => {
          const pts = s.values.map((v, i) => ({ x: x(i), y: y(v) }));
          const line = smoothPath(pts);
          return (
            <g key={s.key}>
              <path d={`${line} L${x(MONTHS.length - 1)} ${y(0)} L${x(0)} ${y(0)} Z`} fill={`url(#${id}-${s.key})`} />
              <path d={line} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" data-series={s.key} />
              {hot !== null && <circle cx={x(hot)} cy={y(s.values[hot])} r="4" fill={s.color} stroke="var(--panel)" strokeWidth="2" />}
            </g>
          );
        })}
        {MONTHS.map((m, i) => <rect key={m} x={x(i) - (W - L - R) / 22} y={0} width={(W - L - R) / 11} height={H} fill="transparent" onMouseEnter={() => setHot(i)} onFocus={() => setHot(i)} />)}
      </svg>
      {hot !== null && (
        <div className="tip" style={{ left: Math.min(Math.max(x(hot), 90), W - 90) }}>
          <b>{MONTHS[hot]}</b>
          {series.map((s) => <div key={s.key}><i style={{ background: s.color }} />{s.label}: {fmt(s.values[hot])}</div>)}
        </div>
      )}
      <div className="legend centred">
        {series.map((s) => <span key={s.key}><em style={{ background: s.color }}><i style={{ background: s.color }} /></em>{s.label}</span>)}
      </div>
    </div>
  );
}
