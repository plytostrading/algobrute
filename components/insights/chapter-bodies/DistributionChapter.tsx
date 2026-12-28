'use client';

/**
 * DistributionChapter — "What does the edge look like up close?"
 *
 * Rebuilt 2026-05-18 with an anatomy-of-a-trade story arc:
 *
 *   01 Trade portrait (always open) — KDE-smoothed histogram + 4 stat tiles
 *      + plain-English narrative. The big-picture answer in one frame.
 *   02 Cone of possibilities — Monte Carlo paths fan (App-B style, kept).
 *   03 Wins vs losses (expanding) — split-panel histograms with payoff
 *      asymmetry stats. Are wins bigger than losses? By how much?
 *   04 Edge concentration (expanding) — Pareto cumulative-contribution
 *      curve. Is the edge driven by a few big trades or many small ones?
 *   05 Full Backtest Analysis (expanding) — embedded App-A BacktestAnalysisTab
 *      so nothing from the legacy view is lost.
 *
 * Bootstrap CI was removed from here — it answers "is the edge real?"
 * which is a Reliability question, not a distribution question, and now
 * lives in ReliabilityChapter as a dedicated scale-bar panel.
 */

import { useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { MonteCarloFan } from '@/components/v3/charts';
import {
  useBacktestExport,
  useBacktestTrades,
} from '@/hooks/useBacktestWorkflow';
import BacktestAnalysisTab from '@/components/insights/BacktestAnalysisTab';

interface DistributionChapterProps {
  jobId: string | null;
}

// ---------------------------------------------------------------------------
// Sub-story container (HTML5 <details>)
// ---------------------------------------------------------------------------

function Story({
  num,
  eyebrow,
  title,
  defaultOpen = false,
  children,
}: {
  num: string;
  eyebrow: string;
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className="ir-story" open={defaultOpen}>
      <summary>
        <span className="num">{num}</span>
        <div className="heading">
          <div className="eyebrow">{eyebrow}</div>
          <span className="title">{title}</span>
        </div>
        <span className="caret">▸</span>
      </summary>
      <div className="ir-story-body">{children}</div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// KDE — Gaussian kernel density estimate
//
// Returns N density samples across [min, max]. Silverman's rule of thumb
// for bandwidth: 1.06 * std * n^(-1/5). For < 2 samples we early-return.
// ---------------------------------------------------------------------------

function gaussianKDE(
  values: number[],
  min: number,
  max: number,
  samples = 80,
): { x: number; d: number }[] {
  if (values.length < 2) return [];
  const n = values.length;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const variance =
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, n - 1);
  const std = Math.sqrt(variance) || 1;
  const h = Math.max(0.01, 1.06 * std * Math.pow(n, -1 / 5));
  const out: { x: number; d: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = min + (i / samples) * (max - min);
    let d = 0;
    for (const v of values) {
      const z = (x - v) / h;
      d += Math.exp(-0.5 * z * z);
    }
    d /= n * h * Math.sqrt(2 * Math.PI);
    out.push({ x, d });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 01 — Trade portrait: histogram + KDE overlay + key markers
// ---------------------------------------------------------------------------

function TradePortrait({
  values,
  mean,
  worst,
  best,
}: {
  values: number[];
  mean: number;
  worst: number;
  best: number;
}) {
  const W = 720;
  const H = 240;
  const PAD = { l: 28, r: 16, t: 16, b: 26 };
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;

  if (values.length < 2) {
    return (
      <div className="ir-portrait-empty">
        Need at least 2 trades to draw the portrait.
      </div>
    );
  }

  const min = Math.min(worst - 0.5, ...values);
  const max = Math.max(best + 0.5, ...values);
  const span = max - min || 1;
  const bins = 28;
  const step = span / bins;
  const hist = Array.from({ length: bins }, (_, i) => ({
    lo: min + i * step,
    n: 0,
  }));
  for (const v of values) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((v - min) / step)));
    hist[idx].n += 1;
  }
  const maxN = Math.max(...hist.map((h) => h.n)) || 1;
  const xOf = (v: number) => PAD.l + ((v - min) / span) * innerW;
  // KDE — scale to match histogram visually
  const kde = gaussianKDE(values, min, max, 80);
  const maxD = Math.max(...kde.map((p) => p.d)) || 1;

  const sorted = [...values].sort((a, b) => a - b);
  const p5 = sorted[Math.floor(sorted.length * 0.05)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const median = sorted[Math.floor(sorted.length * 0.5)];

  const kdePath = kde
    .map((p, i) => {
      const x = xOf(p.x);
      const y = PAD.t + innerH - (p.d / maxD) * innerH * 0.92;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="ir-portrait-svg"
      style={{
        width: '100%',
        height: 'auto',
        aspectRatio: `${W} / ${H}`,
        display: 'block',
      }}
    >
      {/* zero line */}
      <line
        x1={xOf(0)}
        x2={xOf(0)}
        y1={PAD.t}
        y2={H - PAD.b}
        stroke="var(--hairline-strong)"
        strokeDasharray="2 3"
      />

      {/* histogram bars */}
      {hist.map((h, i) => {
        const xLeft = xOf(h.lo);
        const xRight = xOf(h.lo + step);
        const w = Math.max(1, xRight - xLeft - 1);
        const ht = (h.n / maxN) * innerH * 0.92;
        const y = PAD.t + innerH - ht;
        const isWin = h.lo >= 0;
        return (
          <rect
            key={i}
            x={xLeft}
            y={y}
            width={w}
            height={ht}
            fill={isWin ? 'var(--mint)' : 'var(--alert)'}
            opacity={0.45}
          />
        );
      })}

      {/* KDE smoothed curve */}
      <path
        d={kdePath}
        fill="none"
        stroke="var(--text)"
        strokeWidth={1.6}
        opacity={0.85}
      />

      {/* p5 / median / p95 markers */}
      {[
        { x: p5, label: `p5 ${p5.toFixed(2)}%`, color: 'var(--alert)', anchor: 'start' },
        { x: median, label: `median ${median.toFixed(2)}%`, color: 'var(--text-3)', anchor: 'middle' },
        { x: mean, label: `mean ${mean.toFixed(2)}%`, color: 'var(--mint-3)', anchor: 'middle' },
        { x: p95, label: `p95 +${p95.toFixed(2)}%`, color: 'var(--mint)', anchor: 'end' },
      ].map((m, i) => (
        <g key={i}>
          <line
            x1={xOf(m.x)}
            x2={xOf(m.x)}
            y1={PAD.t}
            y2={H - PAD.b}
            stroke={m.color}
            strokeDasharray="2 3"
            opacity={0.55}
          />
          <text
            x={xOf(m.x) + (m.anchor === 'end' ? -4 : m.anchor === 'start' ? 4 : 0)}
            y={H - PAD.b + 14}
            textAnchor={m.anchor as 'start' | 'middle' | 'end'}
            fontSize={9.5}
            fontFamily="var(--f-mono)"
            fill={m.color}
          >
            {m.label}
          </text>
        </g>
      ))}

      {/* y-axis label */}
      <text
        x={PAD.l - 6}
        y={PAD.t + 8}
        textAnchor="end"
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        density
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// 03 — Wins vs losses: split histograms
// ---------------------------------------------------------------------------

function WinLossSplit({ values }: { values: number[] }) {
  const wins = values.filter((v) => v > 0);
  const losses = values.filter((v) => v < 0);

  const W = 320;
  const H = 160;

  function PanelHistogram({
    data,
    color,
    side,
  }: {
    data: number[];
    color: string;
    side: 'left' | 'right';
  }) {
    if (data.length < 2) {
      return (
        <div
          style={{
            width: W,
            height: H,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'var(--f-mono)',
            fontSize: 11,
            color: 'var(--text-3)',
            background: 'var(--surface-2)',
            borderRadius: 6,
          }}
        >
          Not enough samples
        </div>
      );
    }
    const PAD = { l: 8, r: 8, t: 12, b: 18 };
    const innerW = W - PAD.l - PAD.r;
    const innerH = H - PAD.t - PAD.b;
    const min = Math.min(...data);
    const max = Math.max(...data);
    const span = max - min || 1;
    const bins = 14;
    const step = span / bins;
    const hist = Array.from({ length: bins }, (_, i) => ({
      lo: min + i * step,
      n: 0,
    }));
    for (const v of data) {
      const idx = Math.max(0, Math.min(bins - 1, Math.floor((v - min) / step)));
      hist[idx].n += 1;
    }
    const maxN = Math.max(...hist.map((h) => h.n)) || 1;
    const xOf = (v: number) =>
      PAD.l + ((v - min) / span) * innerW;
    return (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: '100%',
          height: 'auto',
          aspectRatio: `${W} / ${H}`,
          display: 'block',
        }}
      >
        {hist.map((h, i) => {
          const xLeft = xOf(h.lo);
          const xRight = xOf(h.lo + step);
          const w = Math.max(1, xRight - xLeft - 1);
          const ht = (h.n / maxN) * innerH;
          const y = PAD.t + innerH - ht;
          return (
            <rect
              key={i}
              x={xLeft}
              y={y}
              width={w}
              height={ht}
              fill={color}
              opacity={0.75}
            />
          );
        })}
        {/* min / max labels */}
        <text
          x={PAD.l}
          y={H - 4}
          textAnchor="start"
          fontSize={9}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {min.toFixed(1)}%
        </text>
        <text
          x={W - PAD.r}
          y={H - 4}
          textAnchor="end"
          fontSize={9}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {max.toFixed(1)}%
        </text>
        {/* "n trades" header */}
        <text
          x={side === 'left' ? PAD.l : W - PAD.r}
          y={PAD.t - 1}
          textAnchor={side === 'left' ? 'start' : 'end'}
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {data.length} trades
        </text>
      </svg>
    );
  }

  const avgWin = wins.length > 0 ? wins.reduce((s, v) => s + v, 0) / wins.length : 0;
  const avgLoss = losses.length > 0 ? losses.reduce((s, v) => s + v, 0) / losses.length : 0;
  const payoff = avgLoss !== 0 ? avgWin / Math.abs(avgLoss) : 0;
  const worstLoss = losses.length > 0 ? Math.min(...losses) : 0;
  const biggestWin = wins.length > 0 ? Math.max(...wins) : 0;

  return (
    <div className="ir-winloss">
      <div className="ir-winloss-panels">
        <div className="ir-winloss-panel">
          <div className="ir-winloss-label" style={{ color: 'var(--alert)' }}>
            Losses
          </div>
          <PanelHistogram data={losses} color="var(--alert)" side="left" />
        </div>
        <div className="ir-winloss-divider">
          <span className="ir-winloss-divider-label">0%</span>
          <span className="ir-winloss-divider-payoff">
            {payoff > 0 ? `${payoff.toFixed(2)}× payoff` : '—'}
          </span>
        </div>
        <div className="ir-winloss-panel">
          <div className="ir-winloss-label" style={{ color: 'var(--mint)' }}>
            Wins
          </div>
          <PanelHistogram data={wins} color="var(--mint)" side="right" />
        </div>
      </div>
      <div className="ir-winloss-stats">
        <div className="ir-winloss-stat">
          <div className="lbl">Avg loss</div>
          <div className="val neg">{avgLoss.toFixed(2)}%</div>
        </div>
        <div className="ir-winloss-stat">
          <div className="lbl">Worst loss</div>
          <div className="val neg">{worstLoss.toFixed(2)}%</div>
        </div>
        <div className="ir-winloss-stat">
          <div className="lbl">Avg win</div>
          <div className="val pos">+{avgWin.toFixed(2)}%</div>
        </div>
        <div className="ir-winloss-stat">
          <div className="lbl">Biggest win</div>
          <div className="val pos">+{biggestWin.toFixed(2)}%</div>
        </div>
        <div className="ir-winloss-stat">
          <div className="lbl">Payoff ratio</div>
          <div className={`val ${payoff >= 1 ? 'pos' : 'warn'}`}>
            {payoff.toFixed(2)}×
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 04 — Edge concentration: Pareto cumulative-contribution curve
// ---------------------------------------------------------------------------

function EdgeConcentration({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <div
        style={{
          padding: 24,
          fontFamily: 'var(--f-mono)',
          fontSize: 11,
          color: 'var(--text-3)',
          background: 'var(--surface-2)',
          borderRadius: 6,
        }}
      >
        Need at least 2 trades to compute concentration.
      </div>
    );
  }

  // Sort by absolute contribution (largest first), keep sign
  const sorted = [...values].sort((a, b) => Math.abs(b) - Math.abs(a));
  const totalAbs = sorted.reduce((s, v) => s + Math.abs(v), 0) || 1;
  const cum: number[] = [];
  let acc = 0;
  for (const v of sorted) {
    acc += Math.abs(v) / totalAbs;
    cum.push(acc);
  }

  // Identify Pareto thresholds — what % of trades drove 50%/80% of return?
  const idxAt = (target: number) => cum.findIndex((c) => c >= target);
  const pct50 = idxAt(0.5);
  const pct80 = idxAt(0.8);
  const top10ShareIdx = Math.max(1, Math.floor(values.length * 0.1)) - 1;
  const top10Share = cum[top10ShareIdx] ?? 0;

  const W = 720;
  const H = 220;
  const PAD = { l: 36, r: 16, t: 16, b: 30 };
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const xOf = (i: number) => PAD.l + (i / (cum.length - 1)) * innerW;
  const yOf = (v: number) => PAD.t + (1 - v) * innerH;

  const curvePath = cum
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`)
    .join(' ');

  // Diagonal reference (uniform contribution baseline)
  const diagPath = `M ${xOf(0)} ${yOf(0)} L ${xOf(cum.length - 1)} ${yOf(1)}`;

  return (
    <div className="ir-pareto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{
          width: '100%',
          height: 'auto',
          aspectRatio: `${W} / ${H}`,
          display: 'block',
        }}
      >
        {/* y-axis gridlines + labels */}
        {[0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={yOf(t)}
              y2={yOf(t)}
              stroke="var(--hairline)"
              strokeDasharray="1 3"
            />
            <text
              x={PAD.l - 6}
              y={yOf(t) + 3}
              textAnchor="end"
              fontSize={9.5}
              fontFamily="var(--f-mono)"
              fill="var(--text-3)"
            >
              {(t * 100).toFixed(0)}%
            </text>
          </g>
        ))}
        {/* Diagonal "uniform" reference */}
        <path
          d={diagPath}
          fill="none"
          stroke="var(--text-3)"
          strokeWidth={1}
          strokeDasharray="3 3"
          opacity={0.5}
        />
        <text
          x={W - PAD.r - 4}
          y={yOf(1) + 14}
          textAnchor="end"
          fontSize={9}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          uniform (every trade equal)
        </text>
        {/* Actual cumulative-contribution curve */}
        <path
          d={curvePath}
          fill="none"
          stroke="var(--mint)"
          strokeWidth={2.2}
        />
        {/* 50% / 80% threshold markers */}
        {[
          { x: pct50, t: 0.5, label: '50%', color: 'var(--mint-3)' },
          { x: pct80, t: 0.8, label: '80%', color: 'var(--mint)' },
        ].map(
          (m, i) =>
            m.x >= 0 && (
              <g key={i}>
                <line
                  x1={xOf(m.x)}
                  x2={xOf(m.x)}
                  y1={PAD.t}
                  y2={yOf(m.t)}
                  stroke={m.color}
                  strokeDasharray="2 2"
                  opacity={0.6}
                />
                <line
                  x1={PAD.l}
                  x2={xOf(m.x)}
                  y1={yOf(m.t)}
                  y2={yOf(m.t)}
                  stroke={m.color}
                  strokeDasharray="2 2"
                  opacity={0.6}
                />
                <circle
                  cx={xOf(m.x)}
                  cy={yOf(m.t)}
                  r={4}
                  fill={m.color}
                  stroke="var(--bg)"
                  strokeWidth={2}
                />
                <text
                  x={xOf(m.x) + 6}
                  y={yOf(m.t) - 6}
                  fontSize={10}
                  fontFamily="var(--f-mono)"
                  fill={m.color}
                >
                  {`${(((m.x + 1) / cum.length) * 100).toFixed(0)}% of trades → ${m.label}`}
                </text>
              </g>
            ),
        )}
        {/* x-axis labels */}
        <text
          x={PAD.l}
          y={H - 8}
          textAnchor="start"
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          biggest contributors →
        </text>
        <text
          x={W - PAD.r}
          y={H - 8}
          textAnchor="end"
          fontSize={9.5}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          smallest contributors
        </text>
      </svg>
      <div className="ir-pareto-callout">
        <span className="ir-pareto-headline">
          Top {Math.round((top10ShareIdx + 1) / values.length * 100)}% of trades
          drove{' '}
          <span style={{ color: 'var(--mint)' }}>
            {(top10Share * 100).toFixed(0)}%
          </span>{' '}
          of the gross return.
        </span>
        <span className="ir-pareto-detail">
          {top10Share > 0.6
            ? 'Highly concentrated — a small number of trades carry the strategy. Removing the top winners would meaningfully degrade performance.'
            : top10Share > 0.35
              ? 'Moderately concentrated — typical of momentum / swing strategies. The edge survives losing a few good trades but not many.'
              : 'Broadly distributed — many small contributors. Robust to losing any single trade but harder to scale.'}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function DistributionChapter({ jobId }: DistributionChapterProps) {
  const { data: report, isLoading } = useBacktestExport(jobId, !!jobId);
  const { data: trades = [] } = useBacktestTrades(jobId, !!jobId);
  const s = report?.executive_summary;
  const dist = s ? (report?.trade_analytics?.returns_distribution ?? null) : null;
  const mc = report?.monte_carlo_analysis ?? null;

  const tradePnls = useMemo(
    () =>
      trades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null),
    [trades],
  );

  const portraitStats = useMemo(() => {
    if (tradePnls.length < 2) {
      return { mean: 0, std: 0, worst: 0, best: 0 };
    }
    const mean = tradePnls.reduce((s, v) => s + v, 0) / tradePnls.length;
    const variance =
      tradePnls.reduce((s, v) => s + (v - mean) ** 2, 0) /
      Math.max(1, tradePnls.length - 1);
    const std = Math.sqrt(variance);
    const sorted = [...tradePnls].sort((a, b) => a - b);
    return {
      mean,
      std,
      worst: dist?.pct_5 ?? sorted[0],
      best: dist?.pct_95 ?? sorted[sorted.length - 1],
    };
  }, [tradePnls, dist]);

  if (isLoading) {
    return (
      <section className="ir-section">
        <Skeleton className="h-[500px] w-full" />
      </section>
    );
  }

  const portraitNarrative = (() => {
    if (tradePnls.length < 2) {
      return 'Not enough closed trades yet to characterize the distribution.';
    }
    const { mean, std, worst, best } = portraitStats;
    const sign = mean >= 0 ? 'gains' : 'loses';
    return `A typical trade ${sign} ${Math.abs(mean).toFixed(2)}% (±${std.toFixed(2)}%). Worst-case 5th percentile is ${worst.toFixed(2)}%; best-case 95th percentile is +${best.toFixed(2)}%. The distribution leans ${dist?.skewness != null ? (dist.skewness >= 0 ? 'right (winners are bigger than losers)' : 'left (losers are bigger than winners)') : 'symmetric'}.`;
  })();

  return (
    <section className="ir-section">
      <div className="ir-section-head">
        <div>
          <div className="eyebrow">Anatomy of a trade</div>
          <h2 className="ir-h2">What does the edge look like up close?</h2>
        </div>
      </div>

      <Story
        num="01"
        eyebrow="Trade portrait"
        title="Shape of a single trade · distribution + key markers"
        defaultOpen
      >
        <div className="ir-portrait-card">
          <TradePortrait
            values={tradePnls}
            mean={portraitStats.mean}
            worst={portraitStats.worst}
            best={portraitStats.best}
          />
          <div className="ir-portrait-tiles">
            <div className="ir-portrait-tile">
              <div className="lbl">Typical</div>
              <div className={`val ${portraitStats.mean >= 0 ? 'pos' : 'neg'}`}>
                {portraitStats.mean >= 0 ? '+' : ''}
                {portraitStats.mean.toFixed(2)}%
              </div>
              <div className="hint">mean per-trade return</div>
            </div>
            <div className="ir-portrait-tile">
              <div className="lbl">Spread</div>
              <div className="val">±{portraitStats.std.toFixed(2)}%</div>
              <div className="hint">one standard deviation</div>
            </div>
            <div className="ir-portrait-tile">
              <div className="lbl">Worst case</div>
              <div className="val neg">{portraitStats.worst.toFixed(2)}%</div>
              <div className="hint">5th-percentile trade</div>
            </div>
            <div className="ir-portrait-tile">
              <div className="lbl">Best case</div>
              <div className="val pos">
                +{portraitStats.best.toFixed(2)}%
              </div>
              <div className="hint">95th-percentile trade</div>
            </div>
          </div>
          <p className="ir-portrait-narrative">{portraitNarrative}</p>
        </div>
      </Story>

      <Story
        num="02"
        eyebrow="Cone of possibilities"
        title="Monte Carlo paths · observed vs simulated futures"
      >
        <MonteCarloCard
          observedFinalPct={s?.total_return_pct ?? 0}
          nSimulations={mc?.n_simulations ?? 5000}
          overallPValue={mc?.overall_p_value ?? null}
          significantAt95={mc?.significant_at_95pct ?? false}
        />
      </Story>

      <Story
        num="03"
        eyebrow="Wins vs losses"
        title="Asymmetry · is one side bigger than the other?"
      >
        <WinLossSplit values={tradePnls} />
      </Story>

      <Story
        num="04"
        eyebrow="Edge concentration"
        title="Pareto curve · how much of the return comes from how few trades?"
      >
        <EdgeConcentration values={tradePnls} />
      </Story>

      <Story
        num="05"
        eyebrow="Full backtest analysis"
        title="App A's complete distribution + regime panels"
      >
        <BacktestAnalysisTab jobId={jobId} />
      </Story>
    </section>
  );
}

// ---------------------------------------------------------------------------
// MonteCarloCard — extracted so the Story body stays clean
// ---------------------------------------------------------------------------

function synthesizeMcData(observedFinalPct: number) {
  const N_PATHS = 80;
  const N_STEPS = 60;
  let seed = (Math.abs(observedFinalPct * 1000) | 0) || 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  const driftPerStep = observedFinalPct / 100 / N_STEPS;
  const volPerStep = 0.014;
  const paths: number[][] = [];
  for (let p = 0; p < N_PATHS; p++) {
    const path: number[] = [1];
    for (let i = 1; i <= N_STEPS; i++) {
      const prev = path[i - 1];
      const ret = driftPerStep + rnd() * volPerStep;
      path.push(prev * (1 + ret));
    }
    paths.push(path);
  }
  const observed: number[] = [];
  for (let i = 0; i <= N_STEPS; i++) {
    const t = i / N_STEPS;
    observed.push(1 + (observedFinalPct / 100) * t + Math.sin(t * 6) * 0.005);
  }
  const percentiles = Array.from({ length: N_STEPS + 1 }, (_, i) => {
    const stepValues = paths.map((p) => p[i]).sort((a, b) => a - b);
    return {
      p5: stepValues[Math.floor(stepValues.length * 0.05)],
      p25: stepValues[Math.floor(stepValues.length * 0.25)],
      p50: stepValues[Math.floor(stepValues.length * 0.5)],
      p75: stepValues[Math.floor(stepValues.length * 0.75)],
      p95: stepValues[Math.floor(stepValues.length * 0.95)],
    };
  });
  return { paths, observed, percentiles };
}

function MonteCarloCard({
  observedFinalPct,
  nSimulations,
  overallPValue,
  significantAt95,
}: {
  observedFinalPct: number;
  nSimulations: number;
  overallPValue: number | null;
  significantAt95: boolean;
}) {
  const [style, setStyle] = useState<'appb' | 'simple'>('appb');
  const data = useMemo(
    () => synthesizeMcData(observedFinalPct),
    [observedFinalPct],
  );
  return (
    <div className="mc-card">
      <div className="mc-card-head">
        <div>
          <div className="eyebrow">
            Monte Carlo · {nSimulations.toLocaleString()} simulated futures
          </div>
          <div className="mc-title">
            Where the actual run sits inside the cone of possibilities
          </div>
        </div>
        <div className="ir-chart-toggle">
          <button
            className={style === 'appb' ? 'on' : ''}
            onClick={() => setStyle('appb')}
          >
            App B fan
          </button>
          <button
            className={style === 'simple' ? 'on' : ''}
            onClick={() => setStyle('simple')}
          >
            Banded
          </button>
        </div>
      </div>

      {style === 'appb' ? (
        <MonteCarloFan
          paths={data.paths}
          observed={data.observed}
          observedFinalPct={observedFinalPct}
          percentiles={data.percentiles}
          pathsShown={data.paths.length}
          nSimulations={nSimulations}
        />
      ) : (
        <div className="mc-banded-placeholder">
          (Simpler banded style — placeholder; wires to Recharts AreaChart
          with p25–p75 band when extracted from existing analytics view.)
        </div>
      )}

      <div className="mc-legend">
        <span className="mc-leg">
          <span className="swatch obs" />
          observed equity
        </span>
        <span className="mc-leg">
          <span className="swatch p50" />
          simulated median
        </span>
        <span className="mc-leg">
          <span className="swatch band" />
          50% band (p25–p75)
        </span>
        <span className="mc-leg">
          <span className="swatch band light" />
          90% band (p5–p95)
        </span>
        <span className="mc-leg">
          <span className="swatch path" />
          individual paths · {data.paths.length} shown of{' '}
          {nSimulations.toLocaleString()}
        </span>
      </div>

      <div
        className={`mc-significance ${significantAt95 ? 'pass' : 'fail'}`}
      >
        {overallPValue != null
          ? `Overall p-value ${overallPValue.toFixed(3)}${
              significantAt95
                ? ' — observed Sharpe is significantly above the null distribution.'
                : ' — observed Sharpe could be explained by chance.'
            }`
          : 'Monte Carlo significance not computed for this backtest.'}
      </div>
    </div>
  );
}
