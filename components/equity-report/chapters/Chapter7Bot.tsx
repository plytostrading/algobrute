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
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import {
  ChapterLead,
  EditorialExhibit,
  EditorialNote,
  LensLink,
  StatusWord,
  ToggleTextButton,
  type StatusTone,
} from '@/components/equity-report/EditorialPrimitives';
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

function RegimeInline({ regime }: { regime: RegimeId | null }) {
  if (regime == null) {
    return <span className="font-mono text-[11px] text-text-2">— · UNKNOWN</span>;
  }
  const entry = REGIME_PALETTE[regime];
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-text">
      <span
        className="inline-block h-2 w-2 shrink-0"
        style={{ backgroundColor: entry.color }}
        aria-hidden="true"
      />
      {entry.code} · {entry.name}
    </span>
  );
}

function shStatusMeta(status: (typeof SH_CAPABILITIES)[number]['status']): {
  label: string;
  tone: StatusTone;
} {
  switch (status) {
    case 'active':
      return { label: 'active', tone: 'good' };
    case 'deleted':
      return { label: 'deleted 2026-08-06', tone: 'bad' };
    case 'retired':
      return { label: 'retired — operator recovery', tone: 'warn' };
    case 'source_needed':
      return { label: 'source needed', tone: 'muted' };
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
    return frames.slice(start, end + 1);
  }, [frames, safeFrameIdx]);

  const finalSprtState =
    sprt && sprt.points.length > 0 ? sprt.points[sprt.points.length - 1].state : 'unavailable';

  const transportBtnClass =
    'inline-flex items-center gap-1 border border-hairline-strong bg-surface px-2.5 py-1 font-mono text-[11px] text-text transition-colors hover:border-text disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="space-y-10" data-testid="chapter-7-bot">
      <ChapterLead
        eyebrow="Chapter 07 · The Bot — What will it do without me?"
        headline={`Causal replay spans ${frames.length.toLocaleString()} sessions with ${cusumAlarms} CUSUM alarm${cusumAlarms === 1 ? '' : 's'} and SPRT state “${finalSprtState}”.`}
        narrative={narrative}
        meta={<StatusWord tone="warn">In-sample replay — NOT live broker fills</StatusWord>}
        lens={{
          id: 'ch7.monitors',
          label: 'YELLOW · T1',
          lensOn,
          onInspect: onInspectLens,
        }}
      />

      {/* Playback Stage: Hairline Transport Bar + 9/3 Timeline & Telemetry HUD */}
      <section className="space-y-6">
        <div className="border-y border-hairline py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Replay transport controls"
            >
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx(0);
                }}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Jump to first bar"
              >
                <SkipBack className="h-3 w-3" aria-hidden="true" />
                Start
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => handleStep(-1)}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Step back 1 bar"
              >
                <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                -1
              </button>
              <button
                type="button"
                className={`inline-flex items-center gap-1 border px-3 py-1 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isPlaying
                    ? 'border-hairline-strong bg-surface text-text hover:border-text'
                    : 'border-text bg-text text-bg hover:opacity-90'
                }`}
                onClick={handleTogglePlay}
                disabled={prefersReducedMotion || frames.length <= 1}
                aria-pressed={isPlaying}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3 w-3" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" aria-hidden="true" />
                    Play
                  </>
                )}
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => handleStep(1)}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Step forward 1 bar"
              >
                +1
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => {
                  setIsPlaying(false);
                  setFrameIdx(maxIdx);
                }}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Jump to last bar"
              >
                End
                <SkipForward className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5" role="group" aria-label="Playback speed">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2 mr-1">
                  Speed
                </span>
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setSpeed(opt)}
                    aria-pressed={speed === opt}
                    className={`border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                      speed === opt
                        ? 'border-text bg-text text-bg font-medium'
                        : 'border-hairline-strong bg-surface text-text-2 hover:border-text hover:text-text'
                    }`}
                  >
                    {opt} bars/s
                  </button>
                ))}
              </div>
              <div className="font-mono text-xs text-text tabular-nums">
                Bar {frames.length > 0 ? safeFrameIdx + 1 : 0} / {frames.length} ·{' '}
                <span className="text-text-2">{currentFrame?.bar.date ?? '—'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono text-[10px] tabular-nums text-text-2 shrink-0">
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
            <span className="font-mono text-[10px] tabular-nums text-text-2 shrink-0">
              {frames[maxIdx]?.bar.date ?? '—'}
            </span>
          </div>

          {prefersReducedMotion && (
            <EditorialNote label="Reduced-motion preference active:">
              Continuous playback is disabled; use Step -1 / +1 or the day scrubber to inspect bars.
            </EditorialNote>
          )}
        </div>

        {/* 9/3 Timeline Chart & Strictly Causal Bot Telemetry HUD */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <EditorialExhibit
            className="lg:col-span-9"
            title="Equity curve & underwater drawdown replay"
            subtitle={`Solid trace reflects data dated on or before ${currentFrame?.bar.date ?? '—'}; ~10% capital deployed per trade.`}
            actions={
              <ToggleTextButton
                active={showTimelineTable}
                onClick={() => setShowTimelineTable((prev) => !prev)}
              >
                {showTimelineTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
            }
          >
            <div className="space-y-3">
              {frames.length === 0 ? (
                <p className="py-12 text-center text-xs text-text-2">
                  No time-series bars available for playback.
                </p>
              ) : showTimelineTable ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                        <th className="py-2 pr-3 font-normal">Bar</th>
                        <th className="py-2 pr-3 font-normal">Date</th>
                        <th className="py-2 pr-3 font-normal">Regime</th>
                        <th className="py-2 pr-3 font-normal">Close (Pre-Split)</th>
                        <th className="py-2 pr-3 font-normal">Equity (start = 1.0)</th>
                        <th className="py-2 pr-3 font-normal">Drawdown</th>
                        <th className="py-2 font-normal">Closed Trades</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline font-mono tabular-nums">
                      {timelineTableSample.map((f) => {
                        const active = f.bar.idx === safeFrameIdx;
                        const reg = f.bar.regime != null ? REGIME_PALETTE[f.bar.regime] : null;
                        return (
                          <tr
                            key={f.bar.idx}
                            className={active ? 'bg-bg-2 font-semibold' : undefined}
                          >
                            <td className="py-2 pr-3 text-text-2">{f.bar.idx + 1}</td>
                            <td className="py-2 pr-3 text-text">{f.bar.date}</td>
                            <td className="py-2 pr-3 text-text-2">
                              {reg ? `${reg.code} · ${reg.name}` : '—'}
                            </td>
                            <td className="py-2 pr-3 text-text-2">{fmtUsd(f.bar.close)}</td>
                            <td className="py-2 pr-3 text-text">
                              {f.bar.equity != null && Number.isFinite(f.bar.equity)
                                ? f.bar.equity.toFixed(4)
                                : '—'}
                            </td>
                            <td className="py-2 pr-3 text-alert">
                              {f.drawdownPct != null ? fmtPct(f.drawdownPct, 2, false) : '—'}
                            </td>
                            <td className="py-2 text-text-2">{f.tradesClosed}</td>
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

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-[11px] font-mono text-text-2">
                <div className="flex flex-wrap items-center gap-3">
                  {([0, 1, 2, 3] as const).map((r) => (
                    <span key={r} className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 border border-hairline-strong"
                        style={{ backgroundColor: `${REGIME_PALETTE[r].color}40` }}
                        aria-hidden="true"
                      />
                      {REGIME_PALETTE[r].code} {REGIME_PALETTE[r].name}
                    </span>
                  ))}
                </div>
                <span className="tabular-nums">
                  n = {frames.length.toLocaleString()} sessions · Interval not available (single
                  path_id=0 in-sample replay)
                </span>
              </div>
            </div>
          </EditorialExhibit>

          {/* 3-col Strictly Causal Bot Telemetry HUD */}
          <EditorialExhibit
            className="lg:col-span-3"
            title="Bot telemetry"
            actions={<StatusWord tone="muted">Causal</StatusWord>}
            footnote={
              <>
                Reads only bars and exits dated ≤{' '}
                <span className="font-mono text-text">{currentFrame?.bar.date ?? '—'}</span>.
              </>
            }
          >
            <dl className="divide-y divide-hairline text-xs" aria-live="off">
              <HudRow label="Date" value={currentFrame?.bar.date ?? '—'} />
              <HudRow
                label="Close (Pre-Split)"
                value={fmtUsd(currentFrame?.bar.close)}
                sub="USD, pre-2020-split share basis"
              />
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="font-mono text-[11px] text-text-2">Regime</dt>
                <dd>
                  <RegimeInline regime={currentFrame?.bar.regime ?? null} />
                </dd>
              </div>
              <HudRow
                label="Equity (start = 1.0)"
                value={
                  currentFrame?.bar.equity != null && Number.isFinite(currentFrame.bar.equity)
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
                valueClass={(currentFrame?.drawdownPct ?? 0) < -1 ? 'text-alert' : 'text-text'}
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
                valueClass={currentFrame?.openTradeId ? 'text-mint' : 'text-text-2'}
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
                      ? 'text-mint'
                      : 'text-text'
                }
              />
            </dl>
          </EditorialExhibit>
        </div>
      </section>

      {/* 6/6 Monitors: CUSUM & Bernoulli SPRT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <EditorialExhibit
          className="lg:col-span-6"
          title="Unit-size two-sided CUSUM (k = 0.5, h = 5.0)"
          subtitle="In-sample replay — NOT live broker fills · standardized against backtest μ₀ / σ₀."
          actions={
            <ToggleTextButton
              active={showCusumTable}
              onClick={() => setShowCusumTable((prev) => !prev)}
            >
              {showCusumTable ? 'View as chart' : 'View as table'}
            </ToggleTextButton>
          }
          footnote={
            <span className="font-mono tabular-nums">
              n = {cusum.length} closed trades · k = 0.5, h = 5.0 (~465 trades false-alarm ARL under
              normal returns; side resets on alarm). Interval not available (sequential control
              chart).
            </span>
          }
        >
          {cusum.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              CUSUM requires passport return mean/std and closed trades.
            </p>
          ) : showCusumTable ? (
            <div className="max-h-[260px] overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-bg">
                  <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 font-normal">#</th>
                    <th className="py-2 pr-3 font-normal">Exit Date</th>
                    <th className="py-2 pr-3 font-normal">z (x)</th>
                    <th className="py-2 pr-3 font-normal">S⁺</th>
                    <th className="py-2 pr-3 font-normal">S⁻</th>
                    <th className="py-2 font-normal">Alarm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline font-mono tabular-nums">
                  {cusum.map((pt) => (
                    <tr
                      key={pt.i}
                      className={pt.i === activeCusumTradeIdx ? 'bg-bg-2 font-semibold' : undefined}
                    >
                      <td className="py-1.5 pr-3 text-text-2">{pt.i}</td>
                      <td className="py-1.5 pr-3 text-text">{pt.date}</td>
                      <td className="py-1.5 pr-3 text-text-2">{pt.x.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-text">{pt.sPos.toFixed(2)}</td>
                      <td className="py-1.5 pr-3 text-text">{pt.sNeg.toFixed(2)}</td>
                      <td className="py-1.5 text-alert">{pt.alarm ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-[250px] w-full">
              <ResponsiveContainer width="100%" height={250}>
                <ComposedChart data={cusum} margin={{ top: 14, right: 16, left: 14, bottom: 26 }}>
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
                    dot={(dotProps: { cx?: number; cy?: number; payload?: CusumPoint }) => {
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
                    dot={(dotProps: { cx?: number; cy?: number; payload?: CusumPoint }) => {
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
        </EditorialExhibit>

        <EditorialExhibit
          className="lg:col-span-6"
          title="Win-rate Bernoulli SPRT sequential test"
          subtitle="In-sample replay — NOT live broker fills · H₀ = backtest win rate vs H₁ = breakeven 1/(1+b)."
          actions={
            <ToggleTextButton
              active={showSprtTable}
              onClick={() => setShowSprtTable((prev) => !prev)}
            >
              {showSprtTable ? 'View as chart' : 'View as table'}
            </ToggleTextButton>
          }
          footnote={
            <span className="font-mono tabular-nums">
              n = {sprt?.points.length ?? 0} closed trades · In-sample replay — NOT live broker
              fills. Sequential error bounds α = 0.05 (A = +{sprt?.upperA.toFixed(3) ?? '2.890'}),
              β = 0.10 (B = {sprt?.lowerB.toFixed(3) ?? '-2.251'}); ~
              {sprt?.expectedNHealthy ?? '—'} expected trades to confirm H₀ (confidence interval
              not applicable for pointwise LLR).
            </span>
          }
        >
          <div className="space-y-3">
            {sprt && sprtConfig && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-hairline py-2 font-mono text-[11px] tabular-nums text-text-2">
                <span>
                  p₀=<span className="font-medium text-text">{sprtConfig.p0.toFixed(3)}</span>
                </span>
                <span>
                  p₁=<span className="font-medium text-text">{sprtConfig.p1.toFixed(3)}</span>
                </span>
                <span>α=0.05 · β=0.10</span>
                <span>
                  A=<span className="font-medium text-alert">+{sprt.upperA.toFixed(3)}</span>
                </span>
                <span>
                  B=<span className="font-medium text-mint">{sprt.lowerB.toFixed(3)}</span>
                </span>
                <span>
                  E[N|H₀]≈<span className="font-medium text-text">{sprt.expectedNHealthy}</span>{' '}
                  trades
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
                  <thead className="sticky top-0 bg-bg">
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 font-normal">#</th>
                      <th className="py-2 pr-3 font-normal">Exit Date</th>
                      <th className="py-2 pr-3 font-normal">LLR (Λ)</th>
                      <th className="py-2 font-normal">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono tabular-nums">
                    {sprt.points.map((pt) => (
                      <tr
                        key={pt.i}
                        className={pt.i === activeSprtTradeIdx ? 'bg-bg-2 font-semibold' : undefined}
                      >
                        <td className="py-1.5 pr-3 text-text-2">{pt.i}</td>
                        <td className="py-1.5 pr-3 text-text">{pt.date}</td>
                        <td className="py-1.5 pr-3 text-text">{pt.llr.toFixed(3)}</td>
                        <td className="py-1.5 text-text-2">{pt.state}</td>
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
                      stroke="var(--mint)"
                      strokeDasharray="4 3"
                      label={{
                        value: `Healthy B = ${sprt.lowerB.toFixed(3)}`,
                        position: 'insideBottomRight',
                        fill: 'var(--mint)',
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
          </div>
        </EditorialExhibit>
      </div>

      {/* Circuit-Breaker Architecture (Clean Hairline Tables) */}
      <EditorialExhibit
        title="Permanent latches halt until cleared; reversible throttles recover automatically"
        subtitle={`Thresholds illustrative — risk_rules ${riskRuleKeys.length === 0 ? '{}' : `(${riskRuleKeys.length})`} & monitoring_thresholds ${hasMonitoringThresholds ? 'set' : 'null'}.`}
        actions={
          <LensLink
            lensId="ch7.breakers"
            label="AMBER · T2"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        }
      >
        <div className="space-y-6">
          {/* Permanent Latch Table */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-xs font-medium text-text">
                {V8_RELABELS.circuitBreakerLatch}
              </h4>
              <StatusWord tone="bad">Operator clear</StatusWord>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-y border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-4 font-normal">Rule</th>
                    <th className="py-2 pr-4 font-normal">Trigger Threshold</th>
                    <th className="py-2 font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {PERMANENT_LATCH_RULES.map((rule) => (
                    <tr key={rule.name}>
                      <td className="py-2.5 pr-4 font-medium text-text whitespace-nowrap">
                        {rule.name}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-alert whitespace-nowrap">
                        {rule.threshold}
                      </td>
                      <td className="py-2.5 text-text-2 leading-relaxed">{rule.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {viewMode === 'evidence' && (
              <EditorialNote label="Latch recovery policy:" tone="alert">
                SH-003 AUTO_RESUME is retired; latched bots require explicit operator recovery.
              </EditorialNote>
            )}
          </div>

          {/* Reversible Throttle Table */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-xs font-medium text-text">
                Reversible throttle: size returns when the condition clears
              </h4>
              <StatusWord tone="warn">Auto-restore</StatusWord>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-y border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-4 font-normal">Rule</th>
                    <th className="py-2 pr-4 font-normal">Trigger Threshold</th>
                    <th className="py-2 font-normal">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {REVERSIBLE_THROTTLE_RULES.map((rule) => (
                    <tr key={rule.name}>
                      <td className="py-2.5 pr-4 font-medium text-text whitespace-nowrap">
                        {rule.name}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-text-2 whitespace-nowrap">
                        {rule.threshold}
                      </td>
                      <td className="py-2.5 text-text-2 leading-relaxed">{rule.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {viewMode === 'evidence' && (
              <EditorialNote label="Passport rules:" tone="warn">
                Passport carries risk_rules=
                {riskRuleKeys.length === 0 ? '{}' : `{${riskRuleKeys.join(', ')}}`} and
                monitoring_thresholds={hasMonitoringThresholds ? 'configured' : 'null'}; thresholds
                above are illustrative runtime defaults.
              </EditorialNote>
            )}
          </div>
        </div>
      </EditorialExhibit>

      {/* Self-Healing Contract Map (SH-001 through SH-008) Hairline Table */}
      <EditorialExhibit
        title="Self-healing capability map (SH-001 through SH-008)"
        subtitle="Verified against engine contract SelfHealingEventType; deleted, retired, and unregistered entries surfaced explicitly."
        actions={
          <LensLink
            lensId="ch7.sh_map"
            label="AMBER · T2"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                <th className="py-2 pr-4 font-normal">ID</th>
                <th className="py-2 pr-4 font-normal">Contract Event</th>
                <th className="py-2 pr-4 font-normal">Status</th>
                <th className="py-2 font-normal">Contract Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {SH_CAPABILITIES.map((cap) => {
                const status = shStatusMeta(cap.status);
                return (
                  <tr key={cap.id}>
                    <td className="py-2.5 pr-4 font-mono font-medium text-text whitespace-nowrap">
                      {cap.id}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-text whitespace-nowrap">
                      {cap.name ?? 'Source needed'}
                    </td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      <StatusWord tone={status.tone}>{status.label}</StatusWord>
                    </td>
                    <td className="py-2.5 text-text-2 leading-relaxed">{cap.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </EditorialExhibit>
    </div>
  );
}

function HudRow({
  label,
  value,
  sub,
  valueClass = 'text-text',
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-2 py-2">
      <dt className="font-mono text-[11px] text-text-2 shrink-0">{label}</dt>
      <dd className="text-right min-w-0">
        <div className={`font-mono text-xs font-medium tabular-nums ${valueClass}`}>{value}</div>
        {sub && <div className="text-[10px] text-text-2 mt-0.5">{sub}</div>}
      </dd>
    </div>
  );
}
