'use client';

/**
 * PerformanceChapter — drill-down body for "Did it work?"
 *
 * Direct port of App B's Performance section (insights.jsx ~line 1012,
 * with components KPIRibbon @101, ReturnsTriple @127, RegimeEquityChart
 * @199). All cells, charts, and segments draw from real
 * BacktestExportSummary + BacktestTrades data — no synthetic stubs.
 *
 * Three sections, App B's narrative arc preserved:
 *
 *   01 Performance overview ─ "The numbers that matter, all at once."
 *      → 10-cell KPI ribbon (Total Return, CAGR, Max DD, Win Rate,
 *        Profit Factor, Sharpe, Sortino, Calmar, Omega, Expectancy)
 *
 *   02 Returns over time ─ "Where did the P&L actually come from?"
 *      → AI-style narrative callout
 *      → 3-card row: monthly bars + cumulative line + realised-P&L
 *        beeswarm
 *
 *   03 Regime-segmented equity ─ "The same chart, colour-coded by
 *      market regime."
 *      → Full-width equity curve split into segments coloured by
 *        the trade's entry-regime, with regime bands behind.
 */

import { useMemo, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useBacktestExport,
  useBacktestTrades,
} from '@/hooks/useBacktestWorkflow';
import type { TradeRecord, Regime } from '@/types/api';

interface PerformanceChapterProps {
  jobId: string | null;
}

// ---------------------------------------------------------------------------
// Regime palette — matches RegimesChapter / RegimeRibbon conventions
// ---------------------------------------------------------------------------

const REGIME_META: Record<
  string,
  { name: string; color: string; key: string }
> = {
  LOW_VOL: { name: 'Low Vol', color: 'oklch(0.78 0.10 220)', key: 'lowvol' },
  NORMAL: { name: 'Normal', color: 'var(--mint)', key: 'normal' },
  HIGH_VOL: { name: 'Elevated Vol', color: 'var(--warn)', key: 'elev' },
  CRISIS: { name: 'Crisis', color: 'var(--alert)', key: 'crisis' },
};

const REGIME_FROM_INT: Record<number, keyof typeof REGIME_META> = {
  0: 'LOW_VOL',
  1: 'NORMAL',
  2: 'HIGH_VOL',
  3: 'CRISIS',
};

function regimeKey(r: Regime | string | null | undefined): string {
  if (r == null) return 'NORMAL';
  if (typeof r === 'number') return REGIME_FROM_INT[r] ?? 'NORMAL';
  return r;
}

function regimeColor(r: Regime | string | null | undefined): string {
  return REGIME_META[regimeKey(r)]?.color ?? 'var(--mint)';
}

// Plain-English descriptions for the hover tooltip — mirrors the
// Market Context REGIME_DESCRIPTIONS pattern but covers the 4-state
// IntEnum used by trade entries instead of the composite key.
const REGIME_DESCRIPTIONS: Record<string, string> = {
  LOW_VOL:
    'Low-volatility regime — calm market with stable trends. Edge typically benign here.',
  NORMAL:
    'Normal volatility — typical market conditions. Most strategies are designed for this state.',
  HIGH_VOL:
    'Elevated volatility — choppy market, larger swings, often regime-transition territory.',
  CRISIS:
    'Crisis volatility — severe stress, abrupt moves, classical regime instability.',
};

// ---------------------------------------------------------------------------
// 01 — KPI Ribbon
// ---------------------------------------------------------------------------

interface KPICell {
  lbl: string;
  val: string;
  tone: 'mint' | 'alert' | '';
}

function KPIRibbon({ cells }: { cells: KPICell[] }) {
  return (
    <div className="ir-kpi-ribbon">
      {cells.map((c, i) => (
        <div key={i} className="ir-kpi-cell">
          <div className="ir-kpi-lbl">{c.lbl}</div>
          <div className={`ir-kpi-val ${c.tone}`}>{c.val}</div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 02 — Returns triple: monthly bars + cumulative line + beeswarm
// ---------------------------------------------------------------------------

interface MonthlyPoint {
  label: string;
  ret: number;
}

function MonthlyReturnsBar({ monthly }: { monthly: MonthlyPoint[] }) {
  if (monthly.length === 0) return null;
  const maxAbs = Math.max(...monthly.map((m) => Math.abs(m.ret))) || 1;
  return (
    <svg viewBox="0 0 480 160" style={{ width: '100%', height: 160 }}>
      <line
        x1="0"
        x2="480"
        y1="80"
        y2="80"
        stroke="var(--hairline-strong)"
        strokeWidth="0.8"
      />
      {monthly.map((m, i) => {
        const x =
          monthly.length === 1
            ? 240
            : 10 + (i / (monthly.length - 1)) * 460;
        const h = (Math.abs(m.ret) / maxAbs) * 65;
        const y = m.ret >= 0 ? 80 - h : 80;
        return (
          <g key={i}>
            <rect
              x={x - 7}
              y={y}
              width="14"
              height={h}
              fill={m.ret >= 0 ? 'var(--mint)' : 'var(--alert)'}
              opacity="0.85"
            />
            {i % Math.max(1, Math.floor(monthly.length / 6)) === 0 && (
              <text
                x={x}
                y={154}
                textAnchor="middle"
                fontSize="8.5"
                fontFamily="var(--f-mono)"
                fill="var(--text-3)"
              >
                {m.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// SortedPnLWaterfall — every trade as a thin bar, sorted ascending by
// realised %, with zero baseline and p5/p50/p95 markers. Replaces the
// beeswarm: cleaner at small size, scales to any trade count, no overlap.
// ---------------------------------------------------------------------------

function SortedPnLWaterfall({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <div
        style={{
          height: 160,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-3)',
          fontFamily: 'var(--f-mono)',
          fontSize: 11,
        }}
      >
        Not enough trades.
      </div>
    );
  }
  const sorted = [...values].sort((a, b) => a - b);
  const W = 480;
  const H = 160;
  const PAD = { l: 8, r: 8, t: 8, b: 26 };
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const min = Math.min(0, ...sorted);
  const max = Math.max(0, ...sorted);
  const range = max - min || 1;
  // Width per bar leaves a 1px gap when possible
  const barW = Math.max(0.6, innerW / sorted.length - 0.6);
  const xOf = (i: number) =>
    PAD.l + (i + 0.5) * (innerW / sorted.length);
  const yOf = (v: number) =>
    PAD.t + (1 - (v - min) / range) * innerH;

  const p5 = sorted[Math.floor(sorted.length * 0.05)];
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
      {/* horizontal gridlines */}
      {[0, 0.25, 0.5, 0.75, 1].map((t, i) => (
        <line
          key={`grid-${i}`}
          x1={PAD.l}
          x2={W - PAD.r}
          y1={PAD.t + t * innerH}
          y2={PAD.t + t * innerH}
          stroke="var(--hairline)"
          strokeWidth="0.5"
          strokeDasharray="1 3"
        />
      ))}

      {/* zero baseline (always rendered — heavier than gridlines) */}
      <line
        x1={PAD.l}
        x2={W - PAD.r}
        y1={yOf(0)}
        y2={yOf(0)}
        stroke="var(--hairline-strong)"
        strokeWidth="0.9"
      />

      {/* one bar per trade, sorted ascending */}
      {sorted.map((v, i) => {
        const x = xOf(i);
        const y = v >= 0 ? yOf(v) : yOf(0);
        const h = Math.abs(yOf(v) - yOf(0));
        return (
          <rect
            key={i}
            x={x - barW / 2}
            y={y}
            width={barW}
            height={h}
            fill={v >= 0 ? 'var(--mint)' : 'var(--alert)'}
            opacity={0.85}
          />
        );
      })}

      {/* min / max labels at extremes */}
      <text
        x={PAD.l}
        y={H - 14}
        textAnchor="start"
        fontSize={9.5}
        fontFamily="var(--f-mono)"
        fill="var(--alert)"
      >
        {sorted[0].toFixed(1)}%
      </text>
      <text
        x={W - PAD.r}
        y={H - 14}
        textAnchor="end"
        fontSize={9.5}
        fontFamily="var(--f-mono)"
        fill="var(--mint)"
      >
        +{sorted[sorted.length - 1].toFixed(1)}%
      </text>

      {/* rank-axis label */}
      <text
        x={W / 2}
        y={H - 2}
        textAnchor="middle"
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        {sorted.length} trades · sorted worst → best
      </text>

      {/* p5 / median / p95 inline markers (small ticks above zero line) */}
      {[
        { v: p5, color: 'var(--alert)' },
        { v: p50, color: 'var(--text-3)' },
        { v: p95, color: 'var(--mint)' },
      ].map((m, i) => {
        // find rank position of this marker
        const rank = sorted.findIndex((x) => x >= m.v);
        if (rank < 0) return null;
        return (
          <line
            key={`mark-${i}`}
            x1={xOf(rank)}
            x2={xOf(rank)}
            y1={PAD.t}
            y2={PAD.t + 6}
            stroke={m.color}
            strokeWidth="1.5"
          />
        );
      })}
    </svg>
  );
}

function CumulativeReturnsLine({ monthly }: { monthly: MonthlyPoint[] }) {
  if (monthly.length === 0) return null;
  let acc = 0;
  const cum = monthly.map((m) => {
    acc += m.ret;
    return acc;
  });
  const maxCum = Math.max(...cum);
  const minCum = Math.min(0, ...cum);
  const range = maxCum - minCum || 1;
  return (
    <svg viewBox="0 0 480 160" style={{ width: '100%', height: 160 }}>
      <line
        x1="0"
        x2="480"
        y1="140"
        y2="140"
        stroke="var(--hairline-strong)"
        strokeWidth="0.8"
      />
      {[0, 0.25, 0.5, 0.75, 1].map((t, i) => (
        <line
          key={i}
          x1="0"
          x2="480"
          y1={140 - t * 120}
          y2={140 - t * 120}
          stroke="var(--hairline)"
          strokeWidth="0.5"
          strokeDasharray="1 3"
        />
      ))}
      <polyline
        points={cum
          .map(
            (c, i) =>
              `${10 + (i / Math.max(1, cum.length - 1)) * 460},${
                140 - ((c - minCum) / range) * 120
              }`,
          )
          .join(' ')}
        fill="none"
        stroke="var(--mint)"
        strokeWidth="1.8"
      />
      <text
        x="6"
        y="20"
        fontSize="11"
        fontFamily="var(--f-mono)"
        fill="var(--mint)"
      >
        {maxCum >= 0 ? '+' : ''}
        {maxCum.toFixed(1)}%
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// 03 — Regime-segmented equity curve
//
// Visual style matched to the Fleet Journey Market Context chart so the
// regime story reads consistently across surfaces:
//
//   ┌─ Card head + legend (regime colour swatches) ────────────────┐
//   ├─ Regime ribbon strip (solid colored blocks, inline labels) ──┤
//   ├─ Main chart ─────────────────────────────────────────────────┤
//   │  • Dashed hairline Y gridlines (5 lines at 0/25/50/75/100%)  │
//   │  • Regime band backgrounds at 12% opacity                    │
//   │  • Inline regime label (mono, bold) at top-centre of band    │
//   │  • Equity polyline split into per-regime coloured segments   │
//   │  • Date X-axis (start/25%/50%/75%/end), % Y-axis             │
//   └─ Rich legend (regime · trades · days) ──────────────────────-┘
//
// Three resolutions of the same regime story — ribbon, band, legend —
// each readable at a different zoom level of the user's eye-scan.
// ---------------------------------------------------------------------------

type RegimeWalkPoint = { date: string; pnl: number; regime: Regime | string | null };

function regimeShortLabel(r: Regime | string | null | undefined): string {
  const k = regimeKey(r);
  switch (k) {
    case 'LOW_VOL':
      return 'LOW VOL';
    case 'NORMAL':
      return 'NORMAL';
    case 'HIGH_VOL':
      return 'ELEV';
    case 'CRISIS':
      return 'CRISIS';
    default:
      return k;
  }
}

function fmtDateTick(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    year: '2-digit',
  });
}

function RegimeEquityChart({ walk }: { walk: RegimeWalkPoint[] }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  if (walk.length < 2) {
    return (
      <div className="ir-equity-card">
        <div
          style={{
            height: 240,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--surface-2)',
            borderRadius: 6,
            color: 'var(--text-3)',
            fontFamily: 'var(--f-mono)',
            fontSize: 11,
          }}
        >
          Need at least 2 trades to draw the regime-segmented equity curve.
        </div>
      </div>
    );
  }

  // ─── Build cumulative equity walk with dates ─────────────────────────────
  let acc = 0;
  const pts = walk.map((w) => {
    acc += w.pnl;
    return { date: w.date, e: acc, rg: w.regime };
  });
  // Anchor at 0 so the first segment starts at the origin (one bar before
  // the first trade — uses the first trade's regime for visual continuity)
  pts.unshift({ date: walk[0].date, e: 0, rg: walk[0].regime });

  // ─── Build regime-keyed segments ─────────────────────────────────────────
  type Seg = {
    rg: Regime | string | null;
    start: number;
    end: number;
    /** Inclusive date span — used for the ribbon strip + inline labels */
    startDate: string;
    endDate: string;
  };
  const segs: Seg[] = [];
  let cur: Seg = {
    rg: pts[0].rg,
    start: 0,
    end: 0,
    startDate: pts[0].date,
    endDate: pts[0].date,
  };
  for (let i = 1; i < pts.length; i++) {
    if (regimeKey(pts[i].rg) !== regimeKey(cur.rg)) {
      cur.end = i;
      cur.endDate = pts[i].date;
      segs.push({ ...cur });
      cur = {
        rg: pts[i].rg,
        start: i,
        end: i,
        startDate: pts[i].date,
        endDate: pts[i].date,
      };
    }
  }
  cur.end = pts.length - 1;
  cur.endDate = pts[pts.length - 1].date;
  segs.push(cur);

  // ─── Per-regime totals for the legend ────────────────────────────────────
  type Tally = { k: string; name: string; color: string; trades: number; days: number };
  const tallyMap = new Map<string, Tally>();
  for (const s of segs) {
    const k = regimeKey(s.rg);
    const tradesInSeg = Math.max(0, s.end - s.start);
    const dms =
      new Date(s.endDate).getTime() - new Date(s.startDate).getTime();
    const days = Math.max(
      1,
      Math.floor(dms / (24 * 3600 * 1000)) + 1,
    );
    const t = tallyMap.get(k) ?? {
      k,
      name: REGIME_META[k]?.name ?? k,
      color: REGIME_META[k]?.color ?? 'var(--mint)',
      trades: 0,
      days: 0,
    };
    t.trades += tradesInSeg;
    t.days += days;
    tallyMap.set(k, t);
  }
  const tallies = Array.from(tallyMap.values()).sort(
    (a, b) => b.trades - a.trades,
  );

  // ─── Chart geometry ──────────────────────────────────────────────────────
  // Plot-area-maximised 2026-05-19: Y-axis title + tick labels live INSIDE
  // the plot area, overlaid on the soft regime tints, so PAD.l can drop
  // to ~10px. PAD.r is just hairline breathing room. Height bumped 20%
  // per user request (240 → 288). Ribbon below is aligned to the plot's
  // exact horizontal extent via PAD-derived percentage margins.
  const W = 920;
  const H = 288;
  const PAD = { l: 10, r: 6, t: 22, b: 32 };
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  // Plot-area-edge percentages used to align the regime ribbon strip to
  // the chart below — same horizontal extent, same x-axis.
  const plotLeftPct = (PAD.l / W) * 100;
  const plotRightPct = (PAD.r / W) * 100;
  const minE = Math.min(0, ...pts.map((p) => p.e)) * 1.05 - 0.5;
  const maxE = Math.max(0, ...pts.map((p) => p.e)) * 1.05 + 0.5;
  const range = maxE - minE || 1;
  const xOf = (i: number) =>
    PAD.l + (i / (pts.length - 1)) * innerW;
  const yOf = (e: number) =>
    PAD.t + (1 - (e - minE) / range) * innerH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = minE + t * range;
    return { y: PAD.t + (1 - t) * innerH, label: v };
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const idx = Math.min(
      pts.length - 1,
      Math.floor(t * (pts.length - 1)),
    );
    return { x: PAD.l + t * innerW, date: pts[idx].date };
  });

  // Total span (in ms) for ribbon proportional sizing
  const totalSpanMs =
    new Date(pts[pts.length - 1].date).getTime() -
      new Date(pts[0].date).getTime() || 1;

  return (
    <div className="ir-equity-card">
      <div className="ir-card-head">
        <div>
          <div className="eyebrow">Regime-segmented equity</div>
          <div className="ir-card-title">
            Strategy P&amp;L coloured by the regime at each trade entry
          </div>
          <div className="ir-regime-legend">
            {tallies.map((t) => (
              <span key={t.k}>
                <i style={{ background: t.color }} />
                {t.name}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ── Regime ribbon strip — solid colored blocks proportional to days ── */}
      <div
        className="ir-equity-ribbon"
        style={{
          marginLeft: `${plotLeftPct}%`,
          marginRight: `${plotRightPct}%`,
        }}
      >
        {segs.map((s, i) => {
          const segMs =
            new Date(s.endDate).getTime() - new Date(s.startDate).getTime();
          const pct = (Math.max(1, segMs) / totalSpanMs) * 100;
          const k = regimeKey(s.rg);
          const longLabel = REGIME_META[k]?.name ?? k;
          const shortLabel = regimeShortLabel(s.rg);
          return (
            <div
              key={`rib-${i}`}
              className="ir-equity-ribbon-seg"
              style={{
                width: `${Math.max(0.5, pct)}%`,
                background: regimeColor(s.rg),
              }}
              title={`${longLabel} · ${s.startDate} → ${s.endDate}`}
            >
              {pct > 10 ? longLabel : pct > 4 ? shortLabel : ''}
            </div>
          );
        })}
      </div>

      {/* ── Main chart (with hover crosshair + tooltip) ─────────────────── */}
      <div className="ir-equity-chart-wrap" ref={wrapRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        // width: 100% + aspect-ratio = SVG element matches viewBox
        // aspect, so default preserveAspectRatio (xMidYMid meet) fills
        // the element box with NO letterboxing AND no stretch-distortion.
        // height auto-computes from width × (H / W).
        style={{
          width: '100%',
          height: 'auto',
          aspectRatio: `${W} / ${H}`,
          display: 'block',
        }}
        onMouseMove={(e) => {
          const svg = svgRef.current;
          const wrap = wrapRef.current;
          if (!svg || !wrap) return;
          const rect = svg.getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          const clientX = e.clientX - rect.left;
          // Map rendered-pixel X to viewBox X coord, then to point index
          const vbX = (clientX / rect.width) * W;
          if (vbX < PAD.l || vbX > W - PAD.r) {
            setHoverIdx(null);
            return;
          }
          const idx = Math.round(((vbX - PAD.l) / innerW) * (pts.length - 1));
          setHoverIdx(Math.max(0, Math.min(pts.length - 1, idx)));
          setHoverPos({
            x: e.clientX - wrapRect.left,
            y: e.clientY - wrapRect.top,
          });
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Regime band backgrounds — Market Context style:
            12% fill + dashed regime-coloured border at 25% stroke opacity.
            Fill and stroke opacities are independent (vs single opacity attr)
            so the dashed frame stays visible while the fill stays soft. */}
        {segs.map((s, i) => (
          <rect
            key={`band-${i}`}
            x={xOf(s.start)}
            y={PAD.t}
            width={xOf(s.end) - xOf(s.start)}
            height={innerH}
            fill={regimeColor(s.rg)}
            fillOpacity={0.12}
            stroke={regimeColor(s.rg)}
            strokeOpacity={0.25}
            strokeWidth={1}
            strokeDasharray="2 4"
          />
        ))}
        {/* Inline regime label at top-centre of each band (Market Context style) */}
        {segs.map((s, i) => {
          const xStart = xOf(s.start);
          const xEnd = xOf(s.end);
          const bw = xEnd - xStart;
          if (bw < 30) return null;
          return (
            <text
              key={`bandlabel-${i}`}
              x={(xStart + xEnd) / 2}
              y={PAD.t + 11}
              textAnchor="middle"
              fontSize={10}
              fontFamily="var(--f-mono)"
              fontWeight={600}
              fill={regimeColor(s.rg)}
              opacity={0.85}
            >
              {bw > 80
                ? REGIME_META[regimeKey(s.rg)]?.name ?? regimeKey(s.rg)
                : regimeShortLabel(s.rg)}
            </text>
          );
        })}
        {/* Y gridlines (dashed, Recharts-style) */}
        {yTicks.map((t, i) => (
          <line
            key={`grid-${i}`}
            x1={PAD.l}
            x2={W - PAD.r}
            y1={t.y}
            y2={t.y}
            stroke="var(--hairline)"
            strokeWidth="0.5"
            strokeDasharray="3 3"
          />
        ))}
        {/* Y-axis tick labels — overlaid INSIDE the plot area at the
            left edge so the plot can fill the SVG's full horizontal
            extent without claiming left-padding. Mono, --text-3, with
            a thin bg-coloured stroke as a 'paint-order' halo so the
            text stays legible over the soft regime band fills. */}
        {yTicks.map((t, i) => (
          <text
            key={`ylab-${i}`}
            x={PAD.l + 4}
            y={t.y + 3}
            textAnchor="start"
            fontSize={9.5}
            fontFamily="var(--f-mono)"
            fill="var(--text-3)"
            stroke="var(--surface)"
            strokeWidth={3}
            paintOrder="stroke fill"
          >
            {t.label >= 0 ? '+' : ''}
            {t.label.toFixed(1)}%
          </text>
        ))}
        {/* Zero line when zero is in range */}
        {minE <= 0 && maxE >= 0 && (
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={yOf(0)}
            y2={yOf(0)}
            stroke="var(--hairline-strong)"
            strokeWidth="0.9"
          />
        )}
        {/* Equity polyline split per regime, coloured by regime */}
        {segs.map((s, i) => {
          const segPts: string[] = [];
          for (let j = s.start; j <= s.end; j++) {
            segPts.push(`${xOf(j)},${yOf(pts[j].e)}`);
          }
          return (
            <polyline
              key={`line-${i}`}
              points={segPts.join(' ')}
              fill="none"
              stroke={regimeColor(s.rg)}
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
        {/* X-axis tick labels (5 ticks formatted "MMM YY"), positioned
            just below the chart bottom edge */}
        {xTicks.map((t, i) => (
          <text
            key={`xlab-${i}`}
            x={t.x}
            y={H - PAD.b + 14}
            textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
            fontSize={9.5}
            fontFamily="var(--f-mono)"
            fill="var(--text-3)"
          >
            {fmtDateTick(t.date)}
          </text>
        ))}

        {/* Y-axis title — horizontal annotation inside the SVG's top
            margin (above the plot's first gridline). Anchored to the
            left, so the plot below it can run edge-to-edge. */}
        <text
          x={PAD.l + 4}
          y={PAD.t - 8}
          textAnchor="start"
          fontSize={9}
          fontFamily="var(--f-mono)"
          fontWeight={600}
          fill="var(--text-2)"
          letterSpacing="0.08em"
        >
          CUMULATIVE P&amp;L (%)
        </text>

        {/* X-axis title — horizontal, tucked just below the date tick
            row. Compact font keeps PAD.b small. */}
        <text
          x={PAD.l + innerW / 2}
          y={H - 4}
          textAnchor="middle"
          fontSize={9}
          fontFamily="var(--f-mono)"
          fontWeight={600}
          fill="var(--text-2)"
          letterSpacing="0.08em"
        >
          TRADE EXIT DATE
        </text>

        {/* Hover crosshair + highlight dot (Market Context tooltip parity) */}
        {hoverIdx != null && (
          <>
            <line
              x1={xOf(hoverIdx)}
              x2={xOf(hoverIdx)}
              y1={PAD.t}
              y2={H - PAD.b}
              stroke="var(--text-3)"
              strokeWidth={1}
              strokeDasharray="2 3"
              opacity={0.55}
              pointerEvents="none"
            />
            <circle
              cx={xOf(hoverIdx)}
              cy={yOf(pts[hoverIdx].e)}
              r={5}
              fill={regimeColor(pts[hoverIdx].rg)}
              stroke="var(--bg)"
              strokeWidth={2}
              pointerEvents="none"
            />
          </>
        )}
      </svg>

      {/* Hover tooltip — mirrors Market Context's RegimeTooltipRow:
          mono header (date + cumulative equity), regime dot + scope label,
          regime name, italic description. */}
      {hoverIdx != null && hoverPos && (
        (() => {
          const p = pts[hoverIdx];
          const k = regimeKey(p.rg);
          const meta = REGIME_META[k];
          const desc = REGIME_DESCRIPTIONS[k] ?? '';
          // Anchor tooltip away from cursor; flip to left side if too close to right edge.
          const wrapWidth = wrapRef.current?.offsetWidth ?? 920;
          const TIP_W = 260;
          const leftOf =
            hoverPos.x + 16 + TIP_W > wrapWidth
              ? hoverPos.x - 16 - TIP_W
              : hoverPos.x + 16;
          return (
            <div
              className="ir-equity-tooltip"
              style={{
                left: Math.max(0, leftOf),
                top: Math.max(0, hoverPos.y - 12),
              }}
            >
              <div className="head">
                <span className="date">{p.date || '—'}</span>
                <span className={`eq ${p.e >= 0 ? 'pos' : 'neg'}`}>
                  {p.e >= 0 ? '+' : ''}
                  {p.e.toFixed(2)}%
                </span>
              </div>
              <div className="body">
                <span
                  className="dot"
                  style={{ background: meta?.color ?? 'var(--mint)' }}
                />
                <div className="info">
                  <div className="scope">Regime · entry state</div>
                  <div className="label">{meta?.name ?? k}</div>
                  {desc && <div className="desc">{desc}</div>}
                </div>
              </div>
            </div>
          );
        })()
      )}
      </div>

      {/* ── Rich regime legend (name · trades · days) ───────────────────── */}
      <div className="ir-equity-legend">
        <span className="lbl">Regimes observed</span>
        {tallies.map((t) => (
          <span key={t.k} className="ir-equity-legend-item">
            <i style={{ background: t.color }} />
            <span className="name">{t.name}</span>
            <span className="qty">
              {t.trades}t · {t.days}d
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function PerformanceChapter({ jobId }: PerformanceChapterProps) {
  const { data: report, isLoading: reportLoading } = useBacktestExport(
    jobId,
    !!jobId,
  );
  const { data: trades = [], isLoading: tradesLoading } = useBacktestTrades(
    jobId,
    !!jobId,
  );
  const s = report?.executive_summary;
  const isLoading = reportLoading || tradesLoading;

  // ─── KPI Ribbon cells from executive_summary ───────────────────────────────
  const kpiCells: KPICell[] = useMemo(() => {
    const fmtPct = (v: number | null | undefined, signed = true) =>
      v == null
        ? '—'
        : `${signed && v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
    const fmtNum = (v: number | null | undefined) =>
      v == null ? '—' : v.toFixed(2);
    return [
      {
        lbl: 'Total Return',
        val: fmtPct(s?.total_return_pct, true),
        tone: (s?.total_return_pct ?? 0) >= 0 ? 'mint' : 'alert',
      },
      {
        lbl: 'CAGR',
        val: fmtPct(s?.cagr_pct, true),
        tone: (s?.cagr_pct ?? 0) >= 0 ? 'mint' : 'alert',
      },
      {
        lbl: 'Max DD',
        val: fmtPct(s?.max_drawdown_pct, false),
        tone: 'alert',
      },
      {
        lbl: 'Win Rate',
        val: s?.win_rate != null ? `${(s.win_rate * 100).toFixed(1)}%` : '—',
        tone: (s?.win_rate ?? 0) >= 0.5 ? 'mint' : '',
      },
      {
        lbl: 'Profit Factor',
        val: fmtNum(s?.profit_factor),
        tone: (s?.profit_factor ?? 0) >= 1 ? 'mint' : 'alert',
      },
      {
        lbl: 'Sharpe',
        val: fmtNum(s?.sharpe_ratio),
        tone: (s?.sharpe_ratio ?? 0) >= 1 ? 'mint' : '',
      },
      {
        lbl: 'Sortino',
        val: fmtNum(s?.sortino_ratio),
        tone: (s?.sortino_ratio ?? 0) >= 1 ? 'mint' : '',
      },
      {
        lbl: 'Calmar',
        val: fmtNum(s?.calmar_ratio),
        tone: (s?.calmar_ratio ?? 0) >= 1 ? 'mint' : '',
      },
      {
        lbl: 'Omega',
        val: fmtNum(s?.omega_ratio),
        tone: (s?.omega_ratio ?? 0) >= 1 ? 'mint' : '',
      },
      {
        lbl: 'Expectancy',
        val: fmtPct(s?.expectancy_pct, true),
        tone: (s?.expectancy_pct ?? 0) >= 0 ? 'mint' : 'alert',
      },
    ];
  }, [s]);

  // ─── Monthly returns derived from trades grouped by exit-month ─────────────
  const monthly: MonthlyPoint[] = useMemo(() => {
    if (trades.length === 0) return [];
    const buckets = new Map<string, number>();
    for (const t of trades) {
      const date = t.exit_date ?? t.entry_date;
      if (!date || t.realized_pnl_pct == null) continue;
      const ym = date.slice(0, 7); // YYYY-MM
      buckets.set(ym, (buckets.get(ym) ?? 0) + t.realized_pnl_pct);
    }
    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, ret]) => ({
        label: ym.slice(2).replace('-', '/'),
        ret,
      }));
  }, [trades]);

  // ─── Trade-walk for beeswarm + regime equity ───────────────────────────────
  const tradePnls = useMemo(
    () =>
      trades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null),
    [trades],
  );

  const sortedTrades: TradeRecord[] = useMemo(
    () =>
      [...trades]
        .filter((t) => t.realized_pnl_pct != null)
        .sort((a, b) => {
          const ad = a.exit_date ?? a.entry_date ?? '';
          const bd = b.exit_date ?? b.entry_date ?? '';
          return ad.localeCompare(bd);
        }),
    [trades],
  );

  const equityWalk = useMemo(
    () =>
      sortedTrades.map((t) => ({
        date: t.exit_date ?? t.entry_date ?? '',
        pnl: t.realized_pnl_pct ?? 0,
        regime: t.entry_regime,
      })),
    [sortedTrades],
  );

  const cumulativeReturn = useMemo(
    () => tradePnls.reduce((acc, v) => acc + v, 0),
    [tradePnls],
  );
  const positiveMonthsPct =
    monthly.length > 0
      ? (monthly.filter((m) => m.ret > 0).length / monthly.length) * 100
      : 0;

  // ─── Narrative for the AI-style callout ────────────────────────────────────
  const narrative = (() => {
    if (trades.length === 0) {
      return 'No closed trades yet — performance narrative will populate once the backtest completes.';
    }
    const cumPct = cumulativeReturn.toFixed(1);
    const posMonths = monthly.filter((m) => m.ret > 0).length;
    const totalMonths = monthly.length;
    const direction = cumulativeReturn >= 0 ? 'gained' : 'lost';
    return (
      `Strategy ${direction} ${Math.abs(cumulativeReturn).toFixed(1)}% cumulative across ${trades.length} closed trades over ` +
      `${totalMonths} months. ${posMonths}/${totalMonths} months were positive (${positiveMonthsPct.toFixed(0)}%). ` +
      `${posMonths < totalMonths * 0.5 ? 'Below half of months produced gains — concentration in winning months matters.' : 'Most months contributed positively — the edge is broadly distributed across time.'}`
    );
  })();

  if (isLoading) {
    return (
      <section className="ir-section">
        <Skeleton className="h-[600px] w-full" />
      </section>
    );
  }

  return (
    <>
      {/* 01 — Performance overview */}
      <section className="ir-section">
        <div className="ir-section-head">
          <div>
            <div className="eyebrow">Performance overview</div>
            <h2 className="ir-h2">The numbers that matter, all at once</h2>
          </div>
        </div>
        <KPIRibbon cells={kpiCells} />
      </section>

      {/* 02 — Returns over time */}
      <section className="ir-section">
        <div className="ir-section-head">
          <div>
            <div className="eyebrow">Returns over time</div>
            <h2 className="ir-h2">Where did the P&amp;L actually come from?</h2>
          </div>
        </div>
        <div
          className="v3-card"
          style={{ borderLeft: '2px solid var(--mint)' }}
        >
          <div className="v3-card-body">
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              Returns narrative
            </div>
            <p
              style={{
                fontFamily: 'var(--f-display)',
                fontStyle: 'italic',
                fontSize: 15,
                lineHeight: 1.55,
                color: 'var(--text)',
                margin: 0,
              }}
            >
              {narrative}
            </p>
            <div className="ir-refs">
              <span>
                {cumulativeReturn >= 0 ? '+' : ''}
                {cumulativeReturn.toFixed(1)}% cumulative
              </span>
              <span>
                {monthly.filter((m) => m.ret > 0).length}/{monthly.length}{' '}
                months positive
              </span>
              <span>{tradePnls.length} closed trades</span>
            </div>
          </div>
        </div>

        <div className="ir-returns-row">
          <div className="ir-card">
            <div className="ir-card-head">
              <div>
                <div className="eyebrow">Monthly returns</div>
                <div className="ir-card-title">
                  {monthly.length}-month bar chart
                </div>
              </div>
            </div>
            <MonthlyReturnsBar monthly={monthly} />
          </div>

          <div className="ir-card">
            <div className="ir-card-head">
              <div>
                <div className="eyebrow">Cumulative returns</div>
                <div className="ir-card-title">Running total %</div>
              </div>
            </div>
            <CumulativeReturnsLine monthly={monthly} />
          </div>

          <div className="ir-card">
            <div className="ir-card-head">
              <div>
                <div className="eyebrow">Realised P&amp;L profile</div>
                <div className="ir-card-title">
                  Trades ranked by P&amp;L · worst to best
                </div>
              </div>
            </div>
            <SortedPnLWaterfall values={tradePnls} />
            <div className="ir-mini-legend">
              <span className="dot alert" />
              losses {tradePnls.filter((v) => v < 0).length}
              <span className="dot mint" style={{ marginLeft: 10 }} />
              wins {tradePnls.filter((v) => v >= 0).length}
              <span
                style={{
                  marginLeft: 'auto',
                  fontFamily: 'var(--f-mono)',
                  color: 'var(--text-3)',
                  fontSize: 10,
                }}
              >
                ticks above zero: p5 / median / p95
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 03 — Regime-segmented equity */}
      <section className="ir-section">
        <div className="ir-section-head">
          <div>
            <div className="eyebrow">Regime-segmented equity</div>
            <h2 className="ir-h2">
              The same chart, colour-coded by market regime
            </h2>
          </div>
        </div>
        <RegimeEquityChart walk={equityWalk} />
      </section>
    </>
  );
}
