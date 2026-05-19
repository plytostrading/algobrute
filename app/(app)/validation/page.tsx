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
 * Data wiring (Slice 2): real validation-simulation hooks drive the
 * surface whenever a backtest + run are selected and the timeline is
 * available. The inline synthetic generator is retained as a fallback
 * demo, shown only when there is no selected run (e.g. before the user
 * has triggered the very first validation for a brand-new backtest).
 *
 * Empty state: no backtests → v3 fault panel pointing to Workbench.
 * Per-backtest no-runs state → "Run Validation" CTA via
 * useRunValidationSimulation().
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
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
import {
  useBacktestList,
  useRunValidationSimulation,
  useValidationSimulationComparison,
  useValidationSimulationOverview,
  useValidationSimulationRuns,
  useValidationSimulationTimeline,
  useValidationSimulationTrades,
} from '@/hooks/useBacktestWorkflow';
import { getBacktestDisplayLabel } from '@/lib/backtestDisplay';
import type {
  ValidationSimulationComparison,
  ValidationSimulationDaySummary,
  ValidationSimulationRunSummary,
  ValidationSimulationTimeline,
  ValidationSimulationTradeSummary,
} from '@/types/api';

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
// Replay data shapes — produced either from inline demo or real API
// ---------------------------------------------------------------------------

interface ReplayPoint {
  day: number; // 0..N-1 = holdout (we render holdout-only when real data lacks discovery)
  price: number;
  segment: 'discovery' | 'holdout';
  regime: string;
}

interface TradeMarker {
  date: number; // holdout day index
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

interface ReplayData {
  prices: ReplayPoint[];
  trades: TradeMarker[];
  transitions: RegimeTransition[];
  // when true the chart should render a discovery→holdout split. When false
  // (real-data path with holdout-only points) we render holdout-only.
  hasDiscovery: boolean;
  holdoutDays: number;
}

// ---------------------------------------------------------------------------
// Inline demo generator (kept as fallback for the "no run yet" demo state)
// ---------------------------------------------------------------------------

function buildDemoReplayData(): ReplayData {
  let p = 100;
  const arr: ReplayPoint[] = [];
  const seed = (s: number) => () => ((s = (s * 9301 + 49297) % 233280), s / 233280);
  const r = seed(11);

  for (let i = 0; i < 90; i++) {
    p *= 1 + (r() - 0.495) * 0.018;
    arr.push({
      day: i - 90,
      price: p,
      segment: 'discovery',
      regime: i < 60 ? 'Normal' : 'Elev',
    });
  }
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

  return { prices: arr, trades, transitions, hasDiscovery: true, holdoutDays: 60 };
}

// Mutable singleton so re-renders don't regenerate the demo. The demo path
// rarely runs in production (only "no validation run yet"), but we still want
// stable refs for the chart.
const DEMO_DATA = buildDemoReplayData();

// ---------------------------------------------------------------------------
// Real-data adapter — convert validation-simulation API results into the
// internal ReplayData shape the chart/inspector consume.
// ---------------------------------------------------------------------------

function buildReplayDataFromApi(
  timeline: ValidationSimulationTimeline,
  trades: ValidationSimulationTradeSummary[],
): ReplayData {
  const days = timeline.day_summaries;
  // day-index lookup by ISO trade_date so trade markers can resolve to a day.
  const dateToIndex = new Map<string, number>();
  const prices: ReplayPoint[] = [];
  days.forEach((d, i) => {
    dateToIndex.set(d.trade_date, i);
    prices.push({
      day: i,
      price: d.close_price ?? prices[i - 1]?.price ?? 0,
      segment: 'holdout',
      regime: d.regime ?? 'Unknown',
    });
  });

  // Trade markers (from full trade summaries — richer reason/regime than
  // timeline.trade_markers which only carry entry/exit price + pnl_pct).
  const markers: TradeMarker[] = [];
  for (const t of trades) {
    const entryIdx = dateToIndex.get(t.entry_date);
    if (entryIdx != null) {
      markers.push({
        date: entryIdx,
        type: 'entry',
        price: t.entry_price,
        pnl: null,
        reason: t.side ? `${t.side.toLowerCase()} entry` : 'entry',
        regime: t.entry_regime ?? 'Unknown',
      });
    }
    if (t.exit_date != null && t.exit_price != null) {
      const exitIdx = dateToIndex.get(t.exit_date);
      if (exitIdx != null) {
        markers.push({
          date: exitIdx,
          type: 'exit',
          price: t.exit_price,
          pnl: t.realized_pnl_pct,
          reason: t.exit_reason ?? 'exit',
          regime: t.exit_regime ?? t.entry_regime ?? 'Unknown',
        });
      }
    }
  }
  markers.sort((a, b) => a.date - b.date || (a.type === 'entry' ? -1 : 1));

  // Regime transitions: bucket the API transitions by event_time → trade_date.
  // event_time is an ISO timestamp; day_summaries.trade_date is ISO date.
  // We match by date prefix when possible.
  const transitions: RegimeTransition[] = [];
  for (const tr of timeline.regime_transitions) {
    if (tr.event_time == null) continue;
    const datePrefix = tr.event_time.slice(0, 10);
    const idx = dateToIndex.get(datePrefix);
    if (idx == null) continue;
    transitions.push({
      date: idx,
      from: tr.previous_regime ?? '—',
      to: tr.new_regime ?? '—',
      note: `${tr.previous_regime ?? '—'} → ${tr.new_regime ?? '—'}${tr.conviction ? ` (${tr.conviction})` : ''}`,
    });
  }

  return {
    prices,
    trades: markers,
    transitions,
    hasDiscovery: false,
    holdoutDays: Math.max(days.length, 1),
  };
}

function regimeKey(r: string): string {
  return r === 'Normal'
    ? 'r-normal'
    : r === 'Elev'
      ? 'r-elev'
      : r === 'Crisis'
        ? 'r-crisis'
        : 'r-lowvol';
}

// ---------------------------------------------------------------------------
// Decision state at a given holdout day
// ---------------------------------------------------------------------------

interface DecisionState {
  qualified: boolean;
  regime: string;
  signal: number | null;
  kelly: number | null;
  sizePct: number | null;
  stop: string;
  target: string;
  breaker: boolean;
  open: number;
}

function demoDecisionStateAt(data: ReplayData, day: number): DecisionState {
  const inTrade = data.trades.some((t) => {
    if (t.type !== 'entry') return false;
    const exit = data.trades.find((x) => x.type === 'exit' && x.date > t.date);
    return exit != null && day >= t.date && day < exit.date;
  });
  const regime: string = day < 25 ? 'Normal' : day < 40 ? 'Elev' : 'Normal';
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

function apiDecisionStateAt(
  data: ReplayData,
  day: number,
  daySummaries: ValidationSimulationDaySummary[],
): DecisionState {
  const summary = daySummaries[day] ?? null;
  const rs = summary?.risk_state ?? null;
  const inTrade = data.trades.some((t) => {
    if (t.type !== 'entry') return false;
    const exit = data.trades.find((x) => x.type === 'exit' && x.date > t.date);
    return exit != null && day >= t.date && day < exit.date;
  });
  return {
    qualified: rs?.qualification_active ?? true,
    regime: summary?.regime ?? 'Unknown',
    signal: rs?.signal_strength ?? null,
    kelly: rs?.kelly_fraction ?? null,
    sizePct: rs?.position_size_pct ?? (inTrade ? null : 0),
    stop: rs?.initial_stop_pct != null ? `${(rs.initial_stop_pct * 100).toFixed(1)}%` : '—',
    target: rs?.target_price != null ? `$${rs.target_price.toFixed(2)}` : '—',
    breaker: rs?.circuit_breaker_active === true,
    open: summary?.n_open_positions ?? (inTrade ? 1 : 0),
  };
}

// ---------------------------------------------------------------------------
// ReplaySvg — price chart with scrubber, trade markers, regime transitions.
// Supports both discovery+holdout (demo) and holdout-only (real-data) modes.
// ---------------------------------------------------------------------------

function ReplaySvg({
  data,
  scrubber,
  onJump,
  daySummaries,
}: {
  data: ReplayData;
  scrubber: number;
  onJump: (day: number) => void;
  daySummaries?: ValidationSimulationDaySummary[];
}) {
  const W = 800;
  const H = 280;
  const PAD = { l: 50, r: 16, t: 16, b: 28 };
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;

  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  const svgStyle: CSSProperties = {
    width: '100%',
    height: 'auto',
    aspectRatio: `${W} / ${H}`,
    display: 'block',
  };

  const { prices, trades, transitions, hasDiscovery, holdoutDays } = data;
  if (prices.length === 0) {
    return (
      <svg viewBox={`0 0 ${W} ${H}`} className="vr-svg" style={svgStyle}>
        <text
          x={W / 2}
          y={H / 2}
          textAnchor="middle"
          fontFamily="var(--f-mono)"
          fontSize={11}
          fill="var(--text-3)"
        >
          No timeline points available.
        </text>
      </svg>
    );
  }

  const allPrices = prices.map((p) => p.price);
  const min = Math.min(...allPrices);
  const max = Math.max(...allPrices);
  const span = max - min || 1;

  // Index→x: with discovery, split [0, 0.6*iw] discovery and [0.6*iw, iw] holdout.
  // Without discovery, holdout occupies the full width.
  const discoveryLen = hasDiscovery ? 90 : 0;
  const xDiscovery = PAD.l;
  const xHoldoutStart = hasDiscovery ? PAD.l + 0.6 * iw : PAD.l;
  const xEnd = PAD.l + iw;
  const xOf = (i: number) => {
    if (hasDiscovery && i < discoveryLen) {
      return xDiscovery + (i / Math.max(discoveryLen - 1, 1)) * (xHoldoutStart - xDiscovery);
    }
    const ho = i - discoveryLen;
    return xHoldoutStart + (ho / Math.max(holdoutDays - 1, 1)) * (xEnd - xHoldoutStart);
  };
  const yOf = (price: number) => PAD.t + ih - ((price - min) / span) * ih;

  const discoveryPath = hasDiscovery
    ? prices
        .slice(0, discoveryLen)
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.price).toFixed(1)}`)
        .join(' ')
    : '';
  const holdoutPath = prices
    .slice(discoveryLen)
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'} ${xOf(discoveryLen + i).toFixed(1)} ${yOf(p.price).toFixed(1)}`,
    )
    .join(' ');

  // Clamp scrubber to available holdout days.
  const scrubberDay = Math.max(0, Math.min(holdoutDays - 1, scrubber));
  const scrubberX = xOf(discoveryLen + scrubberDay);
  const scrubberPrice = prices[discoveryLen + scrubberDay]?.price ?? min;

  const handleClick = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    const day = Math.round(ratio * (holdoutDays - 1));
    onJump(Math.max(0, Math.min(holdoutDays - 1, day)));
  };

  // Map a mouse event on the SVG to the nearest holdout-day index. Returns
  // null when the cursor is outside the holdout plot region.
  const indexFromEvent = (
    e: React.MouseEvent<SVGSVGElement>,
  ): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return null;
    const vbX = ((e.clientX - rect.left) / rect.width) * W;
    if (vbX < xHoldoutStart || vbX > xEnd) return null;
    const ratio = (vbX - xHoldoutStart) / Math.max(xEnd - xHoldoutStart, 1);
    const idx = Math.round(ratio * (holdoutDays - 1));
    return Math.max(0, Math.min(holdoutDays - 1, idx));
  };

  const hoverPoint =
    hoverIdx != null ? (prices[discoveryLen + hoverIdx] ?? null) : null;
  const hoverSummary =
    hoverIdx != null && daySummaries ? (daySummaries[hoverIdx] ?? null) : null;
  const hoverRegimeColor =
    hoverPoint?.regime === 'Normal'
      ? 'var(--mint)'
      : hoverPoint?.regime === 'Elev'
        ? 'var(--warn)'
        : hoverPoint?.regime === 'Crisis'
          ? 'var(--alert)'
          : 'var(--mint)';

  return (
    <div className="vr-chart-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="vr-svg"
        style={svgStyle}
        onMouseMove={(e) => {
          const wrap = wrapRef.current;
          if (!wrap) return;
          const idx = indexFromEvent(e);
          if (idx == null) {
            setHoverIdx(null);
            return;
          }
          const wrapRect = wrap.getBoundingClientRect();
          setHoverIdx(idx);
          setHoverPos({
            x: e.clientX - wrapRect.left,
            y: e.clientY - wrapRect.top,
          });
        }}
        onMouseLeave={() => {
          setHoverIdx(null);
          setHoverPos(null);
        }}
      >
      {/* Holdout divider — only meaningful when discovery is present */}
      {hasDiscovery && (
        <>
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
        </>
      )}

      {/* Regime transition flags */}
      {transitions.map((t, i) => (
        <line
          key={i}
          x1={xOf(discoveryLen + t.date)}
          x2={xOf(discoveryLen + t.date)}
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
      {hasDiscovery && <path d={discoveryPath} className="price-line" />}

      {/* Trade markers */}
      {trades.map((t, i) => {
        if (t.date > scrubberDay) return null;
        const x = xOf(discoveryLen + t.date);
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
      <circle cx={scrubberX} cy={yOf(scrubberPrice)} r={5} className="scrubber-dot" />

      {/* Click target — covers the holdout region. Hover events live on the
          parent SVG so that the crosshair tracks the cursor across the full
          chart area; the rect only handles click-to-jump. */}
      <rect
        x={xHoldoutStart}
        y={0}
        width={xEnd - xHoldoutStart}
        height={H}
        fill="transparent"
        onClick={handleClick}
        style={{ cursor: 'pointer' }}
      />

      {/* Hover crosshair + highlight dot — drawn last so they sit above the
          rest of the chart layers. pointerEvents="none" keeps the click
          target underneath active. */}
      {hoverIdx != null && hoverPoint && (
        <>
          <line
            x1={xOf(discoveryLen + hoverIdx)}
            x2={xOf(discoveryLen + hoverIdx)}
            y1={PAD.t}
            y2={H - PAD.b}
            stroke="var(--text-3)"
            strokeWidth={1}
            strokeDasharray="2 3"
            opacity={0.55}
            pointerEvents="none"
          />
          <circle
            cx={xOf(discoveryLen + hoverIdx)}
            cy={yOf(hoverPoint.price)}
            r={5}
            fill={hoverRegimeColor}
            stroke="var(--bg)"
            strokeWidth={2}
            pointerEvents="none"
          />
        </>
      )}
    </svg>

    {/* Hover tooltip — anchored near the cursor, flips to the left when it
        would overflow the wrap's right edge. */}
    {hoverIdx != null && hoverPos && hoverPoint && (() => {
      const wrapWidth = wrapRef.current?.offsetWidth ?? W;
      const TIP_W = 240;
      const leftOf =
        hoverPos.x + 16 + TIP_W > wrapWidth
          ? hoverPos.x - 16 - TIP_W
          : hoverPos.x + 16;
      const pnl = hoverSummary?.portfolio_value ?? null;
      const dateLabel = hoverSummary?.trade_date ?? `Day +${hoverIdx}`;
      return (
        <div
          className="vr-tooltip"
          style={{
            left: Math.max(0, leftOf),
            top: Math.max(0, hoverPos.y - 12),
          }}
        >
          <div className="head">
            <span className="date">{dateLabel}</span>
            <span className="val">${hoverPoint.price.toFixed(2)}</span>
          </div>
          <div className="body">
            <span
              className="dot"
              style={{ background: hoverRegimeColor }}
            />
            <div className="info">
              <div className="scope">Regime</div>
              <div className="label">{hoverPoint.regime}</div>
              {pnl != null && (
                <div className="desc">
                  Portfolio ${Math.round(pnl).toLocaleString()}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    })()}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Comparison strip — derived from real API when present, with demo fallback
// ---------------------------------------------------------------------------

interface CompareCell {
  label: string;
  discovery: string;
  holdout: string;
  delta: string;
  deltaTone: 'up' | 'dn' | 'neutral';
  narrative: string;
}

const DEMO_COMPARISON_CELLS: CompareCell[] = [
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

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function fmtPctRaw(value: number | null, digits = 2): string {
  if (value == null) return '—';
  const sign = value >= 0 ? '+' : '−';
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

function fmtDec(value: number | null, digits = 2): string {
  if (value == null) return '—';
  return value.toFixed(digits);
}

function fmtDeltaPct(value: number | null, digits = 2): string {
  if (value == null) return '—';
  const sign = value >= 0 ? '+' : '−';
  return `${sign}${Math.abs(value).toFixed(digits)}pp`;
}

function fmtDeltaNum(value: number | null, digits = 2): string {
  if (value == null) return '—';
  const sign = value >= 0 ? '+' : '−';
  return `${sign}${Math.abs(value).toFixed(digits)}`;
}

function tone(delta: number | null, positiveIsGood = true): 'up' | 'dn' | 'neutral' {
  if (delta == null || delta === 0) return 'neutral';
  if (positiveIsGood) return delta > 0 ? 'up' : 'dn';
  return delta > 0 ? 'dn' : 'up';
}

function buildComparisonCellsFromApi(
  cmp: ValidationSimulationComparison,
): CompareCell[] {
  const baseline = cmp.baseline_metrics ?? {};
  const validation = cmp.validation_metrics ?? {};
  const deltas = cmp.metric_deltas ?? {};

  const bSharpe = asNumber(baseline.sharpe_ratio);
  const vSharpe = asNumber(validation.sharpe_ratio);
  const dSharpe = asNumber(deltas.sharpe_ratio_delta);

  const bTR = asNumber(baseline.total_return_pct);
  const vTR = asNumber(validation.total_return_pct);
  const dTR = asNumber(deltas.total_return_pct_delta);

  const bWR = asNumber(baseline.win_rate);
  const vWR = asNumber(validation.win_rate);
  const dWR = asNumber(deltas.win_rate_delta);

  const bPF = asNumber(baseline.profit_factor);
  const vPF = asNumber(validation.profit_factor);
  const dPF = asNumber(deltas.profit_factor_delta);

  const bExp = asNumber(baseline.expectancy_pct);
  const vExp = asNumber(validation.expectancy_pct);
  const dExp = asNumber(deltas.expectancy_pct_delta);

  const bTrades = asNumber(baseline.n_trades);
  const vTrades = asNumber(validation.n_trades);
  const dTrades = asNumber(deltas.n_trades_delta);

  return [
    {
      label: 'Sharpe',
      discovery: fmtDec(bSharpe),
      holdout: fmtDec(vSharpe),
      delta: fmtDeltaNum(dSharpe),
      deltaTone: tone(dSharpe),
      narrative: 'Risk-adjusted return delta vs discovery.',
    },
    {
      label: 'Total Return',
      discovery: fmtPctRaw(bTR),
      holdout: fmtPctRaw(vTR),
      delta: fmtDeltaPct(dTR),
      deltaTone: tone(dTR),
      narrative: 'Window-over-window total return.',
    },
    {
      label: 'Win Rate',
      discovery: bWR == null ? '—' : `${(bWR * 100).toFixed(1)}%`,
      holdout: vWR == null ? '—' : `${(vWR * 100).toFixed(1)}%`,
      delta: dWR == null ? '—' : fmtDeltaPct(dWR * 100),
      deltaTone: tone(dWR),
      narrative: 'Closed-trade win rate.',
    },
    {
      label: 'Profit Factor',
      discovery: fmtDec(bPF),
      holdout: fmtDec(vPF),
      delta: fmtDeltaNum(dPF),
      deltaTone: tone(dPF),
      narrative: 'Gross wins ÷ gross losses.',
    },
    {
      label: 'Expectancy',
      discovery: fmtPctRaw(bExp),
      holdout: fmtPctRaw(vExp),
      delta: fmtDeltaPct(dExp),
      deltaTone: tone(dExp),
      narrative: 'Expected return per trade.',
    },
    {
      label: 'Trade Count',
      discovery: bTrades == null ? '—' : bTrades.toFixed(0),
      holdout: vTrades == null ? '—' : vTrades.toFixed(0),
      delta: fmtDeltaNum(dTrades, 0),
      deltaTone: tone(dTrades),
      narrative: 'Number of trades in window.',
    },
  ];
}

function ComparisonStrip({ cells }: { cells: CompareCell[] }) {
  return (
    <div className="vr-comparison-strip">
      {cells.map((c) => (
        <div key={c.label} className="vr-cmp-card">
          <div className="lbl">{c.label}</div>
          <div className="vr-cmp-row">
            <span className="disc">{c.discovery}</span>
            <span className="arrow">→</span>
            <span
              className={`val ${c.deltaTone === 'up' ? 'up' : c.deltaTone === 'dn' ? 'dn' : ''}`}
            >
              {c.holdout}
            </span>
          </div>
          <div
            className={`delta ${c.deltaTone === 'up' ? 'up' : c.deltaTone === 'dn' ? 'dn' : ''}`}
          >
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

function DecisionInspector({
  state,
  day,
  holdoutDays,
}: {
  state: DecisionState;
  day: number;
  holdoutDays: number;
}) {
  return (
    <aside className="vr-inspector">
      <div className="vr-insp-head">
        <div className="eyebrow">Decision state</div>
        <span className="vr-time" style={{ marginLeft: 'auto' }}>
          d+{day} / {holdoutDays}
        </span>
      </div>
      <div className="vr-insp-pill-row">
        <Pill tone={state.qualified ? 'mint' : 'alert'}>
          {state.qualified ? 'Qualified' : 'Abstain'}
        </Pill>
        <Pill tone={state.regime === 'Normal' ? 'mint' : 'warn'}>{state.regime}</Pill>
        {state.breaker && <Pill tone="alert">Circuit breaker</Pill>}
        {state.open > 0 && <Pill tone="mint">{state.open} open</Pill>}
      </div>
      <div className="vr-insp-body">
        <div className="vr-insp-row">
          <span className="lbl">Signal</span>
          <span className="val mint">{state.signal == null ? '—' : state.signal.toFixed(2)}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Kelly</span>
          <span className="val mint">
            {state.kelly == null ? '—' : `${(state.kelly * 100).toFixed(0)}%`}
          </span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Sizing</span>
          <span
            className={`val ${
              state.sizePct != null && state.sizePct > 0 ? 'mint' : 'off'
            }`}
          >
            {state.sizePct == null ? '—' : `${(state.sizePct * 100).toFixed(0)}%`}
          </span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Stop</span>
          <span className={`val ${state.stop === '—' ? 'off' : 'alert'}`}>{state.stop}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Target</span>
          <span className={`val ${state.target === '—' ? 'off' : 'mint'}`}>{state.target}</span>
        </div>
        <div className="vr-insp-row">
          <span className="lbl">Circuit</span>
          <span className={`val ${state.breaker ? 'alert' : 'mint'}`}>
            {state.breaker ? 'TRIPPED' : 'CLEAR'}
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
  data,
  day,
  onJump,
}: {
  data: ReplayData;
  day: number;
  onJump: (day: number) => void;
}) {
  const rows = useMemo(() => {
    const summaries: Array<{
      day: number;
      event: string;
      regime: string;
      pnl: number | null;
    }> = [];
    for (const t of data.trades) {
      summaries.push({
        day: t.date,
        event: `${t.type.toUpperCase()} — ${t.reason}`,
        regime: t.regime,
        pnl: t.pnl,
      });
    }
    return summaries.sort((a, b) => a.day - b.day);
  }, [data.trades]);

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
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={4}
                style={{
                  padding: 16,
                  textAlign: 'center',
                  color: 'var(--text-3)',
                  fontFamily: 'var(--f-mono)',
                  fontSize: 11,
                }}
              >
                No trades executed in this window.
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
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
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// EventLog — chronological list of events through current day
// ---------------------------------------------------------------------------

function EventLog({ data, day }: { data: ReplayData; day: number }) {
  const events = useMemo(() => {
    const e: Array<{
      seq: number;
      when: number;
      type: 'entry' | 'exit' | 'regime' | 'breaker';
      text: string;
    }> = [];
    let seq = 1;
    for (const t of data.trades) {
      if (t.date > day) continue;
      e.push({
        seq: seq++,
        when: t.date,
        type: t.type,
        text:
          t.type === 'entry'
            ? `Opened ${t.reason} at $${t.price.toFixed(2)}`
            : `Closed ${t.reason} at $${t.price.toFixed(2)} (${(t.pnl ?? 0) >= 0 ? '+' : ''}${(t.pnl ?? 0).toFixed(1)}%)`,
      });
    }
    for (const t of data.transitions) {
      if (t.date > day) continue;
      e.push({
        seq: 0,
        when: t.date,
        type: 'regime',
        text: `${t.from} → ${t.to}: ${t.note}`,
      });
    }
    return e
      .sort((a, b) => a.when - b.when || a.seq - b.seq)
      .map((ev, i) => ({ ...ev, seq: i + 1 }));
  }, [data, day]);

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
// Helpers — run status display
// ---------------------------------------------------------------------------

function isActiveRunStatus(status: string | undefined | null): boolean {
  return status === 'pending' || status === 'running' || status === 'prepared';
}

function runLabel(run: ValidationSimulationRunSummary): string {
  const ts = run.created_at?.slice(0, 19).replace('T', ' ') ?? run.run_id;
  const status = run.status ? ` · ${run.status}` : '';
  return `${ts}${status}`;
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function ValidationPage() {
  const [day, setDay] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  // Real backtest selector (validation runs are scoped to a backtest)
  const {
    data: backtests = [],
    isLoading: bsLoading,
    isError: bsError,
  } = useBacktestList();
  const completed = backtests.filter((b) => b.status === 'complete');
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

  // Validation-simulation data (only fetched once a backtest is picked).
  const overviewQuery = useValidationSimulationOverview(selectedJobId, !!selectedJobId);
  const runsQuery = useValidationSimulationRuns(selectedJobId, !!selectedJobId);
  const runs = runsQuery.data?.runs ?? [];

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  // Default-select latest run whenever overview changes for a new backtest.
  useEffect(() => {
    const latest = overviewQuery.data?.latest_run?.run_id ?? null;
    if (latest && selectedRunId == null) {
      setSelectedRunId(latest);
    }
  }, [overviewQuery.data?.latest_run?.run_id, selectedRunId]);
  // Reset run selection when the backtest changes.
  useEffect(() => {
    setSelectedRunId(null);
    setDay(0);
    setPlaying(false);
  }, [selectedJobId]);

  const selectedRun =
    runs.find((r) => r.run_id === selectedRunId) ?? overviewQuery.data?.latest_run ?? null;
  const runStatus = selectedRun?.status ?? null;
  const runIsActive = isActiveRunStatus(runStatus);
  const runIsComplete = runStatus === 'complete';
  const timelineAvailable = selectedRun?.timeline_available ?? false;

  const timelineQuery = useValidationSimulationTimeline(
    selectedJobId,
    selectedRunId,
    { enabled: !!selectedRunId && timelineAvailable, live: runIsActive },
  );
  const tradesQuery = useValidationSimulationTrades(selectedJobId, selectedRunId, {
    enabled: !!selectedRunId && timelineAvailable,
    live: runIsActive,
  });
  const comparisonQuery = useValidationSimulationComparison(
    selectedJobId,
    selectedRunId,
    !!selectedRunId && (selectedRun?.comparison_available ?? false),
  );

  const runValidation = useRunValidationSimulation();

  // Build replay data: real if timeline+trades both present, else demo.
  const usingRealData =
    timelineAvailable &&
    timelineQuery.data != null &&
    tradesQuery.data != null;

  const replayData: ReplayData = useMemo(() => {
    if (usingRealData) {
      return buildReplayDataFromApi(timelineQuery.data!, tradesQuery.data!);
    }
    return DEMO_DATA;
  }, [usingRealData, timelineQuery.data, tradesQuery.data]);

  const holdoutDays = replayData.holdoutDays;
  const decisionState: DecisionState = useMemo(() => {
    if (usingRealData) {
      return apiDecisionStateAt(replayData, day, timelineQuery.data!.day_summaries);
    }
    return demoDecisionStateAt(replayData, day);
  }, [usingRealData, replayData, day, timelineQuery.data]);

  const comparisonCells: CompareCell[] = useMemo(() => {
    if (usingRealData && comparisonQuery.data) {
      return buildComparisonCellsFromApi(comparisonQuery.data);
    }
    return DEMO_COMPARISON_CELLS;
  }, [usingRealData, comparisonQuery.data]);

  // Clamp scrubber when the underlying data shrinks (e.g. new run selected).
  useEffect(() => {
    if (day > holdoutDays - 1) {
      setDay(Math.max(0, holdoutDays - 1));
    }
  }, [day, holdoutDays]);

  // Auto-play
  useEffect(() => {
    if (!playing) return;
    const ms = 280 / speed;
    const id = setInterval(() => {
      setDay((d) => {
        if (d >= holdoutDays - 1) {
          setPlaying(false);
          return d;
        }
        return d + 1;
      });
    }, ms);
    return () => clearInterval(id);
  }, [playing, speed, holdoutDays]);

  // ─── Backend unreachable / auth failure — surface explicitly ─────────────

  if (bsError) {
    return (
      <div className="vr-page">
        <header className="vr-hero">
          <div>
            <div className="eyebrow">05 — Validation</div>
            <h1 className="vr-hero-title">
              Backend unreachable —{' '}
              <span style={{ color: 'var(--alert)' }}>
                check your session.
              </span>
            </h1>
            <p
              style={{
                color: 'var(--text-3)',
                maxWidth: 720,
                marginTop: 8,
                fontSize: 13,
              }}
            >
              The backtest list endpoint returned an error. This is most often
              a lapsed session — try refreshing or signing in again. If the
              problem persists, the trading engine may be down.
            </p>
          </div>
        </header>
        <V3FaultPanel
          eyebrow="Backend error"
          title="Couldn't load your backtests"
          sub="The engine returned an error (often 401 — session expired). Re-authenticate via /login, or hard-refresh the page to retry."
          action={
            <Link
              href="/login"
              className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
            >
              Sign in again →
            </Link>
          }
        />
      </div>
    );
  }

  // ─── Loading skeleton — backtest list still loading ────────────────────────

  if (bsLoading) {
    return (
      <div className="vr-page">
        <header className="vr-hero">
          <div>
            <div className="eyebrow">05 — Validation</div>
            <h1 className="vr-hero-title">Loading backtests…</h1>
          </div>
        </header>
        <div className="v3-card" style={{ minHeight: 240, opacity: 0.5 }} />
      </div>
    );
  }

  // ─── Empty state — no backtests yet ───────────────────────────────────────

  if (completed.length === 0) {
    return (
      <div className="vr-page">
        <header className="vr-hero">
          <div>
            <div className="eyebrow">05 — Validation</div>
            <h1 className="vr-hero-title">
              No backtests to validate yet —{' '}
              <span style={{ color: 'var(--mint)' }}>
                run one to see how it would have behaved.
              </span>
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

  // ─── Per-backtest sub-states ─────────────────────────────────────────────

  const overviewError = overviewQuery.isError;
  const runsError = runsQuery.isError;
  const overviewLoading = overviewQuery.isLoading;
  const runsLoading = runsQuery.isLoading;
  const noRunsYet = !overviewLoading && !runsLoading && runs.length === 0 && !overviewError && !runsError;
  const timelineError = timelineQuery.isError || tradesQuery.isError;

  // Dynamic copy for the hero
  const windowDays = selectedRun?.validation_window.days ?? overviewQuery.data?.validation_window?.days ?? null;
  const dynamicWindowText = windowDays ? `${windowDays} days` : '60 days';

  return (
    <div className="vr-page">
      {/* HERO */}
      <header className="vr-hero">
        <div>
          <div className="eyebrow">Validation Replay · {strategyLabel}</div>
          <h1 className="vr-hero-title">
            How would the bot have actually behaved on the most recent{' '}
            <span style={{ color: 'var(--mint)' }}>{dynamicWindowText}</span>?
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
            <div className="days">{dynamicWindowText}</div>
            <div className="dates">holdout simulation window</div>
          </div>
          <span className="tag-fresh">Fresh data</span>
        </div>
      </header>

      {/* Backtest + Run selectors + summary pill */}
      <div className="vr-section-flex">
        <div className="vr-run-selector">
          <Label
            htmlFor="vr-backtest-select"
            className="!normal-case !tracking-normal !text-text-2"
          >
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
                <SelectItem
                  key={b.job_id}
                  value={b.job_id}
                  className="text-xs font-mono"
                >
                  {getBacktestDisplayLabel(b)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="vr-run-selector">
          <Label
            htmlFor="vr-run-select"
            className="!normal-case !tracking-normal !text-text-2"
          >
            Run
          </Label>
          <Select
            value={selectedRunId ?? ''}
            onValueChange={(v) => setSelectedRunId(v || null)}
            disabled={runs.length === 0}
          >
            <SelectTrigger id="vr-run-select" className="w-[260px] text-xs">
              <SelectValue placeholder={runs.length === 0 ? 'No runs yet' : 'Select a run'} />
            </SelectTrigger>
            <SelectContent>
              {runs.map((r) => (
                <SelectItem
                  key={r.run_id}
                  value={r.run_id}
                  className="text-xs font-mono"
                >
                  {runLabel(r)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {usingRealData ? (
          <Pill tone={runIsComplete ? 'mint' : 'warn'}>
            {runIsComplete ? 'Complete' : (runStatus ?? 'unknown')} ·{' '}
            {timelineQuery.data?.timeline_points.length ?? 0} events ·{' '}
            {tradesQuery.data?.length ?? 0} trades ·{' '}
            {tradesQuery.data?.filter((t) => t.exit_date != null).length ?? 0} closed
          </Pill>
        ) : (
          <Pill tone="neutral">Demo data</Pill>
        )}
      </div>

      {/* Per-backtest error / empty / in-flight states */}
      {(overviewError || runsError) && (
        <V3FaultPanel
          eyebrow="Validation"
          title="Validation data unavailable"
          sub="We could not fetch validation simulation runs for the selected backtest. Try again in a moment."
        />
      )}

      {noRunsYet && !overviewError && !runsError && (
        <V3FaultPanel
          eyebrow="No validation runs yet"
          title="Run validation on this backtest"
          sub="Validation walks the strategy forward day by day on the reserved holdout window so you can see exactly how the bot would have behaved on data it never trained on."
          action={
            <button
              type="button"
              onClick={() => {
                if (selectedJobId && !runValidation.isPending) {
                  runValidation.mutate(selectedJobId);
                }
              }}
              disabled={!selectedJobId || runValidation.isPending}
              className="v3-pill mint mono"
              style={{
                cursor: runValidation.isPending ? 'progress' : 'pointer',
                border: 'none',
                padding: '6px 14px',
              }}
            >
              {runValidation.isPending ? 'Submitting…' : 'Run Validation →'}
            </button>
          }
        />
      )}

      {runValidation.isError && (
        <V3FaultPanel
          eyebrow="Run validation"
          title="Failed to start validation run"
          sub={runValidation.error?.message ?? 'Unknown error.'}
        />
      )}

      {selectedRun && runIsActive && (
        <section className="v3-card">
          <div className="v3-card-head">
            <div>
              <div className="eyebrow">Validation in progress</div>
              <div className="card-title">Walking the holdout window forward…</div>
            </div>
            <Pill tone="warn">{runStatus}</Pill>
          </div>
          <div className="v3-card-body">
            <p
              style={{
                fontFamily: 'var(--f-display)',
                fontStyle: 'italic',
                fontSize: 15,
                color: 'var(--text-2)',
                margin: 0,
              }}
            >
              Validation is running… the chart and inspector will populate as
              events become available. This page auto-refreshes.
            </p>
          </div>
        </section>
      )}

      {selectedRun && timelineError && (
        <V3FaultPanel
          eyebrow="Validation"
          title="Validation data unavailable"
          sub="Could not load timeline / trade data for the selected validation run."
        />
      )}

      {/* Plain-English summary */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Plain-English summary</div>
            <div className="card-title">
              {usingRealData
                ? 'Holdout walk-forward complete.'
                : 'Holdout confirmed discovery within tolerance.'}
            </div>
          </div>
          {!usingRealData && <Pill tone="warn">DEMO DATA</Pill>}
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
            {usingRealData ? (
              <>
                {timelineQuery.data?.result ? (
                  <>
                    The strategy produced{' '}
                    <b>
                      {timelineQuery.data.result.realized_pnl >= 0 ? '+' : ''}
                      {timelineQuery.data.result.realized_return_pct.toFixed(2)}% realized return
                    </b>{' '}
                    across {timelineQuery.data.result.n_closed_trades} closed trade(s) on data the
                    model never saw. Scrub through the timeline to inspect what the bot was
                    thinking on any given day.
                  </>
                ) : (
                  <>
                    Validation timeline loaded. Scrub through the holdout window to inspect what
                    the bot was thinking on any given day.
                  </>
                )}
              </>
            ) : (
              <>
                Sharpe held at <b>1.24 vs 1.31 in-sample</b>; the model correctly
                abstained during the brief Elev-Vol stretch (days 25–40) and
                re-engaged when stress moderated. One short trade in the Elev band
                closed −1.1%, well inside the −1.4% stop. Net: ready for a fractional
                live deployment.
              </>
            )}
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
        <ComparisonStrip cells={comparisonCells} />
      </section>

      {/* Replay + Decision Inspector */}
      <section className="vr-replay-wrap">
        <div className="vr-replay-chart-card">
          <div className="vr-replay-head">
            <div>
              <div className="eyebrow">Forward simulation</div>
              <div className="vr-replay-title">
                {replayData.hasDiscovery
                  ? '90-day discovery → 60-day holdout'
                  : `${replayData.holdoutDays}-day holdout walk-forward`}
              </div>
            </div>
            <Pill tone="mint">
              {replayData.trades.filter((t) => t.type === 'exit').length} closed trades
            </Pill>
          </div>
          <div className="vr-replay-body">
            <ReplaySvg
              data={replayData}
              scrubber={day}
              onJump={(d) => {
                setPlaying(false);
                setDay(d);
              }}
              daySummaries={
                usingRealData ? timelineQuery.data!.day_summaries : undefined
              }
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
                    setDay(holdoutDays - 1);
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
                  setDay(Math.round(x * (holdoutDays - 1)));
                }}
              >
                <div
                  className="vr-scrub-fill"
                  style={{
                    width: `${(day / Math.max(holdoutDays - 1, 1)) * 100}%`,
                  }}
                />
                <div
                  className="vr-scrub-handle"
                  style={{
                    left: `${(day / Math.max(holdoutDays - 1, 1)) * 100}%`,
                  }}
                />
              </div>
              <span className="vr-scrub-day">
                +{day}d / {holdoutDays}d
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
        <DecisionInspector state={decisionState} day={day} holdoutDays={holdoutDays} />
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
                color: 'var(--mint)',
              }}
            >
              {usingRealData && timelineQuery.data?.day_summaries[day]?.portfolio_value != null
                ? `$${Math.round(timelineQuery.data.day_summaries[day].portfolio_value!).toLocaleString()}`
                : `$${Math.round(48000 * (1 + (day / Math.max(holdoutDays, 1)) * 0.02)).toLocaleString()}`}
            </div>
            <div className="micro">
              {usingRealData ? `portfolio value · day +${day}` : `starting $48,000 · day +${day}`}
            </div>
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
              {(() => {
                const closed = replayData.trades.filter(
                  (t) => t.type === 'exit' && t.date <= day,
                );
                const sum = closed.reduce((acc, t) => acc + (t.pnl ?? 0), 0);
                return `${sum >= 0 ? '+' : ''}${sum.toFixed(1)}%`;
              })()}
            </div>
            <div className="micro">
              {replayData.trades.filter((t) => t.type === 'exit' && t.date <= day).length} closed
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
              {replayData.trades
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
        data={replayData}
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
          <EventLog data={replayData} day={day} />
        </div>
      </section>
    </div>
  );
}
