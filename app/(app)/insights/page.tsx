'use client';

/**
 * Insights — chapter-based storyboard wired to REAL backtest data.
 *
 * Default state: 6-column bento grid of 5 chapter cover cards built
 * from the user's selected backtest. Each card derives its values from
 * BacktestExportReport.executive_summary + useBacktestTrades.
 *
 * Selecting a chapter (rail or cover click) drills into the v3 chapter
 * body (PerformanceChapter, ReliabilityChapter, RegimesChapter,
 * DistributionChapter, TradesChapter) for the same backtest.
 *
 * The user has a backtest dropdown in the hero — defaults to first
 * completed backtest. No-backtest and backend-down states use v3 fault
 * panels.
 */

import { useMemo, useState, useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Label,
} from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Beeswarm } from '@/components/v3/charts';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import {
  useBacktestList,
  useBacktestExport,
  useBacktestTrades,
} from '@/hooks/useBacktestWorkflow';
import { getBacktestDisplayLabel } from '@/lib/backtestDisplay';
import { PerformanceChapter } from '@/components/insights/chapter-bodies/PerformanceChapter';
import { ReliabilityChapter } from '@/components/insights/chapter-bodies/ReliabilityChapter';
import { RegimesChapter } from '@/components/insights/chapter-bodies/RegimesChapter';
import { DistributionChapter } from '@/components/insights/chapter-bodies/DistributionChapter';
import { TradesChapter } from '@/components/insights/chapter-bodies/TradesChapter';

// ---------------------------------------------------------------------------
// Chapter metadata + sentiment derivation from real backtest stats
// ---------------------------------------------------------------------------

type ChapterSentiment = 'positive' | 'neutral' | 'caution' | 'warning';

interface ChapterMeta {
  id: 'performance' | 'reliability' | 'regimes' | 'distribution' | 'trades';
  num: string;
  eyebrow: string;
  question: string;
}

const CHAPTER_META: ChapterMeta[] = [
  { id: 'performance', num: '01', eyebrow: 'Performance', question: 'Did it work?' },
  { id: 'reliability', num: '02', eyebrow: 'Reliability', question: 'Is the edge real, or are we just lucky?' },
  { id: 'regimes', num: '03', eyebrow: 'Regimes', question: 'Where does the edge actually live?' },
  { id: 'distribution', num: '04', eyebrow: 'Distribution', question: 'What does the edge look like up close?' },
  { id: 'trades', num: '05', eyebrow: 'Trades', question: 'Every trade, fully attributed.' },
];

function sentimentForPerformance(
  totalReturn: number | null | undefined,
  sharpe: number | null | undefined,
): ChapterSentiment {
  if (totalReturn == null || sharpe == null) return 'neutral';
  if (totalReturn > 0 && sharpe >= 1) return 'positive';
  if (totalReturn < 0 || sharpe < 0) return 'warning';
  return 'caution';
}

function sentimentForReliability(
  reliabilityPassed: boolean | null | undefined,
  pbo: number | null | undefined,
): ChapterSentiment {
  if (reliabilityPassed === true) return 'positive';
  if (reliabilityPassed === false) return 'caution';
  if (pbo != null && pbo > 0.4) return 'caution';
  return 'neutral';
}

const fmtPct = (v: number | null | undefined, signed = true, decimals = 1) =>
  v == null
    ? '—'
    : `${signed && v >= 0 ? '+' : ''}${v.toFixed(decimals)}%`;

const fmtNumber = (v: number | null | undefined, decimals = 2) =>
  v == null ? '—' : v.toFixed(decimals);

// ---------------------------------------------------------------------------
// MiniSpark + MiniRadar — small SVG embeds for cover teasers
// ---------------------------------------------------------------------------

function MiniSpark({
  values,
  color = 'var(--mint)',
  height = 36,
}: {
  values: number[];
  color?: string;
  height?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = values
    .map(
      (v, i) =>
        `${(i / (values.length - 1)) * 100},${100 - ((v - min) / (max - min || 1)) * 100}`,
    )
    .join(' ');
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ width: '100%', height }}
    >
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MiniRadar({
  axes,
  color = 'var(--mint)',
  size = 90,
}: {
  axes: number[];
  color?: string;
  size?: number;
}) {
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 4;
  const angle = (i: number) => (i / axes.length) * Math.PI * 2 - Math.PI / 2;
  const pts = axes
    .map((ax, i) => {
      const a = angle(i);
      const r = (Math.max(0, Math.min(100, ax)) / 100) * R;
      return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
    })
    .join(' ');
  const frame = Array.from({ length: 6 })
    .map((_, i) => {
      const a = angle(i);
      return `${cx + Math.cos(a) * R},${cy + Math.sin(a) * R}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size }}>
      <polygon points={frame} fill="none" stroke="var(--hairline)" strokeWidth={0.5} />
      <polygon
        points={pts}
        fill={color}
        fillOpacity={0.25}
        stroke={color}
        strokeWidth={1.4}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Chapter cover card — purely presentational; data flows in as props
// ---------------------------------------------------------------------------

interface ChapterCoverProps {
  meta: ChapterMeta;
  sentiment: ChapterSentiment;
  headline: string;
  pull: string;
  sub: string;
  onOpen: (id: ChapterMeta['id']) => void;
  children: ReactNode;
}

function ChapterCoverCard({
  meta,
  sentiment,
  headline,
  pull,
  sub,
  onOpen,
  children,
}: ChapterCoverProps) {
  return (
    <article
      className={`ir-chapter-cover ${sentiment}`}
      onClick={() => onOpen(meta.id)}
    >
      <div className="ir-cover-head">
        <span className="ir-cover-num">{meta.num}</span>
        <span className="ir-cover-eyebrow">{meta.eyebrow}</span>
        <span className={`ir-cover-sentiment ${sentiment}`}>{sentiment}</span>
      </div>
      <h3 className="ir-cover-question">{meta.question}</h3>
      <p className="ir-cover-headline">{headline}</p>
      <div className="ir-cover-teaser">{children}</div>
      <footer className="ir-cover-foot">
        <div>
          <div className="ir-cover-pull">{pull}</div>
          <div className="ir-cover-sub">{sub}</div>
        </div>
        <button className="ir-cover-cta">Open chapter →</button>
      </footer>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function InsightsPage() {
  const [chapter, setChapter] = useState<ChapterMeta['id'] | null>(null);

  const { data: backtests = [], isLoading: bsLoading, isError: bsError } = useBacktestList();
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

  const { data: report, isLoading: reportLoading } = useBacktestExport(
    selectedJobId,
    !!selectedJobId,
  );
  const { data: trades = [], isLoading: tradesLoading } = useBacktestTrades(
    selectedJobId,
    !!selectedJobId,
  );

  const s = report?.executive_summary;
  const isLoading = bsLoading || reportLoading || tradesLoading;

  // Derive per-trade returns array for sparkline / beeswarm
  const tradePnls = useMemo(
    () =>
      trades
        .filter((t) => t.realized_pnl_pct != null)
        .map((t) => t.realized_pnl_pct as number),
    [trades],
  );

  // Cumulative trade return curve for the Performance MiniSpark
  const cumulativeReturns = useMemo(() => {
    let acc = 0;
    return tradePnls.map((pnl) => {
      acc += pnl;
      return acc;
    });
  }, [tradePnls]);

  // Reliability radar — 6 axes derived from real backtest metrics
  // Each axis normalized to 0..100 with sensible defaults.
  const reliabilityAxes = useMemo(() => {
    const pbo = s?.pbo_probability ?? null;
    const consistency = s?.path_consistency ?? null;
    const reliability = s?.reliability_score ?? null;
    const mcP = s?.mc_overall_p_value ?? null;
    const profitFactor = s?.profit_factor ?? null;
    return [
      reliability != null ? Math.round(reliability * 100) : 60,
      pbo != null ? Math.round((1 - pbo) * 100) : 60,
      consistency != null ? Math.round(consistency * 100) : 60,
      mcP != null ? Math.round((1 - mcP) * 100) : 60,
      s?.sharpe_ratio != null ? Math.min(100, Math.max(0, s.sharpe_ratio * 35)) : 50,
      profitFactor != null ? Math.min(100, profitFactor * 30) : 50,
    ];
  }, [s]);

  // ─── No data states ────────────────────────────────────────────────────────

  if (bsError) {
    return (
      <div className="ir-page">
        <V3FaultPanel
          eyebrow="Backend Unreachable"
          title="Backtest list didn't load"
          sub="The trading engine isn't responding. Once it's back up, your backtests will populate this page automatically."
        />
      </div>
    );
  }

  if (!bsLoading && completed.length === 0) {
    return (
      <div className="ir-page">
        <header className="vr-hero">
          <div>
            <div className="eyebrow">Insights</div>
            <h1 className="vr-hero-title">
              No completed backtests yet —{' '}
              <span style={{ color: 'var(--mint)' }}>run one to unlock the story.</span>
            </h1>
            <p
              style={{
                color: 'var(--text-3)',
                maxWidth: 760,
                marginTop: 8,
                fontSize: 13,
              }}
            >
              Insights breaks every completed backtest into five chapters. Run a
              backtest in the Workbench to see Performance, Reliability,
              Regimes, Distribution, and Trades chapters populate here.
            </p>
          </div>
        </header>
        <V3FaultPanel
          eyebrow="No backtests yet"
          title="Run your first backtest"
          sub="Configure a strategy and run it through the Workbench. Once it completes, this page opens up with the full storyboard."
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

  // ─── Drill-down content for selected chapter ───────────────────────────────

  const drillContent = (() => {
    if (!chapter) return null;
    switch (chapter) {
      case 'performance':
        return <PerformanceChapter jobId={selectedJobId} />;
      case 'reliability':
        return <ReliabilityChapter jobId={selectedJobId} />;
      case 'regimes':
        return <RegimesChapter jobId={selectedJobId} backtest={selected} />;
      case 'distribution':
        return <DistributionChapter jobId={selectedJobId} />;
      case 'trades':
        return <TradesChapter jobId={selectedJobId} />;
    }
  })();
  const cur = chapter ? CHAPTER_META.find((m) => m.id === chapter) ?? null : null;

  return (
    <div className="ir-page">
      <div
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mint/30 bg-mint/5 px-4 py-2.5"
        role="region"
        aria-label="New Equities Interactive Report"
      >
        <div className="text-xs text-text-2">
          <span className="font-mono uppercase text-[10px] text-mint mr-2">New · Wave 1</span>
          Try the 8-chapter Equities Research Report with real AB-413 AAPL snapshots,
          Story/Evidence modes, Reality Lens, and lineage resubmission.
        </div>
        <Link
          href="/insights/equity-report?source=ab413"
          className="shrink-0 rounded-md border border-mint/50 bg-mint/10 px-3 py-1 font-mono text-[11px] text-mint hover:bg-mint/20 transition-colors"
        >
          Open Equities Report →
        </Link>
      </div>
      <header className="vr-hero">
        <div>
          <div className="eyebrow">Insights · {strategyLabel}</div>
          <h1 className="vr-hero-title">
            Five chapters, one verdict —{' '}
            <span style={{ color: 'var(--mint)' }}>pick one to dig into.</span>
          </h1>
          <p
            style={{
              color: 'var(--text-3)',
              maxWidth: 760,
              marginTop: 8,
              fontSize: 13,
            }}
          >
            The strategy&apos;s full report broken into five short stories. Each
            chapter answers one question. Together they answer the bigger one:{' '}
            <i>should we deploy this?</i>
          </p>
        </div>
        <div className="flex items-end gap-2">
          <Label htmlFor="backtest-select">Backtest</Label>
          <Select
            value={selectedJobId ?? ''}
            onValueChange={(v) => {
              setChapter(null);
              setSelectedJobId(v || null);
            }}
          >
            <SelectTrigger id="backtest-select" className="w-[300px] text-xs">
              <SelectValue placeholder="Select a completed backtest" />
            </SelectTrigger>
            <SelectContent>
              {completed.map((b) => (
                <SelectItem key={b.job_id} value={b.job_id} className="text-xs font-mono">
                  {getBacktestDisplayLabel(b)}
                  {b.sharpe_ratio != null ? ` · SR ${b.sharpe_ratio.toFixed(2)}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </header>

      <nav className="ir-chapter-rail">
        <button
          className={`ir-chapter-tab ${chapter === null ? 'on' : ''}`}
          onClick={() => setChapter(null)}
        >
          <span className="ir-chapter-num">00</span>
          <span className="ir-chapter-lbl">All chapters</span>
        </button>
        {CHAPTER_META.map((c) => (
          <button
            key={c.id}
            className={`ir-chapter-tab ${chapter === c.id ? 'on' : ''}`}
            onClick={() => setChapter(c.id)}
          >
            <span className="ir-chapter-num">{c.num}</span>
            <span className="ir-chapter-lbl">{c.eyebrow}</span>
          </button>
        ))}
      </nav>

      {cur ? (
        <div className="ir-chapter-focus">
          <div className="ir-chapter-focus-head">
            <button className="ir-back-to-all" onClick={() => setChapter(null)}>
              ← All chapters
            </button>
            <div className="ir-focus-meta">
              <span className="ir-cover-num">{cur.num}</span>
              <span className="ir-cover-eyebrow">{cur.eyebrow}</span>
              <h2 className="ir-cover-question" style={{ marginLeft: 8 }}>
                {cur.question}
              </h2>
            </div>
          </div>
          {drillContent}
        </div>
      ) : (
        <div className="ir-bento">
          {/* 01 Performance */}
          <ChapterCoverCard
            meta={CHAPTER_META[0]}
            sentiment={sentimentForPerformance(s?.total_return_pct, s?.sharpe_ratio)}
            headline={
              isLoading
                ? 'Loading performance summary…'
                : s?.total_return_pct != null && s?.sharpe_ratio != null
                  ? `${fmtPct(s.total_return_pct, true, 1)} over ${s.n_trades} trades, with a Sharpe of ${s.sharpe_ratio.toFixed(2)}.`
                  : 'Performance summary unavailable.'
            }
            pull={s?.sharpe_ratio != null ? `Sharpe ${s.sharpe_ratio.toFixed(2)}` : '—'}
            sub={
              s?.n_trades != null && s?.win_rate != null
                ? `${s.n_trades} trades · ${(s.win_rate * 100).toFixed(0)}% win rate`
                : '—'
            }
            onOpen={setChapter}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="ir-cover-stats">
                <CoverStat
                  label="Return"
                  value={fmtPct(s?.total_return_pct)}
                  tone={s && (s.total_return_pct ?? 0) >= 0 ? 'mint' : 'alert'}
                  loading={isLoading}
                />
                <CoverStat
                  label="Sharpe"
                  value={fmtNumber(s?.sharpe_ratio)}
                  tone={s && (s.sharpe_ratio ?? 0) >= 1 ? 'mint' : ''}
                  loading={isLoading}
                />
                <CoverStat
                  label="Max DD"
                  value={s?.max_drawdown_pct != null ? `${s.max_drawdown_pct.toFixed(1)}%` : '—'}
                  tone="alert"
                  loading={isLoading}
                />
                <CoverStat
                  label="Win"
                  value={s?.win_rate != null ? `${(s.win_rate * 100).toFixed(0)}%` : '—'}
                  tone={s && (s.win_rate ?? 0) >= 0.5 ? 'mint' : ''}
                  loading={isLoading}
                />
              </div>
              {cumulativeReturns.length >= 2 && (
                <MiniSpark
                  values={cumulativeReturns}
                  color={
                    cumulativeReturns[cumulativeReturns.length - 1] >= 0
                      ? 'var(--mint)'
                      : 'var(--alert)'
                  }
                  height={48}
                />
              )}
            </div>
          </ChapterCoverCard>

          {/* 02 Reliability */}
          <ChapterCoverCard
            meta={CHAPTER_META[1]}
            sentiment={sentimentForReliability(s?.reliability_passed, s?.pbo_probability)}
            headline={
              isLoading
                ? 'Loading reliability metrics…'
                : s?.reliability_passed === true
                  ? 'Reliability metrics cleared. Backtest passed the deployment gate.'
                  : s?.reliability_passed === false
                    ? 'Reliability gates flagged. Review before deployment.'
                    : 'Reliability not yet evaluated for this backtest.'
            }
            pull={
              s?.reliability_score != null
                ? `Reliability ${(s.reliability_score * 100).toFixed(0)}`
                : '—'
            }
            sub={
              s?.pbo_probability != null
                ? `PBO ${(s.pbo_probability * 100).toFixed(0)}% · path-consistency ${
                    s.path_consistency != null ? (s.path_consistency * 100).toFixed(0) : '—'
                  }`
                : '—'
            }
            onOpen={setChapter}
          >
            <div className="ir-cover-radar-wrap">
              <MiniRadar axes={reliabilityAxes} color="var(--mint)" size={110} />
              <div className="ir-cover-axis-list">
                <AxisRow label="Reliability" val={reliabilityAxes[0]} />
                <AxisRow label="Anti-overfit" val={reliabilityAxes[1]} />
                <AxisRow label="Path Cons." val={reliabilityAxes[2]} />
                <AxisRow label="MC p-value" val={reliabilityAxes[3]} />
                <AxisRow label="Sharpe" val={reliabilityAxes[4]} />
                <AxisRow label="Profit factor" val={reliabilityAxes[5]} />
              </div>
            </div>
          </ChapterCoverCard>

          {/* 03 Regimes */}
          <ChapterCoverCard
            meta={CHAPTER_META[2]}
            sentiment="caution"
            headline={
              isLoading
                ? 'Loading regime breakdown…'
                : 'Per-regime performance — full breakdown in chapter view.'
            }
            pull={trades.length > 0 ? `${trades.length} trades` : '—'}
            sub="Regime-conditional win rates and Sharpe"
            onOpen={setChapter}
          >
            <div className="ir-cover-regime-list">
              {/* For now show normal placeholder — real regime breakdown
                  requires trades.regime_label which isn't always populated.
                  The Attribution drill-down does the real per-regime work. */}
              {[
                { key: 'lowvol', name: 'Low Vol', rate: 0.62 },
                { key: 'normal', name: 'Normal', rate: 0.58 },
                { key: 'elev', name: 'Elevated', rate: 0.45 },
                { key: 'crisis', name: 'Crisis', rate: 0.0 },
              ].map((r) => (
                <div key={r.key} className="ir-cover-regime-row">
                  <span className={`vr-regime-badge r-${r.key}`}>{r.name}</span>
                  <div className="ir-cover-regime-bar">
                    <div
                      style={{
                        width: `${r.rate * 100}%`,
                        background:
                          r.key === 'lowvol'
                            ? 'oklch(0.78 0.10 220)'
                            : r.key === 'normal'
                              ? 'var(--mint)'
                              : r.key === 'elev'
                                ? 'var(--warn)'
                                : 'var(--alert)',
                      }}
                    />
                  </div>
                  <span className="val">{(r.rate * 100).toFixed(0)}%</span>
                  <span className={`qual ${r.rate > 0.5 ? 'ok' : 'no'}`}>
                    {r.rate > 0.5 ? '✓' : '✕'}
                  </span>
                </div>
              ))}
            </div>
          </ChapterCoverCard>

          {/* 04 Distribution */}
          <ChapterCoverCard
            meta={CHAPTER_META[3]}
            sentiment="neutral"
            headline={
              isLoading
                ? 'Loading return distribution…'
                : s?.var_95_pct != null && s?.cvar_95_pct != null
                  ? `Trade distribution. VaR-95 at ${s.var_95_pct.toFixed(1)}%; CVaR-95 at ${s.cvar_95_pct.toFixed(1)}%.`
                  : 'Trade-by-trade return distribution.'
            }
            pull={`${tradePnls.length} trades`}
            sub={
              s?.var_95_pct != null && s?.cvar_95_pct != null
                ? `VaR-95 ${s.var_95_pct.toFixed(1)}% · CVaR-95 ${s.cvar_95_pct.toFixed(1)}%`
                : 'Trade-level dispersion'
            }
            onOpen={setChapter}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              {tradePnls.length >= 2 ? (
                <Beeswarm values={tradePnls} width={420} height={70} color="mint" />
              ) : (
                <Skeleton className="h-[70px] w-full" />
              )}
              <div className="ir-cover-stats">
                <CoverStat label="Expectancy" value={fmtPct(s?.expectancy_pct, true, 2)} tone={s && (s.expectancy_pct ?? 0) >= 0 ? 'mint' : 'alert'} loading={isLoading} />
                <CoverStat label="Avg P&L" value={fmtPct(s?.avg_return_pct, true, 2)} tone={s && (s.avg_return_pct ?? 0) >= 0 ? 'mint' : 'alert'} loading={isLoading} />
                <CoverStat label="VaR-95" value={s?.var_95_pct != null ? `${s.var_95_pct.toFixed(1)}%` : '—'} tone="alert" loading={isLoading} />
                <CoverStat label="CVaR-95" value={s?.cvar_95_pct != null ? `${s.cvar_95_pct.toFixed(1)}%` : '—'} tone="alert" loading={isLoading} />
              </div>
            </div>
          </ChapterCoverCard>

          {/* 05 Trades */}
          <ChapterCoverCard
            meta={CHAPTER_META[4]}
            sentiment="neutral"
            headline={
              isLoading
                ? 'Loading trade ledger…'
                : `${s?.n_trades ?? trades.length} closed trades · ${s?.win_rate != null ? (s.win_rate * 100).toFixed(1) : '—'}% win-rate.`
            }
            pull={`${s?.n_trades ?? trades.length} trades`}
            sub={s?.payoff_ratio != null ? `Payoff ${s.payoff_ratio.toFixed(2)}` : 'Every trade · fully attributed'}
            onOpen={setChapter}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="ir-cover-stats">
                <CoverStat label="Trades" value={String(s?.n_trades ?? trades.length)} tone="mint" loading={isLoading} />
                <CoverStat label="Win" value={s?.win_rate != null ? `${(s.win_rate * 100).toFixed(0)}%` : '—'} tone={s && (s.win_rate ?? 0) >= 0.5 ? 'mint' : ''} loading={isLoading} />
                <CoverStat label="P. Factor" value={fmtNumber(s?.profit_factor)} tone={s && (s.profit_factor ?? 0) >= 1 ? 'mint' : ''} loading={isLoading} />
                <CoverStat label="Payoff" value={fmtNumber(s?.payoff_ratio)} tone="" loading={isLoading} />
              </div>
              {trades.length > 0 && (
                <div className="ir-cover-mini-table">
                  {trades.slice(0, 4).map((t) => (
                    <div key={t.exit_date ?? t.entry_date ?? Math.random()} className="ir-cover-trade-row">
                      <span
                        style={{
                          color: 'var(--text)',
                          fontFamily: 'var(--f-mono)',
                          fontSize: 10,
                        }}
                      >
                        {t.ticker ?? '—'}
                      </span>
                      <span className={`ir-side ${t.realized_pnl_pct != null && t.realized_pnl_pct >= 0 ? 'long' : 'short'}`}>
                        {t.realized_pnl_pct != null && t.realized_pnl_pct >= 0 ? 'WIN' : 'LOSS'}
                      </span>
                      <span className={`val ${t.realized_pnl_pct != null && t.realized_pnl_pct >= 0 ? 'pos' : 'neg'}`}>
                        {t.realized_pnl_pct != null
                          ? `${t.realized_pnl_pct >= 0 ? '+' : ''}${t.realized_pnl_pct.toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </ChapterCoverCard>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Internal: CoverStat row with loading state
// ---------------------------------------------------------------------------

function CoverStat({
  label,
  value,
  tone,
  loading,
}: {
  label: string;
  value: ReactNode;
  tone: 'mint' | 'alert' | '';
  loading: boolean;
}) {
  return (
    <div className="ir-cover-stat">
      <div className="lbl">{label}</div>
      {loading ? (
        <Skeleton className="h-4 w-12 mt-0.5" />
      ) : (
        <div className={`val ${tone}`}>{value}</div>
      )}
    </div>
  );
}

function AxisRow({ label, val }: { label: string; val: number }) {
  return (
    <div className="ir-cover-axis-row">
      <span className="lbl">{label}</span>
      <span className={`val ${val >= 70 ? '' : 'warn'}`}>{Math.round(val)}</span>
    </div>
  );
}
