'use client';

// Momentum bars: above the line = home pressure, below = away pressure.

export function MomentumSpark({ values, width = 96, height = 26 }: { values: number[] | null; width?: number; height?: number }) {
  if (!values || values.length === 0) {
    return <div style={{ width, height }} className="rounded bg-glass-light" aria-hidden />;
  }
  const data = values.slice(-30);
  const bw = width / 30;
  const mid = height / 2;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-label="Momentum, last 30 minutes">
      <line x1="0" x2={width} y1={mid} y2={mid} stroke="rgba(255,255,255,0.15)" strokeWidth="1" />
      {data.map((v, i) => {
        const h = Math.min(Math.abs(v), 100) / 100 * (mid - 1);
        const x = (30 - data.length + i) * bw;
        return (
          <rect
            key={i}
            x={x + 0.5}
            y={v >= 0 ? mid - h : mid}
            width={Math.max(bw - 1, 1)}
            height={Math.max(h, 0.5)}
            className={v >= 0 ? 'fill-accent-cyan' : 'fill-accent-amber'}
            opacity={0.35 + (i / data.length) * 0.65}
          />
        );
      })}
    </svg>
  );
}

export interface MomentumMarker { minute: number; isHome: boolean | null; kind: 'goal' | 'red' | 'yellow' }

/** Smoothed area chart with goal / card markers and a half-time line. */
export function MomentumChart({ values, home, away, markers = [], pressure, finished = false }: {
  values: number[] | null; home: string; away: string; markers?: MomentumMarker[]; pressure?: number | null; finished?: boolean;
}) {
  if (!values || values.length === 0) {
    return <p className="text-sm text-text-muted py-6 text-center">No momentum data for this match.</p>;
  }
  const W = 600, H = 180, mid = H / 2, pad = 4;
  const total = Math.max(values.length, 90);
  const x = (m: number) => (m / total) * W;
  // 3-minute moving average keeps the shape readable on phones
  const smooth = values.map((_, i) => {
    const w = values.slice(Math.max(0, i - 1), i + 2);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
  const y = (v: number) => mid - (Math.max(-100, Math.min(100, v)) / 100) * (mid - pad);
  const line = smooth.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i + 0.5).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(smooth.length - 0.5).toFixed(1)},${mid} L${x(0.5).toFixed(1)},${mid} Z`;
  const p = pressure ?? null;

  return (
    <div>
      {p !== null && <PressureNow p={p} home={home} away={away} label={finished ? 'Final 10' : 'Last 10'} />}
      <div className="flex justify-between items-end text-xs mb-1 gap-2">
        <span className="text-accent-cyan font-semibold truncate">▲ {home}</span>
        <span className="text-accent-amber font-semibold truncate text-right">▼ {away}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44" preserveAspectRatio="none" role="img" aria-label="Match momentum chart">
        <defs>
          <linearGradient id="mom-home" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#00F5FF" stopOpacity="0.55" />
            <stop offset="50%" stopColor="#00F5FF" stopOpacity="0.05" />
            <stop offset="50%" stopColor="#FFB800" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#FFB800" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        {[15, 30, 60, 75].map((m) => <line key={m} x1={x(m)} x2={x(m)} y1="0" y2={H} stroke="rgba(255,255,255,0.05)" />)}
        <line x1={x(45)} x2={x(45)} y1="0" y2={H} stroke="rgba(255,255,255,0.25)" strokeDasharray="4 4" />
        <line x1="0" x2={W} y1={mid} y2={mid} stroke="rgba(255,255,255,0.2)" />
        <path d={area} fill="url(#mom-home)" />
        <path d={line} fill="none" stroke="rgba(232,234,237,0.7)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {markers.map((mk, i) => {
          const cx = x(Math.min(mk.minute, total));
          const cy = mk.isHome === false ? H - 10 : 10;
          const color = mk.kind === 'goal' ? '#10B981' : mk.kind === 'red' ? '#EF4444' : '#FFB800';
          return (
            <g key={i}>
              <line x1={cx} x2={cx} y1={mid} y2={cy} stroke={color} strokeOpacity="0.6" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
              {mk.kind === 'goal'
                ? <circle cx={cx} cy={cy} r="6" fill={color} />
                : <rect x={cx - 3} y={cy - 5} width="6" height="9" rx="1" fill={color} />}
            </g>
          );
        })}
      </svg>
      <div className="flex justify-between text-[10px] text-text-muted mt-1">
        <span>0&apos;</span><span>15&apos;</span><span>30&apos;</span><span>HT</span><span>60&apos;</span><span>75&apos;</span><span>90&apos;</span>
      </div>
      <p className="mt-2 text-[11px] text-text-muted">Above the line {home} is attacking, below it {away}. The further from the line, the stronger. ● goal · ▮ card.</p>
      <PhaseBars values={values} home={home} away={away} />
    </div>
  );
}

/** "Right now" in words: who is pushing in the last 10 minutes and how hard. */
function PressureNow({ p, home, away, label }: { p: number; home: string; away: string; label: string }) {
  const a = Math.abs(p);
  const level = a >= 40 ? 'strong' : a >= 20 ? 'clear' : a >= 8 ? 'slight' : null;
  const team = p >= 0 ? home : away;
  const pct = Math.round(50 + Math.max(-50, Math.min(50, p / 2)));
  return (
    <div className="mb-3 rounded-xl bg-white/[0.04] p-3">
      <p className="text-sm">
        <span className="text-text-muted">{label}&apos;: </span>
        {level
          ? <><b className={p >= 0 ? 'text-accent-cyan' : 'text-accent-amber'}>{team}</b> {level === 'strong' ? 'dominating' : level === 'clear' ? 'on top' : 'slightly on top'}</>
          : <b>Even, nobody is pushing</b>}
      </p>
      <div className="mt-2 flex h-2 rounded-full overflow-hidden bg-accent-amber/70" aria-hidden>
        <div className="bg-accent-cyan" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-text-muted"><span>{home} {pct}%</span><span>{100 - pct}% {away}</span></div>
    </div>
  );
}

/** Who was on top in each 15-minute part of the game. */
function PhaseBars({ values, home, away }: { values: number[]; home: string; away: string }) {
  const parts = Array.from({ length: 6 }, (_, b) => {
    const slice = values.slice(b * 15, b === 5 ? undefined : b * 15 + 15);
    const h = slice.reduce((t, v) => t + Math.max(v, 0), 0);
    const a = slice.reduce((t, v) => t + Math.max(-v, 0), 0);
    return { label: `${b * 15}–${b === 5 ? '90+' : b * 15 + 15}'`, h, a, played: slice.length > 0 };
  });
  if (!parts.some((x) => x.h + x.a > 0)) return null;
  return (
    <div className="mt-4">
      <p className="text-xs text-text-muted mb-2">Who was on top, every 15 minutes</p>
      <div className="space-y-1.5">
        {parts.map((x) => {
          const sum = x.h + x.a;
          const pct = sum > 0 ? Math.round((x.h / sum) * 100) : 50;
          return (
            <div key={x.label} className="flex items-center gap-2 text-[11px]">
              <span className="w-12 shrink-0 text-text-muted tabular-nums">{x.label}</span>
              {x.played && sum > 0 ? (
                <>
                  <span className="w-8 text-right tabular-nums text-accent-cyan">{pct}%</span>
                  <div className="flex-1 flex h-2.5 rounded-full overflow-hidden bg-accent-amber/70">
                    <div className="bg-accent-cyan" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-8 tabular-nums text-accent-amber">{100 - pct}%</span>
                </>
              ) : (
                <span className="flex-1 text-text-muted">{x.played ? 'even' : 'not played yet'}</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[10px] text-text-muted"><span className="text-accent-cyan">■ {home}</span> · <span className="text-accent-amber">■ {away}</span></p>
    </div>
  );
}

/** Expected goals over time, explained in plain words, with goals marked on each line. */
export function XgChart({ points, home, away, score, goals = [] }: {
  points: { m: number; home: number; away: number }[]; home: string; away: string;
  score: [number, number] | null; goals?: { minute: number; isHome: boolean | null }[];
}) {
  if (!points.length) return null;
  const W = 600, H = 150, top = 8;
  const last = points[points.length - 1];
  const maxM = Math.max(90, ...points.map((p) => p.m));
  const maxX = Math.max(1, Math.ceil(Math.max(last.home, last.away, ...points.map((p) => Math.max(p.home, p.away)))));
  const x = (m: number) => (m / maxM) * W;
  const y = (v: number) => H - (v / maxX) * (H - top);
  const path = (key: 'home' | 'away') => `M0,${H} ` + points.map((p) => `L${x(p.m).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  const at = (m: number, key: 'home' | 'away') => { let v = 0; for (const p of points) { if (p.m > m) break; v = p[key]; } return v; };
  const verdict = (xg: number, g: number | undefined) =>
    g === undefined ? '' : g - xg >= 0.8 ? 'scoring more than the chances' : xg - g >= 0.8 ? 'unlucky / wasteful so far' : 'goals match the chances';
  const row = (name: string, xg: number, g: number | undefined, cls: string) => (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className={`truncate font-semibold ${cls}`}>{name}</span>
      <span className="shrink-0 tabular-nums"><b>{xg.toFixed(2)}</b> xG{g !== undefined && <span className="text-text-muted"> · {g} scored</span>}</span>
    </div>
  );
  return (
    <div>
      <p className="text-xs text-text-muted mb-1">Chance quality (xG = expected goals)</p>
      <p className="text-[11px] text-text-muted mb-2">How many goals the chances so far were worth. 1.00 xG ≈ one goal expected.</p>
      <div className="space-y-1 mb-2">
        {row(home, last.home, score?.[0], 'text-accent-cyan')}
        {row(away, last.away, score?.[1], 'text-accent-amber')}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32" preserveAspectRatio="none" role="img" aria-label="Expected goals over time">
        {Array.from({ length: maxX }, (_, i) => i + 1).map((v) => (
          <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
        ))}
        <line x1={x(45)} x2={x(45)} y1="0" y2={H} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
        <path d={path('home')} fill="none" className="stroke-accent-cyan" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        <path d={path('away')} fill="none" className="stroke-accent-amber" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {goals.filter((g) => g.isHome !== null).map((g, i) => {
          const key = g.isHome ? 'home' : 'away';
          return <circle key={i} cx={x(Math.min(g.minute, maxM))} cy={y(at(g.minute, key))} r="5" fill="#10B981" stroke="#0b0f24" strokeWidth="1.5" />;
        })}
      </svg>
      <div className="flex justify-between text-[10px] text-text-muted mt-1">
        <span>0&apos;</span><span>HT</span><span>{maxM}&apos;</span>
      </div>
      <p className="mt-2 text-[11px] text-text-muted">
        Dashed lines = 1, 2, 3 xG. ● = goal. {score && <>{home}: {verdict(last.home, score[0])}. {away}: {verdict(last.away, score[1])}.</>}
      </p>
    </div>
  );
}
