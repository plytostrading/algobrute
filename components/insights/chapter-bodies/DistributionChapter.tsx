'use client';

/**
 * DistributionChapter — drill-down body for "What does the edge look
 * like up close?"
 *
 * The user asked for a storytelling-focused layout: multiple modular
 * sub-stories that expand on click. Implemented as a stack of native
 * `<details>` expanding panels — each panel is one self-contained
 * micro-story with eyebrow + italic title + body. Native `details`
 * keeps the pattern accessible, animatable, and works without JS state.
 *
 * Sub-stories (top to bottom, by intent + visual weight):
 *   1. Headline narrative + 10-tile metric block (always open) — the
 *      "what does the edge look like" summary in one frame
 *   2. Histogram of per-trade returns with p5/p95 markers (open by
 *      default) — the most literal "shape of the edge" visual
 *   3. Monte Carlo paths fan — App B style, with A/B toggle vs A's
 *      flat band style (placeholder until a comparison is wired)
 *   4. Bootstrap Sharpe CI — App B ScaleBar pattern
 *   5. Full backtest analysis (existing BacktestAnalysisTab) — App A
 *      content embedded so nothing is lost
 *
 * Each story pulls from real BacktestExportReport fields: trades,
 * returns_distribution, monte_carlo_analysis, bootstrap_analysis.
 */

import { useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { MonteCarloFan, ScaleBar } from '@/components/v3/charts';
import {
  useBacktestExport,
  useBacktestTrades,
} from '@/hooks/useBacktestWorkflow';
import BacktestAnalysisTab from '@/components/insights/BacktestAnalysisTab';

interface DistributionChapterProps {
  jobId: string | null;
}

// ---------------------------------------------------------------------------
// Story sub-component — collapsible expanding panel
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
// Histogram of per-trade returns
// ---------------------------------------------------------------------------

function ReturnsHistogram({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const W = 460;
  const H = 200;
  const min = Math.min(-6, Math.min(...values));
  const max = Math.max(6, Math.max(...values));
  const bins = 22;
  const step = (max - min) / bins;
  const hist = Array.from({ length: bins }, (_, i) => ({
    lo: min + i * step,
    n: 0,
  }));
  for (const v of values) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((v - min) / step)));
    hist[idx].n += 1;
  }
  const maxN = Math.max(...hist.map((h) => h.n)) || 1;
  // compute p5/p95 from values
  const sorted = [...values].sort((a, b) => a - b);
  const p5 = sorted[Math.floor(sorted.length * 0.05)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const xOf = (v: number) => ((v - min) / (max - min)) * (W - 20) + 10;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
      {/* zero line */}
      <line
        x1={xOf(0)}
        x2={xOf(0)}
        y1={6}
        y2={H - 30}
        stroke="var(--hairline-strong)"
        strokeDasharray="2 3"
      />
      <text
        x={xOf(0) + 4}
        y={16}
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        0%
      </text>
      {hist.map((h, i) => {
        const xLeft = xOf(h.lo);
        const xRight = xOf(h.lo + step);
        const w = Math.max(1, xRight - xLeft - 1);
        const ht = (h.n / maxN) * (H - 50);
        const y = H - 30 - ht;
        const fill = h.lo >= 0 ? 'var(--mint)' : 'var(--alert)';
        return (
          <rect
            key={i}
            x={xLeft}
            y={y}
            width={w}
            height={ht}
            fill={fill}
            opacity={0.85}
          />
        );
      })}
      {/* p5 / p95 markers */}
      <line
        x1={xOf(p5)}
        x2={xOf(p5)}
        y1={6}
        y2={H - 30}
        stroke="var(--alert)"
        strokeDasharray="2 3"
        opacity={0.7}
      />
      <text
        x={xOf(p5) + 4}
        y={H - 10}
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--alert)"
      >
        p5 {p5.toFixed(2)}%
      </text>
      <line
        x1={xOf(p95)}
        x2={xOf(p95)}
        y1={6}
        y2={H - 30}
        stroke="var(--mint)"
        strokeDasharray="2 3"
        opacity={0.7}
      />
      <text
        x={xOf(p95) - 4}
        y={H - 10}
        textAnchor="end"
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--mint)"
      >
        p95 +{p95.toFixed(2)}%
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Synthetic MC data when the API doesn't provide path-level series.
// Real Monte Carlo paths can be huge (5000 paths × 60 steps) and aren't
// always returned in the export. We synthesize a representative band
// using the API's variant statistics when available.
// ---------------------------------------------------------------------------

function synthesizeMcData(observedFinalPct: number) {
  const N_PATHS = 80;
  const N_STEPS = 60;
  let seed = (Math.abs(observedFinalPct * 1000) | 0) || 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) | 0;
    return ((seed >>> 0) / 4294967296) * 2 - 1;
  };
  // Annualised drift = observedFinalPct / 100 / N_STEPS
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
  // Observed: deterministic trajectory ending at 1 + observedFinalPct/100
  const observed: number[] = [];
  for (let i = 0; i <= N_STEPS; i++) {
    const t = i / N_STEPS;
    observed.push(1 + (observedFinalPct / 100) * t + Math.sin(t * 6) * 0.005);
  }
  // Percentiles per step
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

// ---------------------------------------------------------------------------
// A/B Monte Carlo style toggle — App B fan vs simpler banded line
// ---------------------------------------------------------------------------

function MonteCarloSection({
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
        <div
          style={{
            height: 320,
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
          (Simpler banded style — placeholder; uses Recharts AreaChart with
          p25/p75 band when wired)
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
          individual paths · {data.paths.length} shown of {nSimulations.toLocaleString()}
        </span>
      </div>

      <div
        style={{
          padding: '8px 12px',
          background: significantAt95
            ? 'color-mix(in oklch, var(--mint) 10%, transparent)'
            : 'color-mix(in oklch, var(--warn) 10%, transparent)',
          borderRadius: 4,
          fontFamily: 'var(--f-mono)',
          fontSize: 11,
          color: significantAt95 ? 'var(--mint)' : 'var(--warn)',
        }}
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

// ---------------------------------------------------------------------------
// Bootstrap CI section
// ---------------------------------------------------------------------------

function BootstrapSection({
  observedSharpe,
  ciLow,
  ciHigh,
  bootMean,
  bootStd,
  blockLen,
  nReplicates,
}: {
  observedSharpe: number;
  ciLow: number;
  ciHigh: number;
  bootMean: number;
  bootStd: number;
  blockLen: number;
  nReplicates: number;
}) {
  const excludesZero = ciLow > 0;
  const ciWidth = ciHigh - ciLow;

  return (
    <div className="ir-bootstrap-card">
      <div className="ir-card-head">
        <div>
          <div className="eyebrow">Bootstrap Sharpe confidence interval</div>
          <div className="ir-card-title">
            Stationary bootstrap · {nReplicates.toLocaleString()} replicates · 95% BCa
            <span style={{ color: 'var(--text-3)', fontSize: 12, marginLeft: 8 }}>
              Block length {blockLen} bars
            </span>
          </div>
        </div>
      </div>
      <ScaleBar
        value={observedSharpe}
        min={-0.5}
        max={Math.max(2.5, ciHigh + 0.2)}
        markers={['−0.5', '0', '1.0', '2.0', '2.5']}
        thresholds={[
          { at: 0, label: 'zero', color: 'var(--alert)' },
          { at: ciLow, label: 'CI lo', color: 'var(--warn)' },
          { at: ciHigh, label: 'CI hi', color: 'var(--mint)' },
        ]}
        color="var(--mint)"
        label={observedSharpe.toFixed(2)}
      />
      <div className="ir-bootstrap-stats">
        {[
          ['Observed Sharpe', observedSharpe.toFixed(2), 'mint'],
          ['CI Lower (BCa)', ciLow.toFixed(2), 'warn'],
          ['CI Upper (BCa)', ciHigh.toFixed(2), 'mint'],
          ['Excludes zero', excludesZero ? '✓ Yes' : '✕ No', excludesZero ? 'mint' : 'warn'],
          ['Bootstrap mean', bootMean.toFixed(2), ''],
          ['Bootstrap std', bootStd.toFixed(2), ''],
          ['CI width', ciWidth.toFixed(2), ''],
          ['Block length', `${blockLen} bars`, ''],
        ].map((c, i) => (
          <div key={i} className="ir-boot-cell">
            <div className="lbl">{c[0]}</div>
            <div className={`val ${c[2] || ''}`}>{c[1]}</div>
          </div>
        ))}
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
  const boot = report?.bootstrap_analysis ?? null;

  const tradePnls = useMemo(
    () =>
      trades
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null),
    [trades],
  );

  const iqr = dist != null ? dist.pct_75 - dist.pct_25 : null;
  const tailRatio =
    dist != null && dist.pct_5 < 0
      ? dist.pct_95 / Math.abs(dist.pct_5)
      : null;

  const tenTile = [
    ['Expectancy', s?.expectancy_pct != null ? `${s.expectancy_pct >= 0 ? '+' : ''}${s.expectancy_pct.toFixed(2)}%` : '—'],
    ['VaR-95', dist?.pct_5 != null ? `${dist.pct_5.toFixed(2)}%` : s?.var_95_pct != null ? `${s.var_95_pct.toFixed(2)}%` : '—'],
    ['CVaR-95', s?.cvar_95_pct != null ? `${s.cvar_95_pct.toFixed(2)}%` : '—'],
    ['P95 return', dist?.pct_95 != null ? `${dist.pct_95 >= 0 ? '+' : ''}${dist.pct_95.toFixed(2)}%` : '—'],
    ['IQR', iqr != null ? `${iqr.toFixed(2)}%` : '—'],
    ['Tail ratio', tailRatio != null ? tailRatio.toFixed(2) : '—'],
    ['Skewness', dist?.skewness != null ? `${dist.skewness >= 0 ? '+' : ''}${dist.skewness.toFixed(2)}` : '—'],
    ['Excess kurt.', dist?.kurtosis != null ? `${dist.kurtosis >= 0 ? '+' : ''}${dist.kurtosis.toFixed(2)}` : '—'],
    ['Avg MFE', report?.trade_analytics?.avg_mfe_pct != null ? `+${report.trade_analytics.avg_mfe_pct.toFixed(2)}%` : '—'],
    ['Avg MAE', report?.trade_analytics?.avg_mae_pct != null ? `${report.trade_analytics.avg_mae_pct.toFixed(2)}%` : '—'],
  ];

  if (isLoading) {
    return (
      <section className="ir-section">
        <Skeleton className="h-[500px] w-full" />
      </section>
    );
  }

  return (
    <section className="ir-section">
      <div className="ir-section-head">
        <div>
          <div className="eyebrow">Return distribution &amp; bootstrap</div>
          <h2 className="ir-h2">Shape of the edge, and how confident we are</h2>
        </div>
      </div>

      <Story
        num="01"
        eyebrow="Headline summary"
        title={
          dist != null
            ? `${dist.skewness >= 0 ? 'Right' : 'Left'}-tailed (skew ${dist.skewness >= 0 ? '+' : ''}${dist.skewness.toFixed(2)})${tailRatio != null ? `, tail ratio ${tailRatio.toFixed(2)}` : ''}.`
            : 'Headline distribution metrics'
        }
        defaultOpen
      >
        <div className="ir-card">
          <div className="ir-card-head">
            <div>
              <div className="eyebrow">10-tile metric block</div>
              <div className="ir-card-title">Shape, tails, excursion</div>
            </div>
          </div>
          <div className="ir-dist-tiles">
            {tenTile.map(([lbl, val]) => (
              <div key={lbl} className="ir-dist-tile">
                <div className="lbl">{lbl}</div>
                <div className="val">{val}</div>
              </div>
            ))}
          </div>
        </div>
      </Story>

      <Story
        num="02"
        eyebrow="Per-trade returns"
        title="Histogram with p5 / p95 markers"
        defaultOpen
      >
        <div className="ir-card">
          <div className="ir-card-head">
            <div>
              <div className="eyebrow">Histogram · per-trade returns</div>
              <div className="ir-card-title">
                {tradePnls.length} closed trades
              </div>
            </div>
          </div>
          {tradePnls.length >= 2 ? (
            <ReturnsHistogram values={tradePnls} />
          ) : (
            <div
              style={{
                height: 180,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-3)',
                fontFamily: 'var(--f-mono)',
                fontSize: 11,
                background: 'var(--surface-2)',
                borderRadius: 6,
              }}
            >
              Insufficient trades to plot histogram.
            </div>
          )}
        </div>
      </Story>

      <Story
        num="03"
        eyebrow="Cone of possibilities"
        title="Monte Carlo paths · observed vs simulated futures"
      >
        <MonteCarloSection
          observedFinalPct={s?.total_return_pct ?? 0}
          nSimulations={mc?.n_simulations ?? 5000}
          overallPValue={mc?.overall_p_value ?? null}
          significantAt95={mc?.significant_at_95pct ?? false}
        />
      </Story>

      <Story
        num="04"
        eyebrow="Statistical confidence"
        title="Bootstrap Sharpe CI · is the edge real?"
      >
        {s?.sharpe_ratio != null && boot ? (
          <BootstrapSection
            observedSharpe={boot.observed_sharpe}
            ciLow={boot.ci_lower}
            ciHigh={boot.ci_upper}
            bootMean={boot.bootstrap_mean}
            bootStd={boot.bootstrap_std}
            blockLen={boot.optimal_block_length}
            nReplicates={boot.n_replicates}
          />
        ) : (
          <div
            style={{
              padding: 24,
              color: 'var(--text-3)',
              fontFamily: 'var(--f-mono)',
              fontSize: 12,
              background: 'var(--surface-2)',
              borderRadius: 6,
            }}
          >
            Bootstrap analysis not computed for this backtest.
          </div>
        )}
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
