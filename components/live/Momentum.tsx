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
export function MomentumChart({ values, home, away, markers = [], pressure }: {
  values: number[] | null; home: string; away: string; markers?: MomentumMarker[]; pressure?: number | null;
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
      <div className="flex justify-between items-end text-xs mb-1 gap-2">
        <span className="text-accent-cyan font-semibold truncate">▲ {home}</span>
        {p !== null && (
          <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${p >= 0 ? 'bg-accent-cyan/15 text-accent-cyan' : 'bg-accent-amber/15 text-accent-amber'}`}>
            Last 10&apos;: {p >= 0 ? home : away} {Math.abs(p)}
          </span>
        )}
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
      <p className="mt-2 text-[11px] text-text-muted">Above the line the home team is pushing, below it the away team. ● goal · ▮ card.</p>
    </div>
  );
}
