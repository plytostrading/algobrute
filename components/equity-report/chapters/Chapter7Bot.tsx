'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Eye,
  Gauge,
  LineChart as LineChartIcon,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Table as TableIcon,
  Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
import {
  REGIME_PALETTE,
  SERIES_PALETTE,
  SH_CAPABILITIES,
  buildBotFrames,
  buildWeatherSeries,
  closedTradesByExit,
  computeCusum,
  computeSprt,
  type CusumPoint,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import { fmtPct, fmtUsd, renderChapter7Narrative, V8_RELABELS } from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

export interface Chapter7BotProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  onFrameChange?: (summary: string) => void;
}

const SPEED_OPTIONS = [5, 20, 60] as const;
type PlaybackSpeed = (typeof SPEED_OPTIONS)[number];

const PERMANENT_LATCH_RULES = [
  {
    name: 'Max Portfolio Drawdown Latch',
    threshold: 'Illustrative: −10.0% peak-to-trough',
    action: 'Flattens open orders and latches state=HALTED.',
  },
  {
    name: 'Daily Loss Kill-Switch',
    threshold: 'Illustrative: −2.5% intraday equity',
    action: 'Blocks new entries; clears only via operator sign-off.',
  },
  {
    name: 'SPRT Degraded Boundary',
    threshold: 'Λ ≥ +2.890 (α = 0.05, β = 0.10)',
    action: 'Escalates live edge breakdown for operator review.',
  },
  {
    name: 'Broker Fill / Position Desync',
    threshold: 'Reconciliation mismatch > 0 shares',
    action: 'Latches order routing until manual ledger reconciliation.',
  },
] as const;

const REVERSIBLE_THROTTLE_RULES = [
  {
    name: 'Regime Adaptation Haircut (SH-008)',
    threshold: 'Illustrative: 0.50× size in ELEVATED / CRISIS',
    action: 'Restores 1.0× automatically when regime returns to CALM/NORMAL.',
  },
  {
    name: 'Consecutive-Loss Cooling-Off (SH-007)',
    threshold: 'Illustrative: 3 consecutive losing trades → 5-bar pause',
    action: 'Resumes normal entry cadence after cool-off window expires.',
  },
  {
    name: 'Kelly Posterior Resize (SH-001)',
    threshold: 'Illustrative: shrinks notional if posterior ratio drifts',
    action: 'Scales back smoothly as rolling win/payoff recovers.',
  },
  {
    name: 'Spread Spike Entry Deferral',
    threshold: 'Illustrative: quoted spread > 3× median Tier-1',
    action: 'Skips degraded quote bar; re-enables on normal liquidity.',
  },
] as const;

function LensChip({
  lensId,
  label,
  tone = 'yellow',
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  tone?: 'yellow' | 'amber';
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  const toneClass =
    tone === 'amber'
      ? 'border-alert/40 bg-alert/10 text-alert hover:bg-alert/20'
      : 'border-warn/50 bg-warn/15 text-text hover:bg-warn/25';
  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${toneClass}`}
    >
      <Eye className="h-2.5 w-2.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function RegimeBadge({ regime }: { regime: RegimeId | null }) {
  if (regime == null) {
    return (
      <Badge variant="outline" className="font-mono text-[10px] text-text-2">
        — · UNKNOWN
      </Badge>
    );
  }
  const entry = REGIME_PALETTE[regime];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded border border-hairline-strong px-2 py-0.5 font-mono text-[11px] font-medium text-text"
      style={{ backgroundColor: `${entry.color}26` }}
    >
      <span
        className="inline-flex h-4 w-4 items-center justify-center rounded-sm text-[10px] font-bold text-bg"
        style={{ backgroundColor: entry.color }}
      >
        {entry.code}
      </span>
      {entry.name}
    </span>
  );
}

function shStatusBadge(status: (typeof SH_CAPABILITIES)[number]['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'active':
      return {
        label: 'active',
        className: 'border-mint-2/50 bg-mint/10 text-mint-2',
      };
    case 'deleted':
      return {
        label: 'deleted 2026-08-06',
        className: 'border-alert/45 bg-alert/10 text-alert',
      };
    case 'retired':
      return {
        label: 'retired — operator recovery',
        className: 'border-warn/50 bg-warn/15 text-text',
      };
    case 'source_needed':
      return {
        label: 'source needed',
        className: 'border-hairline-strong bg-surface-2 text-text-2',
      };
  }
}

export function Chapter7Bot({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  onFrameChange,
}: Chapter7BotProps) {
  const p = bundle.passport;

  // Precompute all causal replay frames & drift monitors ONCE
  const bars = useMemo(() => buildWeatherSeries(bundle.chartData), [bundle.chartData]);
  const totalClosedTrades = useMemo(
    () => closedTradesByExit(bundle.trades).length,
    [bundle.trades],
  );

  const cusum = useMemo(() => {
    if (!p) return [];
    return computeCusum(
      bundle.trades,
      { mean: p.backtest_avg_return, std: p.backtest_return_std },
      0.5,
      5.0,
    );
  }, [bundle.trades, p]);

  const sprtConfig = useMemo(() => {
    if (!p || !Number.isFinite(p.backtest_payoff_ratio) || p.backtest_payoff_ratio <= 0) {
      return null;
    }
    const p0 = p.backtest_win_rate;
    const p1 = 1 / (1 + p.backtest_payoff_ratio);
    return { p0, p1, alpha: 0.05, beta: 0.1 };
  }, [p]);

  const sprt = useMemo(() => {
    if (!sprtConfig) return null;
    return computeSprt(bundle.trades, sprtConfig);
  }, [bundle.trades, sprtConfig]);

  const frames = useMemo(
    () => buildBotFrames(bars, bundle.trades, cusum, sprt),
    [bars, bundle.trades, cusum, sprt],
  );

  const maxIdx = Math.max(0, frames.length - 1);
  const [frameIdx, setFrameIdx] = useState<number>(maxIdx);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(20);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);

  const [showTimelineTable, setShowTimelineTable] = useState<boolean>(false);
  const [showCusumTable, setShowCusumTable] = useState<boolean>(false);
  const [showSprtTable, setShowSprtTable] = useState<boolean>(false);

  // Detect prefers-reduced-motion safely for browsers and jsdom
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (ev: MediaQueryListEvent) => {
      setPrefersReducedMotion(ev.matches);
      if (ev.matches) setIsPlaying(false);
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    return undefined;
  }, []);

  // Reset frame index cleanly when switching strategy/job
  useEffect(() => {
    setIsPlaying(false);
    setFrameIdx(Math.max(0, frames.length - 1));
  }, [bundle.summary.job_id, frames.length]);

  // Clamp frameIdx safely
  const safeFrameIdx = Math.min(Math.max(0, frameIdx), maxIdx);
  const currentFrame = frames[safeFrameIdx] ?? null;

  // requestAnimationFrame playback loop (5 / 20 / 60 bars/sec, disabled under reduced motion)
  const speedRef = useRef<PlaybackSpeed>(speed);
  speedRef.current = speed;

  const frameIdxRef = useRef(safeFrameIdx);
  useEffect(() => {
    frameIdxRef.current = safeFrameIdx;
  }, [safeFrameIdx]);

  // Playback rAF loop (5 / 20 / 60 bars/sec, disabled under reduced motion; pure updater)
  useEffect(() => {
    if (!isPlaying || prefersReducedMotion || frames.length <= 1) return undefined;
    let rafId = 0;
    let lastTs: number | null = null;
    let carry = 0;

    const tick = (ts: number) => {
      if (lastTs == null) {
        lastTs = ts;
      } else {
        const dtSec = Math.min(0.25, Math.max(0, (ts - lastTs) / 1000));
        lastTs = ts;
        carry += dtSec * speedRef.current;
        const step = Math.floor(carry);
        if (step >= 1) {
          carry -= step;
          const next = frameIdxRef.current + step;
          if (next >= frames.length - 1) {
            frameIdxRef.current = frames.length - 1;
            setFrameIdx(frames.length - 1);
            setIsPlaying(false);
            return;
          }
          frameIdxRef.current = next;
          setFrameIdx(next);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, prefersReducedMotion, frames.length]);

  const handleTogglePlay = useCallback(() => {
    if (prefersReducedMotion || frames.length <= 1) return;
    setIsPlaying((prev) => {
      if (!prev && safeFrameIdx >= frames.length - 1) {
        setFrameIdx(0);
      }
      return !prev;
    });
  }, [prefersReducedMotion, frames.length, safeFrameIdx]);

  const handleStep = useCallback(
    (delta: number) => {
      setIsPlaying(false);
      setFrameIdx((prev) => Math.min(maxIdx, Math.max(0, prev + delta)));
    },
    [maxIdx],
  );

  const narrative = useMemo(
    () => renderChapter7Narrative(bundle, currentFrame, sprt),
    [bundle, currentFrame, sprt],
  );

  // Fire optional reactive narration callback on user-driven frame changes (never 60Hz spam while playing)
  const lastNotifiedRef = useRef<string>(`${bundle.summary.job_id}|${maxIdx}`);
  useEffect(() => {
    if (isPlaying) return;
    const key = `${bundle.summary.job_id}|${safeFrameIdx}`;
    if (key === lastNotifiedRef.current) return;
    const prevJob = lastNotifiedRef.current.split('|')[0];
    lastNotifiedRef.current = key;
    if (prevJob === bundle.summary.job_id) {
      onFrameChange?.(narrative);
    }
  }, [bundle.summary.job_id, safeFrameIdx, isPlaying, narrative, onFrameChange]);

  // Precompute base sampled indices once per strategy so regime bands never recompute on playback
  const baseSampledIndices = useMemo(() => {
    if (frames.length === 0) return [] as number[];
    const stride = frames.length > 420 ? Math.ceil(frames.length / 400) : 1;
    const set = new Set<number>();
    for (let i = 0; i < frames.length; i += stride) set.add(i);
    set.add(0);
    set.add(frames.length - 1);
    return Array.from(set).sort((a, b) => a - b);
  }, [frames]);

  // Merge adjacent equal-regime bands and snap once to base sampled dates
  const timelineRegimeBands = useMemo(() => {
    const rawBands = bundle.chartData?.regime_bands;
    if (!rawBands || rawBands.length === 0 || baseSampledIndices.length === 0) return [];

    const dates = baseSampledIndices.map((idx) => frames[idx].bar.date);
    const snapDate = (target: string): string => {
      let lo = 0;
      let hi = dates.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (dates[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      return dates[lo];
    };

    const merged: Array<{ start_date: string; end_date: string; regime: RegimeId }> = [];
    for (const b of rawBands) {
      if (b.regime !== 0 && b.regime !== 1 && b.regime !== 2 && b.regime !== 3) continue;
      const last = merged[merged.length - 1];
      if (last && last.regime === b.regime) {
        if (b.end_date > last.end_date) last.end_date = b.end_date;
      } else {
        merged.push({ start_date: b.start_date, end_date: b.end_date, regime: b.regime });
      }
    }

    return merged
      .map((b, i) => ({
        key: `${b.start_date}-${b.end_date}-${i}`,
        x1: snapDate(b.start_date),
        x2: snapDate(b.end_date),
        regime: b.regime,
      }))
      .filter((b) => b.x1 < b.x2);
  }, [bundle.chartData?.regime_bands, baseSampledIndices, frames]);

  // Downsample timeline to keep 60 bars/sec playback silky while preserving exact active frame
  const timelineChartData = useMemo(() => {
    if (frames.length === 0) return [];
    const picked = new Set<number>(baseSampledIndices);
    picked.add(safeFrameIdx);

    return Array.from(picked)
      .sort((a, b) => a - b)
      .map((idx) => {
        const f = frames[idx];
        const elapsed = idx <= safeFrameIdx;
        return {
          idx,
          date: f.bar.date,
          equityElapsed: elapsed ? f.bar.equity : null,
          equityPending: idx >= safeFrameIdx ? f.bar.equity : null,
          drawdownElapsed: elapsed ? f.drawdownPct : null,
          regime: f.bar.regime,
        };
      });
  }, [frames, baseSampledIndices, safeFrameIdx]);

  const cusumAlarms = useMemo(
    () => cusum.filter((pt) => pt.alarm != null).length,
    [cusum],
  );
  const activeCusumTradeIdx = currentFrame?.cusum?.i ?? 0;
  const activeSprtTradeIdx = currentFrame?.tradesClosed ?? 0;

  const sprtDomain: [number, number] = useMemo(() => {
    if (!sprt) return [-3, 3.5];
    let minV = sprt.lowerB - 0.5;
    let maxV = sprt.upperA + 0.5;
    for (const pt of sprt.points) {
      if (pt.llr < minV) minV = pt.llr - 0.3;
      if (pt.llr > maxV) maxV = pt.llr + 0.3;
    }
    return [Number(minV.toFixed(2)), Number(maxV.toFixed(2))];
  }, [sprt]);

  const riskRuleKeys = p ? Object.keys(p.risk_rules) : [];
  const hasMonitoringThresholds =
    p?.monitoring_thresholds != null && Object.keys(p.monitoring_thresholds).length > 0;

  const timelineTableSample = useMemo(() => {
    if (frames.length === 0) return [];
    const start = Math.max(0, safeFrameIdx - 5);
    const end = Math.min(frames.length - 1, safeFrameIdx + 5);
    const slice = frames.slice(start, end + 1);
    return slice;
  }, [frames, safeFrameIdx]);

  const finalSprtState =
    sprt && sprt.points.length > 0
      ? sprt.points[sprt.points.length - 1].state
      : 'unavailable';

  return (
    <div className="space-y-6" data-testid="chapter-7-bot">
      {/* Chapter Header & Speed-1 Narrative (1 eyebrow here) */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow !text-text-2 !mb-0">
            Chapter 07 · The Bot — What will it do without me?
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
            >
              In-sample replay — NOT live broker fills
            </Badge>
            <LensChip
              lensId="ch7.monitors"
              label="YELLOW · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </div>

        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          Causal replay spans {frames.length.toLocaleString()} sessions with {cusumAlarms} CUSUM
          alarm{cusumAlarms === 1 ? '' : 's'} and SPRT state &ldquo;{finalSprtState}&rdquo;.
        </h2>

        <p
          className="max-w-4xl text-sm leading-relaxed text-text-2"
          aria-live={isPlaying ? 'off' : 'polite'}
        >
          {narrative}
        </p>
      </section>

      {/* 12-Col Cockpit Playback Stage with Docked Transport Bar */}
      <section className="space-y-4">
        {/* Docked Transport Bar */}
        <div className="rounded-lg border border-hairline-strong bg-surface p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Replay transport controls">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx(0);
                }}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Jump to first bar"
              >
                <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                Start
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => handleStep(-1)}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Step back 1 bar"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                -1
              </Button>
              <Button
                type="button"
                size="xs"
                variant={isPlaying ? 'secondary' : 'default'}
                onClick={handleTogglePlay}
                disabled={prefersReducedMotion || frames.length <= 1}
                aria-pressed={isPlaying}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Play
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => handleStep(1)}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Step forward 1 bar"
              >
                +1
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx(maxIdx);
                }}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Jump to last bar"
              >
                End
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>

            {/* Speed Selector */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
                <span className="font-mono text-[10px] uppercase text-text-2 mr-1">Speed</span>
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setSpeed(opt)}
                    aria-pressed={speed === opt}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                      speed === opt
                        ? 'border-text bg-text text-bg font-semibold'
                        : 'border-hairline-strong bg-surface text-text-2 hover:text-text hover:bg-surface-2'
                    }`}
                  >
                    {opt} bars/s
                  </button>
                ))}
              </div>
              <div className="font-mono text-xs text-text numeric-data">
                Bar {frames.length > 0 ? safeFrameIdx + 1 : 0} / {frames.length} ·{' '}
                <span className="text-text-2">{currentFrame?.bar.date ?? '—'}</span>
              </div>
            </div>
          </div>

          {/* Day Scrubber */}
          <div className="flex items-center gap-3">
            <span className="font-mono text-[10px] text-text-2 shrink-0">
              {frames[0]?.bar.date ?? '—'}
            </span>
            <Slider
              aria-label="Day scrubber"
              min={0}
              max={maxIdx}
              step={1}
              value={[safeFrameIdx]}
              onValueChange={(vals) => {
                const next = vals[0];
                if (typeof next === 'number') {
                  setIsPlaying(false);
                  setFrameIdx(next);
                }
              }}
              disabled={frames.length <= 1}
            />
            <span className="font-mono text-[10px] text-text-2 shrink-0">
              {frames[maxIdx]?.bar.date ?? '—'}
            </span>
          </div>

          {prefersReducedMotion && (
            <p className="text-[11px] font-mono text-text-2">
              Reduced-motion preference active: continuous playback is disabled; use Step -1 / +1
              or the day scrubber to inspect bars.
            </p>
          )}
        </div>

        {/* 9/3 Timeline Chart & Live Bot Telemetry HUD */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* 9-col Equity & Drawdown Timeline */}
          <V3Card className="lg:col-span-9">
            <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Equity curve & underwater drawdown replay
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  Solid trace reflects data dated on or before {currentFrame?.bar.date ?? '—'};
                  ~10% capital deployed per trade.
                </p>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setShowTimelineTable((prev) => !prev)}
                aria-pressed={showTimelineTable}
              >
                {showTimelineTable ? (
                  <>
                    <LineChartIcon className="h-3 w-3" aria-hidden="true" />
                    View as chart
                  </>
                ) : (
                  <>
                    <TableIcon className="h-3 w-3" aria-hidden="true" />
                    View as table
                  </>
                )}
              </Button>
            </V3CardHead>

            <V3CardBody className="space-y-3">
              {frames.length === 0 ? (
                <p className="py-12 text-center text-xs text-text-2">
                  No time-series bars available for playback.
                </p>
              ) : showTimelineTable ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                        <th className="py-2 pr-3">Bar</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Regime</th>
                        <th className="py-2 pr-3">Close (Pre-Split)</th>
                        <th className="py-2 pr-3">Equity (start = 1.0)</th>
                        <th className="py-2 pr-3">Drawdown</th>
                        <th className="py-2">Closed Trades</th>
                      </tr>
                    </thead>
                    <tbody>
                      {timelineTableSample.map((f) => {
                        const active = f.bar.idx === safeFrameIdx;
                        const reg = f.bar.regime != null ? REGIME_PALETTE[f.bar.regime] : null;
                        return (
                          <tr
                            key={f.bar.idx}
                            className={`border-b border-hairline ${
                              active ? 'bg-surface-2/80 font-semibold' : ''
                            }`}
                          >
                            <td className="py-2 pr-3 font-mono text-text-2">{f.bar.idx + 1}</td>
                            <td className="py-2 pr-3 font-mono text-text">{f.bar.date}</td>
                            <td className="py-2 pr-3 font-mono text-text-2">
                              {reg ? `${reg.code} · ${reg.name}` : '—'}
                            </td>
                            <td className="py-2 pr-3 font-mono text-text-2 numeric-data">
                              {fmtUsd(f.bar.close)}
                            </td>
                            <td className="py-2 pr-3 font-mono text-text numeric-data">
                              {f.bar.equity != null && Number.isFinite(f.bar.equity)
                                ? f.bar.equity.toFixed(4)
                                : '—'}
                            </td>
                            <td className="py-2 pr-3 font-mono text-alert numeric-data">
                              {f.drawdownPct != null ? fmtPct(f.drawdownPct, 2, false) : '—'}
                            </td>
                            <td className="py-2 font-mono text-text-2 numeric-data">
                              {f.tradesClosed}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Top: Equity panel */}
                  <div className="h-[210px] w-full">
                    <ResponsiveContainer width="100%" height={210}>
                      <ComposedChart
                        data={timelineChartData}
                        syncId="ch7-cockpit"
                        margin={{ top: 10, right: 16, left: 16, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                        {timelineRegimeBands.map((b) => (
                          <ReferenceArea
                            key={b.key}
                            x1={b.x1}
                            x2={b.x2}
                            fill={REGIME_PALETTE[b.regime].color}
                            fillOpacity={0.14}
                          />
                        ))}
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                          minTickGap={48}
                        />
                        <YAxis
                          domain={['auto', 'auto']}
                          tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                          tickFormatter={(v: number) => v.toFixed(2)}
                          label={{
                            value: 'Equity (start = 1.0)',
                            angle: -90,
                            position: 'insideLeft',
                            offset: -4,
                            style: {
                              fontSize: 10,
                              fill: 'var(--text-2)',
                              textAnchor: 'middle',
                              fontFamily: 'var(--f-mono)',
                            },
                          }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            fontSize: 11,
                            fontFamily: 'var(--f-mono)',
                          }}
                          formatter={(val: number, name: string) => [
                            Number.isFinite(val) ? val.toFixed(4) : '—',
                            name === 'equityElapsed' ? 'Equity (Causal)' : 'Equity (Unreplayed)',
                          ]}
                        />
                        {currentFrame && (
                          <ReferenceLine
                            x={currentFrame.bar.date}
                            stroke="var(--text)"
                            strokeWidth={1.5}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey="equityPending"
                          name="equityPending"
                          stroke="var(--text-2)"
                          strokeOpacity={0.35}
                          strokeDasharray="3 3"
                          strokeWidth={1.25}
                          dot={false}
                          isAnimationActive={false}
                          connectNulls={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="equityElapsed"
                          name="equityElapsed"
                          stroke={SERIES_PALETTE.strategy}
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                          connectNulls={false}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Bottom: Underwater Drawdown panel */}
                  <div className="h-[125px] w-full">
                    <ResponsiveContainer width="100%" height={125}>
                      <AreaChart
                        data={timelineChartData}
                        syncId="ch7-cockpit"
                        margin={{ top: 6, right: 16, left: 16, bottom: 24 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                          minTickGap={48}
                          label={{
                            value: 'Session Date (YYYY-MM-DD)',
                            position: 'insideBottom',
                            offset: -15,
                            style: {
                              fontSize: 10,
                              fill: 'var(--text-2)',
                              fontFamily: 'var(--f-mono)',
                            },
                          }}
                        />
                        <YAxis
                          domain={['auto', 0]}
                          tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                          tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                          label={{
                            value: 'Drawdown (%)',
                            angle: -90,
                            position: 'insideLeft',
                            offset: -4,
                            style: {
                              fontSize: 10,
                              fill: 'var(--text-2)',
                              textAnchor: 'middle',
                              fontFamily: 'var(--f-mono)',
                            },
                          }}
                        />
                        <ReferenceLine y={0} stroke="var(--text-2)" />
                        {currentFrame && (
                          <ReferenceLine
                            x={currentFrame.bar.date}
                            stroke="var(--text)"
                            strokeWidth={1.5}
                          />
                        )}
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            fontSize: 11,
                            fontFamily: 'var(--f-mono)',
                          }}
                          formatter={(val: number) => [`${val.toFixed(2)}%`, 'Drawdown']}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdownElapsed"
                          name="Drawdown"
                          stroke="var(--alert)"
                          fill="var(--alert)"
                          fillOpacity={0.18}
                          strokeWidth={1.5}
                          isAnimationActive={false}
                          connectNulls={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2 text-[11px] font-mono text-text-2">
                <div className="flex flex-wrap items-center gap-2">
                  {([0, 1, 2, 3] as const).map((r) => (
                    <span key={r} className="inline-flex items-center gap-1">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm border border-text-2/40"
                        style={{ backgroundColor: `${REGIME_PALETTE[r].color}40` }}
                      />
                      {REGIME_PALETTE[r].code} {REGIME_PALETTE[r].name}
                    </span>
                  ))}
                </div>
                <span>
                  n = {frames.length.toLocaleString()} sessions · Interval not available (single
                  path_id=0 in-sample replay)
                </span>
              </div>
            </V3CardBody>
          </V3Card>

          {/* 3-col Strictly Causal Bot Telemetry HUD */}
          <V3Card className="lg:col-span-3 flex flex-col">
            <V3CardHead className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Gauge className="h-4 w-4 text-text-2" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-text">Bot Telemetry HUD</h3>
              </div>
              <Badge variant="outline" className="font-mono text-[10px] text-text-2">
                Causal
              </Badge>
            </V3CardHead>

            <V3CardBody className="flex-1 flex flex-col justify-between space-y-3">
              <dl className="space-y-2.5 text-xs" aria-live="off">
                <HudRow label="Date" value={currentFrame?.bar.date ?? '—'} />
                <HudRow
                  label="Close (Pre-Split)"
                  value={fmtUsd(currentFrame?.bar.close)}
                  sub="USD, pre-2020-split share basis"
                />
                <div className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
                  <dt className="font-mono text-[11px] text-text-2">Regime</dt>
                  <dd>
                    <RegimeBadge regime={currentFrame?.bar.regime ?? null} />
                  </dd>
                </div>
                <HudRow
                  label="Equity (start = 1.0)"
                  value={
                    currentFrame?.bar.equity != null &&
                    Number.isFinite(currentFrame.bar.equity)
                      ? currentFrame.bar.equity.toFixed(4)
                      : '—'
                  }
                />
                <HudRow
                  label="Drawdown"
                  value={
                    currentFrame?.drawdownPct != null
                      ? fmtPct(currentFrame.drawdownPct, 2, false)
                      : '—'
                  }
                  valueClass={
                    (currentFrame?.drawdownPct ?? 0) < -1 ? 'text-alert' : 'text-text'
                  }
                />
                <HudRow
                  label="Trades Closed"
                  value={`${currentFrame?.tradesClosed ?? 0} / ${totalClosedTrades}`}
                />
                <HudRow
                  label="Position"
                  value={
                    currentFrame?.openTradeId
                      ? `Open (${currentFrame.openTradeId.slice(0, 10)})`
                      : 'Flat'
                  }
                  valueClass={currentFrame?.openTradeId ? 'text-mint-2' : 'text-text-2'}
                />
                <HudRow
                  label="CUSUM S⁺ / S⁻"
                  value={
                    currentFrame?.cusum
                      ? `${currentFrame.cusum.sPos.toFixed(2)} / ${currentFrame.cusum.sNeg.toFixed(2)}`
                      : '0.00 / 0.00'
                  }
                  sub={
                    currentFrame?.cusum?.alarm
                      ? `Alarm triggered (${currentFrame.cusum.alarm})`
                      : 'Threshold h = 5.0'
                  }
                />
                <HudRow
                  label="SPRT Λ & State"
                  value={
                    currentFrame
                      ? currentFrame.sprtLlr != null
                        ? `${currentFrame.sprtLlr.toFixed(2)} · ${currentFrame.sprtState}`
                        : 'Unavailable'
                      : '—'
                  }
                  valueClass={
                    currentFrame?.sprtState === 'degraded'
                      ? 'text-alert'
                      : currentFrame?.sprtState === 'healthy'
                        ? 'text-mint-2'
                        : 'text-text'
                  }
                  last
                />
              </dl>

              <p className="border-t border-hairline pt-2 text-[11px] text-text-2">
                Reads only bars and exits dated ≤{' '}
                <span className="font-mono text-text">{currentFrame?.bar.date ?? '—'}</span>.
              </p>
            </V3CardBody>
          </V3Card>
        </div>
      </section>

      {/* 6/6 Monitors: CUSUM & Bernoulli SPRT */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 6-col: Unit-Size Two-Sided CUSUM */}
        <V3Card className="lg:col-span-6">
          <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-text">
                Unit-size two-sided CUSUM (k = 0.5, h = 5.0)
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                In-sample replay — NOT live broker fills · standardized against backtest μ₀ / σ₀
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => setShowCusumTable((prev) => !prev)}
                aria-pressed={showCusumTable}
              >
                {showCusumTable ? (
                  <>
                    <LineChartIcon className="h-3 w-3" aria-hidden="true" />
                    View as chart
                  </>
                ) : (
                  <>
                    <TableIcon className="h-3 w-3" aria-hidden="true" />
                    View as table
                  </>
                )}
              </Button>
            </div>
          </V3CardHead>

          <V3CardBody className="space-y-3">
            {cusum.length === 0 ? (
              <p className="py-10 text-center text-xs text-text-2">
                CUSUM requires passport return mean/std and closed trades.
              </p>
            ) : showCusumTable ? (
              <div className="max-h-[260px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">Exit Date</th>
                      <th className="py-2 pr-3">z (x)</th>
                      <th className="py-2 pr-3">S⁺</th>
                      <th className="py-2 pr-3">S⁻</th>
                      <th className="py-2">Alarm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cusum.map((pt) => (
                      <tr
                        key={pt.i}
                        className={`border-b border-hairline ${
                          pt.i === activeCusumTradeIdx ? 'bg-surface-2/80 font-semibold' : ''
                        }`}
                      >
                        <td className="py-1.5 pr-3 font-mono text-text-2">{pt.i}</td>
                        <td className="py-1.5 pr-3 font-mono text-text">{pt.date}</td>
                        <td className="py-1.5 pr-3 font-mono text-text-2 numeric-data">
                          {pt.x.toFixed(2)}
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-text numeric-data">
                          {pt.sPos.toFixed(2)}
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-text numeric-data">
                          {pt.sNeg.toFixed(2)}
                        </td>
                        <td className="py-1.5 font-mono text-alert">
                          {pt.alarm ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[250px] w-full">
                <ResponsiveContainer width="100%" height={250}>
                  <ComposedChart
                    data={cusum}
                    margin={{ top: 14, right: 16, left: 14, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="i"
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      label={{
                        value: 'Closed Trade # (Ordered by Exit Date)',
                        position: 'insideBottom',
                        offset: -16,
                        style: {
                          fontSize: 10,
                          fill: 'var(--text-2)',
                          fontFamily: 'var(--f-mono)',
                        },
                      }}
                    />
                    <YAxis
                      domain={[0, (dataMax: number) => Math.max(5.5, Math.ceil(dataMax + 0.5))]}
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      label={{
                        value: 'CUSUM (σ units)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -2,
                        style: {
                          fontSize: 10,
                          fill: 'var(--text-2)',
                          textAnchor: 'middle',
                          fontFamily: 'var(--f-mono)',
                        },
                      }}
                    />
                    <ReferenceLine
                      y={5.0}
                      stroke="var(--alert)"
                      strokeDasharray="4 3"
                      label={{
                        value: 'Alarm h = 5.0',
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    <ReferenceLine
                      y={0.5}
                      stroke="var(--text-2)"
                      strokeDasharray="2 3"
                      label={{
                        value: 'k = 0.5',
                        position: 'insideBottomRight',
                        fill: 'var(--text-2)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    {activeCusumTradeIdx > 0 && (
                      <ReferenceLine
                        x={activeCusumTradeIdx}
                        stroke="var(--text)"
                        strokeDasharray="2 2"
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                        fontFamily: 'var(--f-mono)',
                      }}
                      formatter={(val: number, name: string) => [
                        val.toFixed(3),
                        name === 'sPos' ? 'S⁺ (Upside)' : 'S⁻ (Downside)',
                      ]}
                    />
                    <Line
                      type="monotone"
                      dataKey="sPos"
                      name="sPos"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2}
                      isAnimationActive={false}
                      dot={(dotProps: {
                        cx?: number;
                        cy?: number;
                        payload?: CusumPoint;
                      }) => {
                        const { cx, cy, payload } = dotProps;
                        if (cx == null || cy == null || payload?.alarm !== 'up') {
                          return <g key={`sp-${payload?.i ?? 0}`} />;
                        }
                        return (
                          <circle
                            key={`sp-alarm-${payload.i}`}
                            cx={cx}
                            cy={cy}
                            r={5}
                            fill="var(--alert)"
                            stroke="var(--surface)"
                            strokeWidth={1.5}
                          />
                        );
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="sNeg"
                      name="sNeg"
                      stroke="#D55E00"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                      isAnimationActive={false}
                      dot={(dotProps: {
                        cx?: number;
                        cy?: number;
                        payload?: CusumPoint;
                      }) => {
                        const { cx, cy, payload } = dotProps;
                        if (cx == null || cy == null || payload?.alarm !== 'down') {
                          return <g key={`sn-${payload?.i ?? 0}`} />;
                        }
                        return (
                          <circle
                            key={`sn-alarm-${payload.i}`}
                            cx={cx}
                            cy={cy}
                            r={5}
                            fill="var(--alert)"
                            stroke="var(--surface)"
                            strokeWidth={1.5}
                          />
                        );
                      }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            <p className="border-t border-hairline pt-2 text-[11px] font-mono text-text-2">
              n = {cusum.length} closed trades · k = 0.5, h = 5.0 (~465 trades false-alarm ARL
              under normal returns; side resets on alarm). Interval not available (sequential
              control chart).
            </p>
          </V3CardBody>
        </V3Card>

        {/* Right 6-col: Win-Rate Bernoulli SPRT */}
        <V3Card className="lg:col-span-6">
          <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-text">
                Win-rate Bernoulli SPRT sequential test
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                In-sample replay — NOT live broker fills · H₀ = backtest win rate vs H₁ = breakeven
                1/(1+b)
              </p>
            </div>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setShowSprtTable((prev) => !prev)}
              aria-pressed={showSprtTable}
            >
              {showSprtTable ? (
                <>
                  <LineChartIcon className="h-3 w-3" aria-hidden="true" />
                  View as chart
                </>
              ) : (
                <>
                  <TableIcon className="h-3 w-3" aria-hidden="true" />
                  View as table
                </>
              )}
            </Button>
          </V3CardHead>

          <V3CardBody className="space-y-3">
            {sprt && sprtConfig && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 rounded border border-hairline bg-surface-2/40 px-2.5 py-1.5 font-mono text-[11px] text-text-2">
                <span>
                  p₀=<strong className="text-text">{sprtConfig.p0.toFixed(3)}</strong>
                </span>
                <span>
                  p₁=<strong className="text-text">{sprtConfig.p1.toFixed(3)}</strong>
                </span>
                <span>α=0.05 · β=0.10</span>
                <span>
                  A=<strong className="text-alert">+{sprt.upperA.toFixed(3)}</strong>
                </span>
                <span>
                  B=<strong className="text-mint-2">{sprt.lowerB.toFixed(3)}</strong>
                </span>
                <span>
                  E[N|H₀]≈<strong className="text-text">{sprt.expectedNHealthy}</strong> trades
                </span>
              </div>
            )}

            {!sprt || sprt.points.length === 0 ? (
              <p className="py-10 text-center text-xs text-text-2">
                SPRT requires valid win rate and payoff ratio (0 &lt; p₁ &lt; p₀ &lt; 1).
              </p>
            ) : showSprtTable ? (
              <div className="max-h-[220px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">Exit Date</th>
                      <th className="py-2 pr-3">LLR (Λ)</th>
                      <th className="py-2">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sprt.points.map((pt) => (
                      <tr
                        key={pt.i}
                        className={`border-b border-hairline ${
                          pt.i === activeSprtTradeIdx ? 'bg-surface-2/80 font-semibold' : ''
                        }`}
                      >
                        <td className="py-1.5 pr-3 font-mono text-text-2">{pt.i}</td>
                        <td className="py-1.5 pr-3 font-mono text-text">{pt.date}</td>
                        <td className="py-1.5 pr-3 font-mono text-text numeric-data">
                          {pt.llr.toFixed(3)}
                        </td>
                        <td className="py-1.5 font-mono text-text-2">{pt.state}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart
                    data={sprt.points}
                    margin={{ top: 14, right: 16, left: 14, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="i"
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      label={{
                        value: 'Closed Trade # (Ordered by Exit Date)',
                        position: 'insideBottom',
                        offset: -16,
                        style: {
                          fontSize: 10,
                          fill: 'var(--text-2)',
                          fontFamily: 'var(--f-mono)',
                        },
                      }}
                    />
                    <YAxis
                      domain={sprtDomain}
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      label={{
                        value: 'Log-Likelihood (Λ)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -2,
                        style: {
                          fontSize: 10,
                          fill: 'var(--text-2)',
                          textAnchor: 'middle',
                          fontFamily: 'var(--f-mono)',
                        },
                      }}
                    />
                    <ReferenceLine
                      y={sprt.upperA}
                      stroke="var(--alert)"
                      strokeDasharray="4 3"
                      label={{
                        value: `Degraded A = +${sprt.upperA.toFixed(3)}`,
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    <ReferenceLine y={0} stroke="var(--text-2)" strokeDasharray="2 2" />
                    <ReferenceLine
                      y={sprt.lowerB}
                      stroke="var(--mint-2)"
                      strokeDasharray="4 3"
                      label={{
                        value: `Healthy B = ${sprt.lowerB.toFixed(3)}`,
                        position: 'insideBottomRight',
                        fill: 'var(--mint-2)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    {activeSprtTradeIdx > 0 && (
                      <ReferenceLine
                        x={activeSprtTradeIdx}
                        stroke="var(--text)"
                        strokeDasharray="2 2"
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                        fontFamily: 'var(--f-mono)',
                      }}
                      formatter={(val: number) => [val.toFixed(3), 'SPRT Λ']}
                    />
                    <Line
                      type="monotone"
                      dataKey="llr"
                      name="SPRT Λ"
                      stroke={SERIES_PALETTE.strategy}
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}

            <p className="border-t border-hairline pt-2 text-[11px] font-mono text-text-2">
              n = {sprt?.points.length ?? 0} closed trades · In-sample replay — NOT live broker
              fills. Sequential error bounds α = 0.05 (A = +{sprt?.upperA.toFixed(3) ?? '2.890'}),
              β = 0.10 (B = {sprt?.lowerB.toFixed(3) ?? '-2.251'}); ~
              {sprt?.expectedNHealthy ?? '—'} expected trades to confirm H₀ (confidence interval
              not applicable for pointwise LLR).
            </p>
          </V3CardBody>
        </V3Card>
      </section>

      {/* Circuit-Breaker Strip (1 eyebrow allowed here — section 3) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow !text-text-2">Circuit-Breaker Architecture</div>
            <h3 className="font-display text-2xl font-normal text-text">
              Permanent latches halt until cleared; reversible throttles recover automatically
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
            >
              Thresholds illustrative — risk_rules {riskRuleKeys.length === 0 ? '{}' : `(${riskRuleKeys.length})`} &amp; monitoring_thresholds{' '}
              {hasMonitoringThresholds ? 'set' : 'null'}
            </Badge>
            <LensChip
              lensId="ch7.breakers"
              label="AMBER · T2"
              tone="amber"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Permanent Latch */}
          <V3Card className="border-l-4 border-l-alert">
            <V3CardHead className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-alert shrink-0" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-text">
                  {V8_RELABELS.circuitBreakerLatch}
                </h4>
              </div>
              <Badge
                variant="outline"
                className="border-alert/45 bg-alert/10 text-alert font-mono text-[10px]"
              >
                Operator Clear
              </Badge>
            </V3CardHead>
            <V3CardBody className="divide-y divide-hairline">
              {PERMANENT_LATCH_RULES.map((rule) => (
                <div key={rule.name} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold text-text">{rule.name}</span>
                    <span className="font-mono text-[11px] text-alert">{rule.threshold}</span>
                  </div>
                  <p className="text-xs text-text-2">{rule.action}</p>
                </div>
              ))}
              {viewMode === 'evidence' && (
                <div className="pt-2.5 font-mono text-[11px] text-text-2 flex items-center gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5 text-alert shrink-0" aria-hidden="true" />
                  SH-003 AUTO_RESUME is retired; latched bots require explicit operator recovery.
                </div>
              )}
            </V3CardBody>
          </V3Card>

          {/* Reversible Throttle */}
          <V3Card className="border-l-4 border-l-warn">
            <V3CardHead className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <RefreshCw className="h-4 w-4 text-warn shrink-0" aria-hidden="true" />
                <h4 className="text-sm font-semibold text-text">
                  Reversible throttle: size returns when the condition clears
                </h4>
              </div>
              <Badge
                variant="outline"
                className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
              >
                Auto-Restore
              </Badge>
            </V3CardHead>
            <V3CardBody className="divide-y divide-hairline">
              {REVERSIBLE_THROTTLE_RULES.map((rule) => (
                <div key={rule.name} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-semibold text-text">{rule.name}</span>
                    <span className="font-mono text-[11px] text-text-2">{rule.threshold}</span>
                  </div>
                  <p className="text-xs text-text-2">{rule.action}</p>
                </div>
              ))}
              {viewMode === 'evidence' && (
                <div className="pt-2.5 font-mono text-[11px] text-text-2 flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-warn shrink-0" aria-hidden="true" />
                  Passport carries risk_rules=
                  {riskRuleKeys.length === 0 ? '{}' : `{${riskRuleKeys.join(', ')}}`} and
                  monitoring_thresholds={hasMonitoringThresholds ? 'configured' : 'null'};
                  thresholds above are illustrative runtime defaults.
                </div>
              )}
            </V3CardBody>
          </V3Card>
        </div>
      </section>

      {/* Self-Healing Capability Map (SH-001 to SH-008) */}
      <V3Card>
        <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-text-2" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-text">
                Self-healing capability map (SH-001 through SH-008)
              </h3>
              <p className="text-xs text-text-2 mt-0.5">
                Verified against engine contract SelfHealingEventType; deleted, retired, and
                unregistered entries surfaced explicitly.
              </p>
            </div>
          </div>
          <LensChip
            lensId="ch7.sh_map"
            label="AMBER · T2"
            tone="amber"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        </V3CardHead>

        <V3CardBody>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SH_CAPABILITIES.map((cap) => {
              const badge = shStatusBadge(cap.status);
              return (
                <div
                  key={cap.id}
                  className="rounded-md border border-hairline-strong bg-surface-2/30 p-3 flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-text">{cap.id}</span>
                      <Badge
                        variant="outline"
                        className={`font-mono text-[9px] ${badge.className}`}
                      >
                        {badge.label}
                      </Badge>
                    </div>
                    <div className="font-mono text-xs font-medium text-text">
                      {cap.name ?? 'Source needed'}
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-text-2">{cap.note}</p>
                </div>
              );
            })}
          </div>
        </V3CardBody>
      </V3Card>
    </div>
  );
}

function HudRow({
  label,
  value,
  sub,
  valueClass = 'text-text',
  last = false,
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
  last?: boolean;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-2 ${
        last ? '' : 'border-b border-hairline pb-2'
      }`}
    >
      <dt className="font-mono text-[11px] text-text-2 shrink-0">{label}</dt>
      <dd className="text-right min-w-0">
        <div className={`font-mono text-xs font-semibold numeric-data ${valueClass}`}>{value}</div>
        {sub && <div className="text-[10px] text-text-2 mt-0.5">{sub}</div>}
      </dd>
    </div>
  );
}
