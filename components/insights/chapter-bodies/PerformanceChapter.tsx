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

import { useMemo } from 'react';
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
// ---------------------------------------------------------------------------

function RegimeEquityChart({
  walk,
}: {
  walk: Array<{ pnl: number; regime: Regime | string | null }>;
}) {
  if (walk.length < 2) {
    return (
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
    );
  }

  // Build cumulative equity series + per-point regime label
  let acc = 0;
  const pts = walk.map((w) => {
    acc += w.pnl;
    return { e: acc, rg: w.regime };
  });
  // Anchor at 0 so the first segment starts at the origin
  pts.unshift({ e: 0, rg: pts[0].rg });

  const W = 920;
  const H = 240;
  const PAD = { l: 36, r: 12, t: 16, b: 24 };
  const minE = Math.min(...pts.map((p) => p.e)) * 1.05 - 0.5;
  const maxE = Math.max(...pts.map((p) => p.e)) * 1.05 + 0.5;
  const range = maxE - minE || 1;
  const xOf = (i: number) =>
    PAD.l + (i / (pts.length - 1)) * (W - PAD.l - PAD.r);
  const yOf = (e: number) =>
    PAD.t + (1 - (e - minE) / range) * (H - PAD.t - PAD.b);

  // Build regime-keyed segments
  type Seg = { rg: Regime | string | null; start: number; end: number };
  const segs: Seg[] = [];
  let cur: Seg = { rg: pts[0].rg, start: 0, end: 0 };
  for (let i = 1; i < pts.length; i++) {
    if (regimeKey(pts[i].rg) !== regimeKey(cur.rg)) {
      cur.end = i;
      segs.push({ ...cur });
      cur = { rg: pts[i].rg, start: i, end: i };
    }
  }
  cur.end = pts.length - 1;
  segs.push(cur);

  // Regime usage counts (for legend)
  const usedRegimes = Array.from(
    new Set(segs.map((s) => regimeKey(s.rg))),
  );

  return (
    <div className="ir-equity-card">
      <div className="ir-card-head">
        <div>
          <div className="eyebrow">Regime-segmented equity</div>
          <div className="ir-card-title">
            Strategy P&amp;L coloured by the regime at each trade entry
          </div>
          <div className="ir-regime-legend">
            {usedRegimes.map((k) => (
              <span key={k}>
                <i style={{ background: REGIME_META[k]?.color ?? 'var(--mint)' }} />
                {REGIME_META[k]?.name ?? k}
              </span>
            ))}
          </div>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 240 }}>
        {/* Regime band backgrounds */}
        {segs.map((s, i) => (
          <rect
            key={`band-${i}`}
            x={xOf(s.start)}
            y={PAD.t}
            width={xOf(s.end) - xOf(s.start)}
            height={H - PAD.t - PAD.b}
            fill={regimeColor(s.rg)}
            opacity="0.10"
          />
        ))}
        {/* Y gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t, i) => (
          <line
            key={`grid-${i}`}
            x1={PAD.l}
            x2={W - PAD.r}
            y1={PAD.t + t * (H - PAD.t - PAD.b)}
            y2={PAD.t + t * (H - PAD.t - PAD.b)}
            stroke="var(--hairline)"
            strokeDasharray="1 3"
          />
        ))}
        {/* Zero line if zero is in range */}
        {minE <= 0 && maxE >= 0 && (
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={yOf(0)}
            y2={yOf(0)}
            stroke="var(--hairline-strong)"
            strokeWidth="0.8"
            strokeDasharray="2 4"
          />
        )}
        {/* Equity polyline split per segment, coloured by regime */}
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
              strokeWidth="2"
            />
          );
        })}
        {/* Y-axis labels (min/max) */}
        <text
          x={PAD.l - 6}
          y={PAD.t + 4}
          textAnchor="end"
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {maxE >= 0 ? '+' : ''}
          {maxE.toFixed(1)}%
        </text>
        <text
          x={PAD.l - 6}
          y={H - PAD.b}
          textAnchor="end"
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {minE.toFixed(1)}%
        </text>
      </svg>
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
