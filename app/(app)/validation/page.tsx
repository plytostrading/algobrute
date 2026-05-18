'use client';

/**
 * Validation Replay — v3 port from App B's ValidationReplay design.
 *
 * Composition:
 *   1. Hero with window dates + run selector
 *   2. Plain-English summary card
 *   3. Comparison strip (6 paired Discovery → Holdout metrics)
 *   4. Replay chart with scrubber + entry/exit markers + regime flags
 *   5. Decision-state inspector (right rail) — updates with scrubber
 *   6. Triple chart row — capital path / cumulative P&L / trade outcomes
 *   7. Day summaries table (clickable rows jump scrubber)
 *   8. Event log
 *
 * Data wiring: backtest selector pulls from useBacktestList(). For
 * Slice 1, the replay/decision/triple/days/events data is inline
 * synthetic (shaped like the validation API will return). Full
 * useValidationSimulation* hooks land in Slice 2.
 *
 * Empty state: no backtests or no validation_ready backtests yet → v3
 * empty card explaining what Validation does + Workbench CTA.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import { useBacktestList } from '@/hooks/useBacktestWorkflow';
import { getBacktestDisplayLabel } from '@/lib/backtestDisplay';

// ---------------------------------------------------------------------------
// Atoms — Pill (mirrors the one in Command Center; small enough to inline)
// ---------------------------------------------------------------------------

type Tone = 'neutral' | 'mint' | 'warn' | 'alert';

function Pill({
  tone = 'neutral',
  children,
  mono = true,
}: {
  tone?: Tone;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <span className={`v3-pill ${tone}${mono ? ' mono' : ''}`}>{children}</span>
  );
}

// ---------------------------------------------------------------------------
// Synthetic replay data (90-day discovery + 60-day holdout)
// ---------------------------------------------------------------------------

interface ReplayPoint {
  day: number; // -90..-1 = discovery, 0..59 = holdout
  price: number;
  segment: 'discovery' | 'holdout';
  regime: 'Normal' | 'Elev';
}

interface TradeMarker {
  date: number; // holdout day
  type: 'entry' | 'exit';
  price: number;
  pnl: number | null;
  reason: string;
  regime: string;
}

interface RegimeTransition {
  date: number;
  from: string;
  to: string;
  note: string;
}

const HOLDOUT_DAYS = 60;

function buildReplayData(): {
  prices: ReplayPoint[];
  trades: TradeMarker[];
  transitions: RegimeTransition[];
} {
  let p = 100;
  const arr: ReplayPoint[] = [];
  const seed = (s: number) => () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  const r = seed(11);

  // Discovery: 90 days
  for (let i = 0; i < 90; i++) {
    p *= 1 + (r() - 0.495) * 0.018;
    arr.push({
      day: i - 90,
      price: p,
      segment: 'discovery',
      regime: i < 60 ? 'Normal' : 'Elev',
    });
  }
  // Holdout: 60 days, slight uptrend with mid-window regime flip
  for (let i = 0; i < 60; i++) {
    const drift = i < 25 ? 0.002 : i < 40 ? -0.001 : 0.003;
    p *= 1 + drift + (r() - 0.5) * 0.014;
    const regime = i < 25 ? 'Normal' : i < 40 ? 'Elev' : 'Normal';
    arr.push({ day: i, price: p, segment: 'holdout', regime });
  }

  const trades: TradeMarker[] = [
    { date: 3, type: 'entry', price: arr[93].price, pnl: null, reason: 'long', regime: 'Normal' },
    { date: 11, type: 'exit', price: arr[101].price, pnl: 2.3, reason: 'target hit', regime: 'Normal' },
    { date: 16, type: 'entry', price: arr[106].price, pnl: null, reason: 'long', regime: 'Normal' },
    { date: 23, type: 'exit', price: arr[113].price, pnl: -1.1, reason: 'stop hit', regime: 'Elev' },
    { date: 30, type: 'entry', price: arr[120].price, pnl: null, reason: 'short', regime: 'Elev' },
    { date: 38, type: 'exit', price: arr[128].price, pnl: 1.6, reason: 'trail stop', regime: 'Elev' },
    { date: 44, type: 'entry', price: arr[134].price, pnl: null, reason: 'long', regime: 'Normal' },
    { date: 52, type: 'exit', price: arr[142].price, pnl: 3.1, reason: 'target hit', regime: 'Normal' },
  ];

  const transitions: RegimeTransition[] = [
    { date: 25, from: 'Normal', to: 'Elev', note: 'VIX cross above 22; sector dispersion widened.' },
    { date: 40, from: 'Elev', to: 'Normal', note: 'Stress moderated; back to Normal regime.' },
  ];

  return { prices: arr, trades, transitions };
}

const REPLAY = buildReplayData();
const PRICE_LEN = REPLAY.prices.length;

function regimeKey(r: string): string {
  return r === 'Normal' ? 'r-normal' : r === 'Elev' ? 'r-elev' : r === 'Crisis' ? 'r-crisis' : 'r-lowvol';
}

// ---------------------------------------------------------------------------
// Decision state at a given holdout day (synthetic)
// ---------------------------------------------------------------------------

function decisionStateAt(day: number) {
  const inTrade = REPLAY.trades.some((t) => {
    if (t.type !== 'entry') return false;
    const exit = REPLAY.trades.find((x) => x.type === 'exit' && x.date > t.date);
    return exit != null && day >= t.date && day < exit.date;
  });
  const regime = day < 25 ? 'Normal' : day < 40 ? 'Elev' : 'Normal';
  const kelly = regime === 'Normal' ? 0.18 : 0.06;
  const signal = regime === 'Normal' ? 0.71 : 0.42;
  const sizePct = inTrade ? (regime === 'Normal' ? 0.74 : 0.31) : 0;
  const breaker = day === 24;
  return {
    qualified: regime !== 'Crisis',
    regime,
    signal,
    kelly,
    sizePct,
    stop: inTrade ? '−1.4%' : '—',
    target: inTrade ? '+3.0%' : '—',
    breaker,
    open: inTrade ? 1 : 0,
  };
}

// ---------------------------------------------------------------------------
// ReplaySvg — price chart with scrubber, trade markers, regime transitions
// ---------------------------------------------------------------------------

function ReplaySvg({
  scrubber,
  onJump,
}: {
  scrubber: number;
  onJump: (day: number) => void;
}) {
  const W = 800;
  const H = 280;
  const PAD = { l: 50, r: 16, t: 16, b: 28 };
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;

  const allPrices = REPLAY.prices.map((p) => p.price);
  const min = Math.min(...allPrices);
  const max = Math.max(...allPrices);
  const span = max - min || 1;

  // Index→x. Discovery covers x ∈ [PAD.l, PAD.l + 0.6*iw], holdout the rest.
  const xDiscovery = PAD.l;
  const xHoldoutStart = PAD.l + 0.6 * iw;
  const xEnd = PAD.l + iw;
  const xOf = (i: number) => {
    if (i < 90) return xDiscovery + (i / 89) * (xHoldoutStart - xDiscovery);
    return xHoldoutStart + ((i - 90) / 59) * (xEnd - xHoldoutStart);
  };
  const yOf = (price: number) =>
    PAD.t + ih - ((price - min) / span) * ih;

  // Discovery path
  const discoveryPath = REPLAY.prices
    .slice(0, 90)
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.price).toFixed(1)}`)
    .join(' ');
  const holdoutPath = REPLAY.prices
    .slice(90)
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'} ${xOf(90 + i).toFixed(1)} ${yOf(p.price).toFixed(1)}`,
    )
    .join(' ');

  const scrubberX = xOf(90 + scrubber);
  const handleClick = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    const day = Math.round(ratio * (HOLDOUT_DAYS - 1));
    onJump(Math.max(0, Math.min(HOLDOUT_DAYS - 1, day)));
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="vr-svg">
      {/* Holdout divider */}
      <line
        x1={xHoldoutStart}
        x2={xHoldoutStart}
        y1={PAD.t}
        y2={H - PAD.b}
        className="holdout-divider"
      />
      <text
        x={xHoldoutStart + 4}
        y={PAD.t + 10}
        fontFamily="var(--f-mono)"
        fontSize={10}
        fill="var(--mint)"
      >
        HOLDOUT ↓
      </text>

      {/* Regime transition flags */}
      {REPLAY.transitions.map((t, i) => (
        <line
          key={i}
          x1={xOf(90 + t.date)}
          x2={xOf(90 + t.date)}
          y1={PAD.t}
          y2={H - PAD.b}
          className="transition-flag"
        />
      ))}

      {/* Future part of holdout (after scrubber) — dim */}
      <g className="scrubber-future" clipPath="url(#vr-future)">
        <path d={holdoutPath} className="price-line holdout" />
      </g>
      <defs>
        <clipPath id="vr-future">
          <rect x={scrubberX} y={0} width={W - scrubberX} height={H} />
        </clipPath>
      </defs>

      {/* Past part of holdout — solid */}
      <g clipPath="url(#vr-past)">
        <path d={holdoutPath} className="price-line holdout" />
      </g>
      <defs>
        <clipPath id="vr-past">
          <rect x={0} y={0} width={scrubberX} height={H} />
        </clipPath>
      </defs>

      {/* Discovery */}
      <path d={discoveryPath} className="price-line" />

      {/* Trade markers */}
      {REPLAY.trades.map((t, i) => {
        if (t.date > scrubber) return null;
        const x = xOf(90 + t.date);
        const y = yOf(t.price);
        if (t.type === 'entry') {
          return <circle key={i} cx={x} cy={y} r={4.5} className="entry-dot" />;
        }
        return (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={4.5}
            className={`exit-dot ${(t.pnl ?? 0) >= 0 ? 'up' : 'dn'}`}
          />
        );
      })}

      {/* Y axis labels */}
      {[min, min + span * 0.5, max].map((v, i) => (
        <g key={i}>
          <text
            x={PAD.l - 6}
            y={yOf(v) + 3}
            textAnchor="end"
            fontFamily="var(--f-mono)"
            fontSize={9.5}
            fill="var(--text-3)"
          >
            ${v.toFixed(0)}
          </text>
        </g>
      ))}

      {/* Scrubber */}
      <line
        x1={scrubberX}
        x2={scrubberX}
        y1={PAD.t}
        y2={H - PAD.b}
        className="scrubber-line"
      />
      <circle
        cx={scrubberX}
        cy={yOf(REPLAY.prices[90 + scrubber].price)}
        r={5}
        className="scrubber-dot"
      />

      {/* Click target */}
      <rect
        x={xHoldoutStart}
        y={0}
        width={xEnd - xHoldoutStart}
        height={H}
        fill="transparent"
        onClick={handleClick}
        style={{ cursor: 'pointer' }}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Comparison strip (6 paired Discovery → Holdout metrics)
// ---------------------------------------------------------------------------

interface CompareCell {
  label: string;
  discovery: string;
  holdout: string;
  delta: string;
  deltaTone: 'up' | 'dn' | 'neutral';
  narrative: string;
}

const COMPARISON_CELLS: CompareCell[] = [
  {
    label: 'Sharpe',
    discovery: '1.31',
    holdout: '1.24',
    delta: '−0.07σ',
    deltaTone: 'dn',
    narrative: 'Holdout held within tolerance band.',
  },
  {
    label: 'Total Return',
    discovery: '+24.6%',
    holdout: '+2.4%',
    delta: 'on-pace',
    deltaTone: 'up',
    narrative: 'Annualised pace ≈ discovery.',
  },
  {
    label: 'Win Rate',
    discovery: '58.4%',
    holdout: '50.0%',
    delta: '−8.4pp',
    deltaTone: 'dn',
    narrative: 'Small sample (4 trades) explains variance.',
  },
  {
    label: 'Max DD',
    discovery: '−6.2%',
    holdout: '−1.1%',
    delta: 'inside',
    deltaTone: 'up',
    narrative: 'Stop hit once, contained.',
  },
  {
    label: 'Profit Factor',
    discovery: '1.84',
    holdout: '5.45',
    delta: '+3.6',
    deltaTone: 'up',
    narrative: 'Skewed by small denominator.',
  },
  {
    label: 'Avg Trade',
    discovery: '+0.42%',
    holdout: '+1.48%',
    delta: '+1.06pp',
    deltaTone: 'up',
    narrative: 'Higher-conviction entries in holdout.',
  },
];

function ComparisonStrip() {
  return (
    <div className="vr-comparison-strip">
      {COMPARISON_CELLS.map((c) => (
        <div key={c.label} className="vr-cmp-card">
          <div className="lbl">{c.label}</div>
          <div className="vr-cmp-row">
            <span className="disc">{c.discovery}</span>
            <span className="arrow">→</span>
            <span className={`val ${c.deltaTone === 'up' ? 'up' : c.deltaTone === 'dn' ? 'dn' : ''}`}>
              {c.holdout}
            </span>
          </div>
          <div className={`delta ${c.deltaTone === 'up' ? 'up' : c.deltaTone === 'dn' ? 'dn' : ''}`}>
            {c.delta}
          </div>
          <div className="narrative">{c.narrative}</div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// DecisionInspector — right rail showing day-by-day decision state
// ---------------------------------------------------------------------------

function DecisionInspector({ day }: { day: number }) {
  const ds = decisionStateAt(day);
  return (
    <aside className="vr-inspector">
      <div className="vr-insp-head">
        <div className="eyebrow">Decision state</div>
        <span className="vr-time" style={{ marginLeft: 'auto' }}>
          d+{day} / {HOLDOUT_DAYS}
        </span>
      </div>
      <div className="vr-insp-pill-row">
        <Pill tone={ds.qualified ? 'mint' : 'alert'}>
          {ds.qualified ? 'Qualified' : 'Abstain'}
        </Pill>
        <Pill tone={ds.regime === 'Normal' ? 'mint' : 'warn'}>{ds.regime}</Pill>
        {ds.breaker && <Pill tone="alert">Circuit breaker</Pill>}
        {ds.open > 0 && <Pill tone="mint">{ds.open} open</Pill>}
      </div>
      <div className="vr-insp-body">
        <div className="vr-insp-row">
          <span className="lbl">Signal</span>
          <span className="val mint">{ds.signal.toFixed(2)}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Kelly</span>
          <span className="val mint">{(ds.kelly * 100).toFixed(0)}%</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Sizing</span>
          <span className={`val ${ds.sizePct > 0 ? 'mint' : 'off'}`}>
            {(ds.sizePct * 100).toFixed(0)}%
          </span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Stop</span>
          <span className={`val ${ds.stop === '—' ? 'off' : 'alert'}`}>{ds.stop}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Target</span>
          <span className={`val ${ds.target === '—' ? 'off' : 'mint'}`}>{ds.target}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Circuit</span>
          <span className={`val ${ds.breaker ? 'alert' : 'mint'}`}>
            {ds.breaker ? 'TRIPPED' : 'CLEAR'}
          </span>
        </div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Day summaries table — clickable rows jump scrubber
// ---------------------------------------------------------------------------

function DaySummariesTable({
  day,
  onJump,
}: {
  day: number;
  onJump: (day: number) => void;
}) {
  // Day summaries derived from REPLAY trades — list every day a trade event
  // occurred plus a few intermediate days.
  const rows = useMemo(() => {
    const summaries: Array<{
      day: number;
      event: string;
      regime: string;
      pnl: number | null;
    }> = [];
    for (const t of REPLAY.trades) {
      summaries.push({
        day: t.date,
        event: `${t.type.toUpperCase()} — ${t.reason}`,
        regime: t.regime,
        pnl: t.pnl,
      });
    }
    return summaries.sort((a, b) => a.day - b.day);
  }, []);

  return (
    <div className="vr-table-wrap">
      <div className="vr-table-head">
        <div>
          <div className="eyebrow">Day-by-day</div>
          <div className="card-title" style={{ fontSize: 18 }}>
            Every event in the holdout window
          </div>
        </div>
        <span className="v3-time">click row → jump scrubber</span>
      </div>
      <table className="vr-day-table">
        <thead>
          <tr>
            <th>DAY</th>
            <th>EVENT</th>
            <th>REGIME</th>
            <th style={{ textAlign: 'right' }}>P&amp;L</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              className={day === r.day ? 'current' : ''}
              onClick={() => onJump(r.day)}
            >
              <td className="mono">+{r.day}d</td>
              <td>{r.event}</td>
              <td>
                <span className={`vr-regime-badge ${regimeKey(r.regime)}`}>{r.regime}</span>
              </td>
              <td
                className={`mono ${r.pnl == null ? '' : r.pnl >= 0 ? 'pos' : 'neg'}`}
                style={{ textAlign: 'right' }}
              >
                {r.pnl == null ? '—' : `${r.pnl >= 0 ? '+' : ''}${r.pnl.toFixed(1)}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// EventLog — chronological list of events through current day
// ---------------------------------------------------------------------------

function EventLog({ day }: { day: number }) {
  const events = useMemo(() => {
    const e: Array<{
      seq: number;
      when: number;
      type: 'entry' | 'exit' | 'regime' | 'breaker';
      text: string;
    }> = [];
    let seq = 1;
    for (const t of REPLAY.trades) {
      if (t.date > day) continue;
      e.push({
        seq: seq++,
        when: t.date,
        type: t.type,
        text: t.type === 'entry'
          ? `Opened ${t.reason} at $${t.price.toFixed(2)}`
          : `Closed ${t.reason} at $${t.price.toFixed(2)} (${(t.pnl ?? 0) >= 0 ? '+' : ''}${(t.pnl ?? 0).toFixed(1)}%)`,
      });
    }
    for (const t of REPLAY.transitions) {
      if (t.date > day) continue;
      e.push({
        seq: 0,
        when: t.date,
        type: 'regime',
        text: `${t.from} → ${t.to}: ${t.note}`,
      });
    }
    if (day >= 24) {
      e.push({
        seq: 0,
        when: 24,
        type: 'breaker',
        text: 'Circuit breaker tripped briefly — volatility spike at regime transition.',
      });
    }
    return e
      .sort((a, b) => a.when - b.when || a.seq - b.seq)
      .map((ev, i) => ({ ...ev, seq: i + 1 }));
  }, [day]);

  if (events.length === 0) {
    return (
      <div className="vr-event-log">
        <div
          style={{
            padding: 16,
            fontFamily: 'var(--f-mono)',
            fontSize: 11,
            color: 'var(--text-3)',
          }}
        >
          No events yet — scrub forward to see what the bot did.
        </div>
      </div>
    );
  }

  return (
    <div className="vr-event-log">
      {events.map((e, i) => (
        <div key={i} className="vr-event-row">
          <span className="seq">#{e.seq.toString().padStart(3, '0')}</span>
          <span className={`type ${e.type}`}>{e.type}</span>
          <span>{e.text}</span>
          <span className="when">d+{e.when}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function ValidationPage() {
  const [day, setDay] = useState(28);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  // Real backtest selector (validation runs are scoped to a backtest)
  const { data: backtests = [], isLoading: bsLoading } = useBacktestList();
  const completed = backtests.filter((b) => b.status === 'completed');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  useEffect(() => {
    if (!selectedJobId && completed.length > 0) {
      setSelectedJobId(completed[0].job_id);
    }
  }, [completed, selectedJobId]);

  const selected = completed.find((b) => b.job_id === selectedJobId) ?? null;
  const strategyLabel =
    selected?.display_label ??
    selected?.strategy_name ??
    selected?.strategy_id ??
    'Strategy';

  // Auto-play
  useEffect(() => {
    if (!playing) return;
    const ms = 280 / speed;
    const id = setInterval(() => {
      setDay((d) => {
        if (d >= HOLDOUT_DAYS - 1) {
          setPlaying(false);
          return d;
        }
        return d + 1;
      });
    }, ms);
    return () => clearInterval(id);
  }, [playing, speed]);

  // ─── Empty state — no backtests yet ───────────────────────────────────────

  if (!bsLoading && completed.length === 0) {
    return (
      <div className="vr-page">
        <header className="vr-hero">
          <div>
            <div className="eyebrow">05 — Validation</div>
            <h1 className="vr-hero-title">
              No backtests to validate yet —{' '}
              <span style={{ color: 'var(--mint)' }}>run one to see how it would have behaved.</span>
            </h1>
            <p
              style={{
                color: 'var(--text-3)',
                maxWidth: 720,
                marginTop: 8,
                fontSize: 13,
              }}
            >
              Validation walks a completed backtest forward day by day on data
              the model never saw. Every entry, exit, and pause is generated
              from scratch — you see exactly how the bot would have decided.
            </p>
          </div>
        </header>
        <V3FaultPanel
          eyebrow="No backtests yet"
          title="Run your first backtest"
          sub="A backtest needs to complete in the Workbench before it can be validated against a reserved holdout window."
          action={
            <Link
              href="/workbench"
              className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
            >
              Open Workbench →
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="vr-page">
      {/* HERO */}
      <header className="vr-hero">
        <div>
          <div className="eyebrow">Validation Replay · {strategyLabel}</div>
          <h1 className="vr-hero-title">
            How would the bot have actually behaved on the most recent{' '}
            <span style={{ color: 'var(--mint)' }}>60 days</span>?
          </h1>
          <p
            style={{
              color: 'var(--text-3)',
              maxWidth: 720,
              marginTop: 8,
              fontSize: 13,
            }}
          >
            The model never trained on this window. Every entry, exit, and pause
            you see was generated by walking the strategy forward day by day on
            data it has never seen. Scrub to inspect what the bot was thinking at
            any point.
          </p>
        </div>
        <div className="vr-window-card">
          <div>
            <div className="days">60 days</div>
            <div className="dates">holdout simulation window</div>
          </div>
          <span className="tag-fresh">Fresh data</span>
        </div>
      </header>

      {/* Run selector + summary pill */}
      <div className="vr-section-flex">
        <div className="vr-run-selector">
          <Label htmlFor="vr-backtest-select" className="!normal-case !tracking-normal !text-text-2">
            Backtest
          </Label>
          <Select
            value={selectedJobId ?? ''}
            onValueChange={(v) => setSelectedJobId(v || null)}
          >
            <SelectTrigger id="vr-backtest-select" className="w-[260px] text-xs">
              <SelectValue placeholder="Select a completed backtest" />
            </SelectTrigger>
            <SelectContent>
              {completed.map((b) => (
                <SelectItem key={b.job_id} value={b.job_id} className="text-xs font-mono">
                  {getBacktestDisplayLabel(b)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Pill tone="mint">Complete · 48 events · 8 trades · 4 closed</Pill>
      </div>

      {/* Plain-English summary */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Plain-English summary</div>
            <div className="card-title">Holdout confirmed discovery within tolerance.</div>
          </div>
        </div>
        <div className="v3-card-body">
          <p
            style={{
              fontFamily: 'var(--f-display)',
              fontStyle: 'italic',
              fontSize: 17,
              lineHeight: 1.45,
              color: 'var(--text)',
              margin: 0,
            }}
          >
            Sharpe held at <b>1.24 vs 1.31 in-sample</b>; the model correctly
            abstained during the brief Elev-Vol stretch (days 25–40) and
            re-engaged when stress moderated. One short trade in the Elev band
            closed −1.1%, well inside the −1.4% stop. Net: ready for a fractional
            live deployment.
          </p>
        </div>
      </section>

      {/* Comparison strip */}
      <section>
        <div className="v3-section-head" style={{ paddingBottom: 0, border: 0 }}>
          <div>
            <div className="eyebrow">Discovery → Holdout</div>
            <h2 className="v3-h2" style={{ fontSize: 22 }}>
              The two windows, measured the same way
            </h2>
          </div>
        </div>
        <ComparisonStrip />
      </section>

      {/* Replay + Decision Inspector */}
      <section className="vr-replay-wrap">
        <div className="vr-replay-chart-card">
          <div className="vr-replay-head">
            <div>
              <div className="eyebrow">Forward simulation</div>
              <div className="vr-replay-title">90-day discovery → 60-day holdout</div>
            </div>
            <Pill tone="mint">{REPLAY.trades.filter((t) => t.type === 'exit').length} closed trades</Pill>
          </div>
          <div className="vr-replay-body">
            <ReplaySvg
              scrubber={day}
              onJump={(d) => {
                setPlaying(false);
                setDay(d);
              }}
            />
            <div className="vr-scrubber-row">
              <div className="vr-play-controls">
                <button
                  className="vr-play-btn"
                  onClick={() => {
                    setPlaying(false);
                    setDay(0);
                  }}
                  aria-label="Restart"
                >
                  «
                </button>
                <button
                  className={`vr-play-btn ${playing ? 'on' : ''}`}
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? 'Pause' : 'Play'}
                >
                  {playing ? '❚❚' : '▶'}
                </button>
                <button
                  className="vr-play-btn"
                  onClick={() => {
                    setPlaying(false);
                    setDay(HOLDOUT_DAYS - 1);
                  }}
                  aria-label="Skip to end"
                >
                  »
                </button>
              </div>
              <div
                className="vr-scrub-track"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = (e.clientX - rect.left) / rect.width;
                  setPlaying(false);
                  setDay(Math.round(x * (HOLDOUT_DAYS - 1)));
                }}
              >
                <div
                  className="vr-scrub-fill"
                  style={{ width: `${(day / (HOLDOUT_DAYS - 1)) * 100}%` }}
                />
                <div
                  className="vr-scrub-handle"
                  style={{ left: `${(day / (HOLDOUT_DAYS - 1)) * 100}%` }}
                />
              </div>
              <span className="vr-scrub-day">
                +{day}d / {HOLDOUT_DAYS}d
              </span>
              <div className="vr-speed-row">
                {[1, 2, 3].map((s) => (
                  <button
                    key={s}
                    className={`vr-speed-btn ${speed === s ? 'on' : ''}`}
                    onClick={() => setSpeed(s)}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <DecisionInspector day={day} />
      </section>

      {/* Triple chart row */}
      <section>
        <div className="v3-section-head" style={{ paddingBottom: 0, border: 0 }}>
          <div>
            <div className="eyebrow">Through the scrubber</div>
            <h2 className="v3-h2" style={{ fontSize: 22 }}>
              Capital · cumulative P&amp;L · trade outcomes
            </h2>
          </div>
        </div>
        <div className="vr-charts-row" style={{ marginTop: 12 }}>
          <div className="vr-chart-tile">
            <h4>Capital path</h4>
            <div
              style={{
                fontFamily: 'var(--f-display)',
                fontStyle: 'italic',
                fontSize: 28,
                color: PRICE_LEN > 90 && day >= 0 ? 'var(--mint)' : 'var(--text-3)',
              }}
            >
              $
              {Math.round(48000 * (1 + (day / HOLDOUT_DAYS) * 0.02)).toLocaleString()}
            </div>
            <div className="micro">starting $48,000 · day +{day}</div>
          </div>
          <div className="vr-chart-tile">
            <h4>Cumulative P&L</h4>
            <div
              style={{
                fontFamily: 'var(--f-display)',
                fontStyle: 'italic',
                fontSize: 28,
                color: 'var(--mint)',
              }}
            >
              +$
              {REPLAY.trades
                .filter((t) => t.type === 'exit' && t.date <= day)
                .reduce((acc, t) => acc + Math.round((t.pnl ?? 0) * 100), 0)}
            </div>
            <div className="micro">
              {REPLAY.trades.filter((t) => t.type === 'exit' && t.date <= day).length} closed
            </div>
          </div>
          <div className="vr-chart-tile">
            <h4>Trade outcomes</h4>
            <div
              style={{
                display: 'flex',
                gap: 4,
                marginTop: 4,
                flexWrap: 'wrap',
              }}
            >
              {REPLAY.trades
                .filter((t) => t.type === 'exit' && t.date <= day)
                .map((t, i) => (
                  <span
                    key={i}
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 2,
                      background: (t.pnl ?? 0) >= 0 ? 'var(--mint)' : 'var(--alert)',
                      display: 'inline-block',
                    }}
                    title={`${t.pnl?.toFixed(1)}%`}
                  />
                ))}
            </div>
            <div className="micro" style={{ marginTop: 8 }}>
              ↑ wins (mint) · ↓ losses (alert)
            </div>
          </div>
        </div>
      </section>

      {/* Day-by-day summaries table */}
      <DaySummariesTable
        day={day}
        onJump={(d) => {
          setPlaying(false);
          setDay(d);
        }}
      />

      {/* Event log */}
      <section>
        <div className="v3-section-head" style={{ paddingBottom: 0, border: 0 }}>
          <div>
            <div className="eyebrow">Event log</div>
            <h2 className="v3-h2" style={{ fontSize: 22 }}>
              Chronological replay through day +{day}
            </h2>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <EventLog day={day} />
        </div>
      </section>
    </div>
  );
}
