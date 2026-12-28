'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import {
  ODDS_LABELS, PREDICTION_LABELS, RECOMMEND_LABELS, STAT_KEYS, STAT_LABELS,
  type Conditions, type Range, type StatKey,
} from '@/lib/filters/normalize';
import { FORM_FIELDS, type FormKey } from '@/lib/form';
import { loadFilters } from '@/lib/rules-cache';

// Edits a canonical conditions object (see lib/filters/normalize.ts).

const parse = (v: string): number | undefined => {
  if (v.trim() === '') return undefined;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
};

function setRange(obj: Conditions, path: string[], bound: 'min' | 'max', value: number | undefined): Conditions {
  const next = structuredClone(obj);
  let node: any = next;
  for (const p of path.slice(0, -1)) node = node[p] ??= {};
  const last = path[path.length - 1];
  const r: Range = { ...(node[last] ?? {}) };
  delete r.exact;
  if (value === undefined) delete r[bound];
  else r[bound] = value;
  if (r.min === undefined && r.max === undefined) delete node[last];
  else node[last] = r;
  // prune empty parents
  const prune = (o: any, keys: string[]) => {
    if (!keys.length) return;
    const [k, ...rest] = keys;
    if (o[k] && typeof o[k] === 'object') {
      prune(o[k], rest);
      if (!Object.keys(o[k]).length) delete o[k];
    }
  };
  prune(next, path.slice(0, -1));
  return next;
}

function NumInput({ value, onChange, placeholder, step = 1, label }: { value?: number; onChange: (v?: number) => void; placeholder: string; step?: number; label: string }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      value={value ?? ''}
      onChange={(e) => onChange(parse(e.target.value))}
      placeholder={placeholder}
      aria-label={label}
      className="input-field !py-1.5 !px-2 text-sm text-center tabular-nums w-full min-w-0"
    />
  );
}

function RangeInputs({ range, onChange, step, label }: { range?: Range; onChange: (b: 'min' | 'max', v?: number) => void; step?: number; label: string }) {
  return (
    <div className="grid grid-cols-2 gap-1">
      <NumInput value={range?.min} onChange={(v) => onChange('min', v)} placeholder="min" step={step} label={`${label} minimum`} />
      <NumInput value={range?.max} onChange={(v) => onChange('max', v)} placeholder="max" step={step} label={`${label} maximum`} />
    </div>
  );
}

function Section({ title, hint, count, children, defaultOpen }: { title: string; hint?: string; count: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen ?? count > 0);
  return (
    <section className="glass-card !p-0 overflow-hidden">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between px-4 py-3 text-left">
        <span>
          <span className="font-semibold">{title}</span>
          {count > 0 && <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-accent-cyan/15 text-accent-cyan">{count}</span>}
          {hint && <span className="block text-xs text-text-muted mt-0.5">{hint}</span>}
        </span>
        <ChevronDown className={`w-4 h-4 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </section>
  );
}

type League = { id: number; name: string; country: string };
let leagueCache: Promise<League[]> | null = null;
const loadLeagues = () =>
  (leagueCache ??= fetch('/api/leagues')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d) => d.leagues as League[])
    .catch((e) => { leagueCache = null; throw e; }));

function LeaguePicker({ value, onChange }: { value?: { include?: number[]; exclude?: number[] }; onChange: (v?: { include?: number[]; exclude?: number[] }) => void }) {
  const [list, setList] = useState<League[] | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => { loadLeagues().then(setList, () => setError(true)); }, []);
  const byId = useMemo(() => new Map((list ?? []).map((l) => [l.id, l])), [list]);
  const include = value?.include ?? [];
  const exclude = value?.exclude ?? [];
  const label = (id: number) => { const l = byId.get(id); return l ? `${l.name}${l.country ? ` · ${l.country}` : ''}` : `League ${id}`; };
  const set = (inc: number[], exc: number[]) => onChange(inc.length || exc.length ? { ...(inc.length ? { include: inc } : {}), ...(exc.length ? { exclude: exc } : {}) } : undefined);
  const add = (id: number, mode: 'include' | 'exclude') =>
    mode === 'include' ? set([...include.filter((x) => x !== id), id], exclude.filter((x) => x !== id)) : set(include.filter((x) => x !== id), [...exclude.filter((x) => x !== id), id]);
  const term = q.trim().toLowerCase();
  const results = term && list ? list.filter((l) => `${l.name} ${l.country}`.toLowerCase().includes(term)).slice(0, 25) : [];

  const chips = (ids: number[], mode: 'include' | 'exclude') => ids.map((id) => (
    <span key={id} className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full ${mode === 'include' ? 'bg-accent-green/15 text-accent-green' : 'bg-accent-red/15 text-accent-red'}`}>
      {label(id)}
      <button type="button" aria-label={`Remove ${label(id)}`} onClick={() => (mode === 'include' ? set(include.filter((x) => x !== id), exclude) : set(include, exclude.filter((x) => x !== id)))}>
        <X className="w-3 h-3" />
      </button>
    </span>
  ));

  return (
    <div className="space-y-3">
      {include.length > 0 && (<div><p className="text-xs text-text-muted mb-1">Only these leagues</p><div className="flex flex-wrap gap-1.5">{chips(include, 'include')}</div></div>)}
      {exclude.length > 0 && (<div><p className="text-xs text-text-muted mb-1">Never these leagues</p><div className="flex flex-wrap gap-1.5">{chips(exclude, 'exclude')}</div></div>)}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={error ? 'League list not available right now' : list ? 'Search a league or country…' : 'Loading leagues…'} disabled={!list} aria-label="Search leagues" className="input-field !py-1.5 text-sm w-full" />
      {results.length > 0 && (
        <ul className="max-h-60 overflow-y-auto divide-y divide-white/5 rounded-lg border border-white/10">
          {results.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">{l.name}<span className="text-text-muted"> · {l.country}</span></span>
              <span className="flex gap-1 shrink-0">
                <button type="button" onClick={() => add(l.id, 'include')} className={`chip ${include.includes(l.id) ? 'chip-on' : ''}`}>Only</button>
                <button type="button" onClick={() => add(l.id, 'exclude')} className={`chip ${exclude.includes(l.id) ? 'chip-on' : ''}`}>Exclude</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ConditionEditor({ value, onChange }: { value: Conditions; onChange: (c: Conditions) => void }) {
  const c = value;
  const statCount = STAT_KEYS.filter((k) => c[k]).length;
  const scoreCount = c.score ? Object.keys(c.score).length : 0;
  const update = (path: string[], b: 'min' | 'max', v?: number) => onChange(setRange(c, path, b, v));
  const setOutcome = (patch: Record<string, unknown>) => {
    const next = structuredClone(c);
    const o: Record<string, unknown> = { ...(next.outcome ?? {}), ...patch };
    Object.keys(o).forEach((k) => o[k] === undefined && delete o[k]);
    const keys = Object.keys(o).filter((k) => k !== 'at');
    if (keys.length) next.outcome = o; else delete next.outcome;
    onChange(next);
  };

  const setExact = (side: 'home' | 'away', v?: number) => {
    const next = structuredClone(c);
    next.score ??= {};
    const ex = { home: next.score.exact?.home, away: next.score.exact?.away, [side]: v };
    if (ex.home === undefined && ex.away === undefined) delete next.score.exact;
    else next.score.exact = { home: ex.home ?? 0, away: ex.away ?? 0 };
    if (!Object.keys(next.score).length) delete next.score;
    onChange(next);
  };

  const setFlag = (group: 'ml_predictions', key: string, v: boolean | string | undefined) => {
    const next = structuredClone(c);
    next[group] ??= {};
    if (v === undefined || v === false || v === '') delete next[group][key];
    else next[group][key] = v;
    if (!Object.keys(next[group]).length) delete next[group];
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <Section title="Minute window" hint="When in the match the filter may fire" count={c.match_time ? 1 : 0} defaultOpen>
        <div className="grid grid-cols-2 gap-2 max-w-xs">
          <label className="text-xs text-text-muted">From minute
            <NumInput value={c.match_time?.min} onChange={(v) => update(['match_time'], 'min', v)} placeholder="0" label="From minute" />
          </label>
          <label className="text-xs text-text-muted">To minute
            <NumInput value={c.match_time?.max} onChange={(v) => update(['match_time'], 'max', v)} placeholder="90" label="To minute" />
          </label>
        </div>
      </Section>

      <Section title="Pre-match alert" hint="Alert before kick-off instead of during the match. Use with Team form, odds or model conditions" count={c.prematch ? 1 : 0}>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!c.prematch}
            onChange={(e) => {
              const next = structuredClone(c);
              if (e.target.checked) next.prematch = { minutes_before: 120 };
              else delete next.prematch;
              onChange(next);
            }}
          />
          Send this alert before kick-off
        </label>
        {c.prematch && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <div className="w-24">
              <NumInput
                value={c.prematch.minutes_before}
                onChange={(v) => onChange({ ...structuredClone(c), prematch: { minutes_before: v ?? 120 } })}
                placeholder="120"
                label="Minutes before kick-off"
              />
            </div>
            <span className="text-text-muted">minutes before kick-off (15–720)</span>
          </div>
        )}
        <p className="text-xs text-text-muted mt-2">Live-only conditions (minute, score, corners, shots…) can&apos;t match before kick-off; leave them empty in a pre-match filter.</p>
      </Section>

      <Section title="Team form — last 10 games" hint="How many of each team's last 10 matches had this (all competitions)" count={c.form ? Object.keys(c.form).length : 0}>
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_5rem_5rem] gap-2 text-[11px] text-text-muted"><span /><span>Home team</span><span>Away team</span></div>
          {(Object.keys(FORM_FIELDS) as FormKey[]).map((k) => (
            <div key={k} className="grid grid-cols-[1fr_5rem_5rem] gap-2 items-center">
              <span className="text-sm text-text-secondary">{FORM_FIELDS[k].label}</span>
              <NumInput value={c.form?.[k]?.home?.min} onChange={(v) => update(['form', k, 'home'], 'min', v)} placeholder="min" label={`Home ${FORM_FIELDS[k].label} at least`} />
              <NumInput value={c.form?.[k]?.away?.min} onChange={(v) => update(['form', k, 'away'], 'min', v)} placeholder="min" label={`Away ${FORM_FIELDS[k].label} at least`} />
            </div>
          ))}
          <p className="text-xs text-text-muted">Example: Both teams scored, home 8 and away 8 = both sides saw BTTS in at least 8 of their last 10.</p>
        </div>
      </Section>

      <Section title="How picks are judged" hint="What counts as a win once the match ends. Nothing set = your rule (before 50': 2+ more goals, after: 1+)" count={c.outcome ? 1 : 0}>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {([['', 'Any result'], ['H', 'Home win'], ['D', 'Draw'], ['A', 'Away win']] as const).map(([v, label]) => (
              <button key={label} type="button" onClick={() => setOutcome({ result: v || undefined })}
                className={`chip ${(c.outcome?.result ?? '') === v ? 'chip-on' : ''}`}>{label}</button>
            ))}
            <button type="button" onClick={() => setOutcome({ btts: c.outcome?.btts ? undefined : true })}
              className={`chip ${c.outcome?.btts ? 'chip-on' : ''}`}>Both teams score</button>
            {([['win', 'Leader wins'], ['not_lose', "Leader doesn't lose"]] as const).map(([v, label]) => (
              <button key={v} type="button" onClick={() => setOutcome({ leader: c.outcome?.leader === v ? undefined : v })}
                className={`chip ${c.outcome?.leader === v ? 'chip-on' : ''}`}>{label}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 max-w-xs">
            <NumInput value={c.outcome?.final_goals?.min} onChange={(v) => update(['outcome', 'final_goals'], 'min', v)} placeholder="total at least" label="Total goals at least" />
            <NumInput value={c.outcome?.final_goals?.max} onChange={(v) => update(['outcome', 'final_goals'], 'max', v)} placeholder="total at most" label="Total goals at most" />
            <NumInput value={c.outcome?.goals_after?.min} onChange={(v) => update(['outcome', 'goals_after'], 'min', v)} placeholder="more at least" label="At least this many more goals" />
            <NumInput value={c.outcome?.goals_after?.max} onChange={(v) => update(['outcome', 'goals_after'], 'max', v)} placeholder="more at most" label="At most this many more goals" />
          </div>
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input type="checkbox" checked={c.outcome?.at === 'ht'} onChange={(e) => setOutcome({ at: e.target.checked ? 'ht' : undefined })} />
            Judge on the half-time score (for 1st-half filters)
          </label>
          <p className="text-xs text-text-muted">Examples: Draw filter → Draw. Over 2.5 → total at least 3. Asian -1 → more at most 1. BTTS → Both teams score. Leader at HT holds on → Leader doesn&apos;t lose.</p>
          <label className="flex items-start gap-2 text-sm text-text-secondary pt-1">
            <input type="checkbox" className="mt-1" checked={c.value_check === true}
              onChange={(e) => { const next = structuredClone(c); if (e.target.checked) next.value_check = true; else delete next.value_check; onChange(next); }} />
            <span>
              Only send Telegram when the live odds are worth it
              <span className="block text-xs text-text-muted">Uses this filter&apos;s win rate: 67% needs odds of 1.60+. The pick is still saved either way.</span>
            </span>
          </label>
        </div>
      </Section>

      <Section title="Filter agreement" hint="Fire only when this many of your other filters hit the same match" count={c.consensus ? 1 : 0}>
        <div className="flex items-center gap-3">
          <div className="w-24">
            <NumInput
              value={c.consensus?.min}
              onChange={(v) => {
                const next = structuredClone(c);
                if (v && v >= 2) next.consensus = { ...(c.consensus?.filters?.length ? { filters: c.consensus.filters } : {}), min: Math.round(v) };
                else delete next.consensus;
                onChange(next);
              }}
              placeholder="e.g. 3"
              label="Minimum number of agreeing filters"
            />
          </div>
          <p className="text-xs text-text-muted">Agreement within 10 minutes. Best in your history: 3 of your 6 strongest filters agreeing (50&apos;–74&apos;) got another goal 76% of the time.</p>
        </div>
        {c.consensus && <AgreementPicker value={c.consensus.filters ?? []} onChange={(filters) => {
          const next = structuredClone(c);
          next.consensus = { min: c.consensus!.min, ...(filters.length ? { filters } : {}) };
          onChange(next);
        }} />}
      </Section>

      <Section title="Leagues" hint="Fire only in chosen leagues, or never in some" count={(c.leagues?.include?.length ?? 0) + (c.leagues?.exclude?.length ?? 0)}>
        <LeaguePicker
          value={c.leagues}
          onChange={(v) => { const next = structuredClone(c); if (v) next.leagues = v; else delete next.leagues; onChange(next); }}
        />
      </Section>

      <Section title="Score" hint="Goals, difference or an exact score" count={scoreCount}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {([['total_goals', 'Total goals'], ['home', 'Home goals'], ['away', 'Away goals'], ['difference', 'Goal difference']] as const).map(([k, label]) => (
            <label key={k} className="text-xs text-text-muted space-y-1">
              <span>{label}</span>
              <RangeInputs range={c.score?.[k]} onChange={(b, v) => update(['score', k], b, v)} label={label} />
            </label>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2 text-xs text-text-muted">
          <span>Exact score</span>
          <div className="w-14"><NumInput value={c.score?.exact?.home} onChange={(v) => setExact('home', v)} placeholder="H" label="Exact home goals" /></div>
          <span>-</span>
          <div className="w-14"><NumInput value={c.score?.exact?.away} onChange={(v) => setExact('away', v)} placeholder="A" label="Exact away goals" /></div>
          {c.score?.exact && (
            <button type="button" onClick={() => {
                const n = structuredClone(c);
                if (n.score) delete n.score.exact;
                if (n.score && !Object.keys(n.score).length) delete n.score;
                onChange(n);
              }} className="p-1 text-text-muted hover:text-accent-red" aria-label="Clear exact score">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </Section>

      <Section title="Live statistics" hint="Leave empty what you don't need. Home / away / match total." count={statCount} defaultOpen={statCount > 0}>
        <div className="hidden sm:grid grid-cols-[10rem_1fr_1fr_1fr] gap-2 text-[11px] uppercase tracking-wide text-text-muted mb-1">
          <span />
          <span className="text-center text-accent-cyan">Home</span>
          <span className="text-center text-accent-amber">Away</span>
          <span className="text-center">Total</span>
        </div>
        <div className="space-y-2">
          {STAT_KEYS.map((k: StatKey) => {
            const step = k === 'xg' ? 0.1 : 1;
            const active = !!c[k];
            return (
              <div key={k} className={`grid grid-cols-3 sm:grid-cols-[10rem_1fr_1fr_1fr] gap-2 items-center rounded-lg p-1.5 ${active ? 'bg-accent-cyan/5' : ''}`}>
                <span className={`col-span-3 sm:col-span-1 text-sm ${active ? 'text-text-primary font-medium' : 'text-text-secondary'}`}>
                  {STAT_LABELS[k]}
                  {k === 'dangerous_attacks' && <span className="block text-[10px] text-text-muted">final-third entries</span>}
                  {k === 'substitutions' && <span className="block text-[10px] text-text-muted">checked by the server scanner</span>}
                </span>
                {(['home', 'away', 'total'] as const).map((side) => (
                  <div key={side}>
                    <span className={`sm:hidden block text-[10px] mb-0.5 ${side === 'home' ? 'text-accent-cyan' : side === 'away' ? 'text-accent-amber' : 'text-text-muted'}`}>{side}</span>
                    <RangeInputs range={c[k]?.[side]} onChange={(b, v) => update([k, side], b, v)} step={step} label={`${STAT_LABELS[k]} ${side}`} />
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Possession & pressure" hint="Pressure = average momentum of the last 10 minutes (0–100)" count={(c.possession ? 1 : 0) + (c.pressure ? 1 : 0)}>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <label className="text-xs text-text-muted space-y-1"><span>Home possession %</span>
            <RangeInputs range={c.possession?.home} onChange={(b, v) => update(['possession', 'home'], b, v)} label="Home possession" />
          </label>
          <label className="text-xs text-text-muted space-y-1"><span>Away possession %</span>
            <RangeInputs range={c.possession?.away} onChange={(b, v) => update(['possession', 'away'], b, v)} label="Away possession" />
          </label>
          <label className="text-xs text-text-muted space-y-1"><span>Dominant side %</span>
            <RangeInputs range={c.possession?.top} onChange={(b, v) => update(['possession', 'top'], b, v)} label="Dominant possession" />
          </label>
          <label className="text-xs text-text-muted space-y-1"><span>Home pressure</span>
            <RangeInputs range={c.pressure?.home} onChange={(b, v) => update(['pressure', 'home'], b, v)} label="Home pressure" />
          </label>
          <label className="text-xs text-text-muted space-y-1"><span>Away pressure</span>
            <RangeInputs range={c.pressure?.away} onChange={(b, v) => update(['pressure', 'away'], b, v)} label="Away pressure" />
          </label>
        </div>
      </Section>

      <Section title="Bookmaker odds" hint="Consensus decimal odds" count={(c.pre_match_odds ? Object.keys(c.pre_match_odds).length : 0) + (c.odds ? 1 : 0)}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Object.entries(ODDS_LABELS).map(([k, label]) => (
            <label key={k} className="text-xs text-text-muted space-y-1"><span>{label}</span>
              <RangeInputs range={c.pre_match_odds?.[k]} onChange={(b, v) => update(['pre_match_odds', k], b, v)} step={0.01} label={`${label} odds`} />
            </label>
          ))}
          <label className="text-xs text-text-muted space-y-1"><span>Favourite (lowest win odds)</span>
            <RangeInputs range={c.odds} onChange={(b, v) => update(['odds'], b, v)} step={0.01} label="Favourite odds" />
          </label>
        </div>
      </Section>

      <Section title="Model prediction" hint="Pre-match probabilities from the data provider's model" count={c.ml_predictions ? Object.keys(c.ml_predictions).length : 0}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Object.entries(PREDICTION_LABELS).map(([k, label]) => (
            <label key={k} className="text-xs text-text-muted space-y-1"><span>{label}</span>
              <RangeInputs range={c.ml_predictions?.[k]} onChange={(b, v) => update(['ml_predictions', k], b, v)} step={k.startsWith('odds') ? 0.01 : 1} label={label} />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2 text-text-secondary">Predicted result
            <select
              value={c.ml_predictions?.predicted_result ?? ''}
              onChange={(e) => setFlag('ml_predictions', 'predicted_result', e.target.value || undefined)}
              className="input-field !py-1 !w-auto text-sm"
            >
              <option value="">any</option>
              <option value="H">Home win</option>
              <option value="D">Draw</option>
              <option value="A">Away win</option>
            </select>
          </label>
          {Object.entries(RECOMMEND_LABELS).map(([k, label]) => (
            <label key={k} className="chip cursor-pointer">
              <input type="checkbox" checked={!!c.ml_predictions?.[k]} onChange={(e) => setFlag('ml_predictions', k, e.target.checked)} className="accent-accent-cyan" />
              Recommends {label}
            </label>
          ))}
        </div>
      </Section>
    </div>
  );
}

/** Which of your filters count towards "Filter agreement". None ticked = all of them. */
function AgreementPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const [filters, setFilters] = useState<{ id: string; name: string; on: boolean }[]>([]);
  useEffect(() => {
    let alive = true;
    loadFilters().then((list) => {
      if (!alive) return;
      setFilters(list
        .filter((f) => !(f.conditions as any)?.consensus && !(f.conditions as any)?.prematch)
        .map((f) => ({ id: String(f.id), name: f.name, on: f.is_active !== false }))
        .sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name)));
    });
    return () => { alive = false; };
  }, []);
  const chosen = new Set(value);
  const toggle = (id: string) => onChange(chosen.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-text-muted">
        {value.length ? `Counting only ${value.length} chosen filter${value.length === 1 ? '' : 's'}.` : 'Counting all your filters. Tick some to count only those.'}
        {value.length > 0 && <button type="button" onClick={() => onChange([])} className="ml-2 text-accent-cyan hover:underline">Clear</button>}
      </p>
      <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
        {filters.map((f) => (
          <button key={f.id} type="button" onClick={() => toggle(f.id)}
            className={`chip text-xs ${chosen.has(f.id) ? 'chip-on' : ''} ${f.on ? '' : 'opacity-50'}`}
            title={f.on ? f.name : `${f.name} (off: it can't agree while switched off)`}>
            {f.name}
          </button>
        ))}
      </div>
    </div>
  );
}
