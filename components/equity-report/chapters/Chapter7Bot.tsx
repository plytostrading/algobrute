'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
import { Slider } from '@/components/ui/slider';
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
  EditorialExhibit,
  EditorialHoverTooltip,
  EditorialNote,
  ExhibitNarrativeReading,
  ExhibitNarrativeSetup,
  GlossaryTerm,
  LensLink,
  LiveNum,
  StatusWord,
  ToggleTextButton,
  useChapterNarrative,
  useEquityReportScenario,
  useFloatingTooltip,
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
  computeRollingDriftAndPsi,
  computeSprt,
  computeStationaryBlockBootstrap3Y,
  dailyReturns,
  simulateEdgeDecayBrake,
  type CusumPoint,
  type DatedValue,
  type RegimeId,
  type VarianceCusumPoint,
  type WeatherBar,
} from '@/lib/equityReportAnalytics';
import { fmtPct, fmtUsd, renderChapter7Narrative, V8_RELABELS } from '@/lib/speed1Prose';
import type {
  BrakeCounterfactualLeg,
  BrakeCounterfactualLegLabel,
  EquityReportBundle,
  EquityTradeRecord,
  HoldoutReplayBar,
  ReportViewMode,
} from '@/types/equityReport';

export interface Chapter7BotProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  onFrameChange?: (summary: string) => void;
}

const SPEED_OPTIONS = [5, 20, 60] as const;
type PlaybackSpeed = (typeof SPEED_OPTIONS)[number];
const DECAY_PRESETS = [0, 20, 40, 60] as const;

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

function resolveDailyReturns(bundle: EquityReportBundle): DatedValue[] {
  if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
    return bundle.dailyReturns
      .filter((d) => Number.isFinite(d.daily_return))
      .map((d) => ({ date: d.date, value: d.daily_return }));
  }
  return dailyReturns(bundle.chartData);
}

function normalizeRegimeValue(raw: number | string | null | undefined): RegimeId | null {
  if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  if (typeof raw === 'string') {
    const u = raw.toUpperCase();
    if (u.includes('CALM') || u === '0') return 0;
    if (u.includes('NORMAL') || u === '1') return 1;
    if (u.includes('ELEVATED') || u === '2') return 2;
    if (u.includes('CRISIS') || u === '3') return 3;
  }
  return null;
}

function formatCompactUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(abs >= 10e6 ? 1 : 2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 100e3 ? 0 : 1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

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

function psiTone(status: 'stable' | 'moderate' | 'severe' | 'unavailable'): StatusTone {
  if (status === 'stable') return 'good';
  if (status === 'moderate') return 'warn';
  if (status === 'severe') return 'bad';
  return 'muted';
}

const BRAKE_LEG_META: Record<
  BrakeCounterfactualLegLabel,
  { subtitle: string; color: string; dashed?: boolean }
> = {
  raw_unbraked: {
    subtitle: 'Unbraked baseline',
    color: SERIES_PALETTE.strategy,
  },
  live_braked_latch: {
    subtitle: 'Permanent DD/streak latch',
    color: '#009E73',
  },
  live_braked_cooldown: {
    subtitle: 'Cooldown auto-resume',
    color: '#D55E00',
    dashed: true,
  },
};

function formatBlockReasons(
  counts: Record<string, number>,
  ddHaltPct: number,
  legLabel?: BrakeCounterfactualLeg['label'],
): string {
  if (legLabel === 'raw_unbraked') {
    return 'Halts disabled (unbraked baseline)';
  }
  const entries = Object.entries(counts).filter(([, count]) => count > 0);
  if (entries.length === 0) {
    return `No halt tripped — maximum drawdown stayed below ${(ddHaltPct * 100).toFixed(0)}% threshold`;
  }
  return entries.map(([reason, count]) => `${reason}: ${count}`).join(', ');
}

function BrakeCounterfactualSvg({ legs }: { legs: readonly BrakeCounterfactualLeg[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();

  const validLegs = legs.filter((l) => l.equity_checkpoints.length >= 2);
  if (validLegs.length === 0) return null;

  const w = 960;
  const h = 232;
  const pad = { top: 18, right: 24, bottom: 34, left: 64 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const allVals = validLegs.flatMap((l) => l.equity_checkpoints.map((c) => c.equity));
  allVals.push(1.0);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = rawMax - rawMin > 1e-6 ? rawMax - rawMin : 0.02;
  const yMin = rawMin - span * 0.08;
  const yMax = rawMax + span * 0.08;

  const refCheckpoints = validLegs[0].equity_checkpoints;
  const nPts = refCheckpoints.length;
  const xToSvg = (i: number) =>
    nPts <= 1 ? pad.left + plotW / 2 : pad.left + (i / (nPts - 1)) * plotW;
  const yToSvg = (val: number) => pad.top + ((yMax - val) / (yMax - yMin)) * plotH;

  const yTicks = [yMin, yMin + (yMax - yMin) * 0.5, yMax];
  const xTickIdx = Array.from(
    new Set([0, Math.floor((nPts - 1) * 0.33), Math.floor((nPts - 1) * 0.67), nPts - 1]),
  );

  const allParity = validLegs.every(
    (l) => Object.keys(l.block_reason_counts).length === 0 && l.pct_sessions_halted === 0,
  );

  return (
    <div className="space-y-2" data-testid="ch7-brake-counterfactual-svg">
      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-text-2">
        {validLegs.map((leg) => {
          const meta = BRAKE_LEG_META[leg.label];
          return (
            <span key={leg.label} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3.5 h-0.5"
                style={{
                  backgroundColor: meta.dashed ? 'transparent' : meta.color,
                  borderTop: meta.dashed ? `2px dashed ${meta.color}` : undefined,
                }}
              />
              <span className="text-text">{leg.label}</span>
            </span>
          );
        })}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label="Engine-native paired live-brake counterfactual normalized equity curves"
        onMouseLeave={() => {
          setHoverIdx(null);
          hideTooltip();
        }}
      >
        {yTicks.map((tick, idx) => {
          const py = yToSvg(tick);
          return (
            <g key={idx}>
              <line
                x1={pad.left}
                x2={w - pad.right}
                y1={py}
                y2={py}
                stroke="var(--hairline)"
                strokeDasharray="2 3"
              />
              <text
                x={pad.left - 10}
                y={py + 4}
                textAnchor="end"
                fill="var(--text-3)"
                fontSize="11"
                fontFamily="var(--f-mono)"
              >
                {`${((tick - 1) * 100) >= 0 ? '+' : ''}${((tick - 1) * 100).toFixed(1)}%`}
              </text>
            </g>
          );
        })}

        <line
          x1={pad.left}
          x2={w - pad.right}
          y1={yToSvg(1.0)}
          y2={yToSvg(1.0)}
          stroke="var(--hairline-strong)"
          strokeDasharray="3 3"
        />

        {validLegs.map((leg, legIdx) => {
          const meta = BRAKE_LEG_META[leg.label];
          const pts = leg.equity_checkpoints;
          const d = pts
            .map((pt, i) => {
              const px = xToSvg(
                pts.length === nPts ? i : Math.round((i / Math.max(1, pts.length - 1)) * (nPts - 1)),
              );
              const py = yToSvg(pt.equity);
              return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
            })
            .join(' ');
          return (
            <path
              key={leg.label}
              d={d}
              fill="none"
              stroke={meta.color}
              strokeWidth={legIdx === 0 ? 1.85 : 1.55}
              strokeOpacity={legIdx === 0 ? 0.92 : 0.85}
              strokeDasharray={meta.dashed ? '5 3' : legIdx === 1 ? '8 3' : undefined}
            />
          );
        })}

        {hoverIdx != null && refCheckpoints[hoverIdx] && (
          <g>
            <line
              x1={xToSvg(hoverIdx)}
              x2={xToSvg(hoverIdx)}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="var(--hairline-strong)"
              strokeDasharray="2 2"
            />
            {validLegs.map((leg) => {
              const meta = BRAKE_LEG_META[leg.label];
              const ptIdx =
                leg.equity_checkpoints.length === nPts
                  ? hoverIdx
                  : Math.round((hoverIdx / Math.max(1, nPts - 1)) * (leg.equity_checkpoints.length - 1));
              const pt = leg.equity_checkpoints[ptIdx];
              if (!pt) return null;
              return (
                <circle
                  key={leg.label}
                  cx={xToSvg(hoverIdx)}
                  cy={yToSvg(pt.equity)}
                  r={3.5}
                  fill={meta.color}
                  stroke="var(--surface)"
                  strokeWidth={1.2}
                />
              );
            })}
          </g>
        )}

        <line
          x1={pad.left}
          x2={w - pad.right}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
          stroke="var(--hairline-strong)"
        />
        {xTickIdx.map((idx) => (
          <text
            key={idx}
            x={xToSvg(idx)}
            y={pad.top + plotH + 18}
            textAnchor={idx === 0 ? 'start' : idx === nPts - 1 ? 'end' : 'middle'}
            fill="var(--text-3)"
            fontSize="11"
            fontFamily="var(--f-mono)"
          >
            {refCheckpoints[idx]?.date ?? ''}
          </text>
        ))}

        {/* Transparent hover hit strips */}
        {refCheckpoints.map((cp, idx) => {
          const cx = xToSvg(idx);
          const stripW = nPts > 1 ? plotW / (nPts - 1) : plotW;
          const buildTip = () => ({
            title: cp.date,
            subtitle: 'Paired Rust Kernel-Brake Counterfactual',
            rows: validLegs.map((leg) => {
              const ptIdx =
                leg.equity_checkpoints.length === nPts
                  ? idx
                  : Math.round((idx / Math.max(1, nPts - 1)) * (leg.equity_checkpoints.length - 1));
              const pt = leg.equity_checkpoints[ptIdx];
              const retPct = pt ? (pt.equity - 1) * 100 : 0;
              return {
                label: leg.label,
                value: `${retPct >= 0 ? '+' : ''}${retPct.toFixed(2)}%`,
                tone: retPct >= 0 ? ('good' as const) : ('bad' as const),
              };
            }),
            context: allParity
              ? 'All legs overlap identically in raw_unbraked baseline parity because drawdown stayed below the halt threshold.'
              : 'Divergence between dashed braked legs and solid raw_unbraked shows avoided drawdown versus forgone rebound.',
          });
          return (
            <rect
              key={`${cp.date}-${idx}`}
              x={Math.max(pad.left, cx - stripW / 2)}
              y={pad.top}
              width={stripW}
              height={plotH}
              fill="transparent"
              onMouseEnter={(e) => {
                setHoverIdx(idx);
                showTooltip(e, buildTip());
              }}
              onMouseMove={(e) => moveTooltip(e, buildTip())}
            />
          );
        })}
      </svg>
      <EditorialHoverTooltip tooltip={tooltip} />
    </div>
  );
}

export function Chapter7Bot({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  onFrameChange,
}: Chapter7BotProps) {
  const { scenario, evidenceMode } = useEquityReportScenario();
  const narrative = useChapterNarrative(7, bundle);
  const {
    tooltip: meterTooltip,
    showTooltip: showMeterTooltip,
    moveTooltip: moveMeterTooltip,
    hideTooltip: hideMeterTooltip,
  } = useFloatingTooltip();
  const isEvidence = viewMode === 'evidence' || evidenceMode;
  const p = bundle.passport;

  const hasHoldoutReplay = Boolean(
    bundle.holdoutReplay && bundle.holdoutReplay.bars && bundle.holdoutReplay.bars.length > 0,
  );
  const [replaySource, setReplaySource] = useState<'holdout' | 'discovery'>(
    hasHoldoutReplay ? 'holdout' : 'discovery',
  );

  useEffect(() => {
    setReplaySource(hasHoldoutReplay ? 'holdout' : 'discovery');
  }, [bundle.summary.job_id, hasHoldoutReplay]);

  const usingHoldout = hasHoldoutReplay && replaySource === 'holdout';

  // Discovery bars + optional Quarantined Holdout Replay bars
  const discoveryBars = useMemo(() => buildWeatherSeries(bundle.chartData), [bundle.chartData]);

  const { holdoutBars, holdoutRawBarByDate, holdoutBaseEquity } = useMemo(() => {
    const raw = bundle.holdoutReplay?.bars;
    if (!raw || raw.length === 0) {
      return {
        holdoutBars: [] as WeatherBar[],
        holdoutRawBarByDate: new Map<string, HoldoutReplayBar>(),
        holdoutBaseEquity: 100_000,
      };
    }
    const firstEq = raw[0]?.equity;
    const baseEq = firstEq != null && Number.isFinite(firstEq) && firstEq > 0 ? firstEq : 100_000;
    const rawMap = new Map<string, HoldoutReplayBar>();
    const mapped: WeatherBar[] = raw.map((b, idx) => {
      rawMap.set(b.date, b);
      return {
        idx,
        date: b.date,
        close: b.close != null && Number.isFinite(b.close) ? b.close : null,
        equity: Number.isFinite(b.equity) ? b.equity / baseEq : null,
        regime: normalizeRegimeValue(b.regime),
      };
    });
    return { holdoutBars: mapped, holdoutRawBarByDate: rawMap, holdoutBaseEquity: baseEq };
  }, [bundle.holdoutReplay]);

  const bars = usingHoldout ? holdoutBars : discoveryBars;

  // Strictly isolate Quarantined Holdout Replay trades from Discovery trades
  const activeReplayTrades = useMemo<EquityTradeRecord[]>(() => {
    if (usingHoldout) {
      return Array.isArray(bundle.holdoutReplay?.trades) ? bundle.holdoutReplay.trades : [];
    }
    return bundle.trades;
  }, [usingHoldout, bundle.holdoutReplay?.trades, bundle.trades]);

  const closedReplayTrades = useMemo(
    () => closedTradesByExit(activeReplayTrades),
    [activeReplayTrades],
  );
  const totalClosedTrades = closedReplayTrades.length;

  const tradeById = useMemo(
    () => new Map<string, EquityTradeRecord>(activeReplayTrades.map((t) => [t.trade_id, t])),
    [activeReplayTrades],
  );
  const entryDatesSet = useMemo(
    () => new Set(activeReplayTrades.map((t) => t.entry_date)),
    [activeReplayTrades],
  );
  const entriesByDate = useMemo(() => {
    const m = new Map<string, EquityTradeRecord[]>();
    for (const t of activeReplayTrades) {
      const list = m.get(t.entry_date);
      if (list) list.push(t);
      else m.set(t.entry_date, [t]);
    }
    return m;
  }, [activeReplayTrades]);
  const exitsByDate = useMemo(() => {
    const m = new Map<string, EquityTradeRecord[]>();
    for (const t of closedReplayTrades) {
      if (!t.exit_date) continue;
      const list = m.get(t.exit_date);
      if (list) list.push(t);
      else m.set(t.exit_date, [t]);
    }
    return m;
  }, [closedReplayTrades]);

  const v25SeriesByDate = useMemo(() => {
    const map = new Map<string, { cellKey: string | null; phase: string | null }>();
    for (const pt of bundle.v25Climate?.series ?? []) {
      map.set(pt.date, {
        cellKey: pt.cell_key ?? null,
        phase: pt.transition_phase ?? null,
      });
    }
    return map;
  }, [bundle.v25Climate]);

  const dailyRets = useMemo(() => resolveDailyReturns(bundle), [bundle]);

  const cusum = useMemo(() => {
    if (!p) return [];
    return computeCusum(
      bundle.trades,
      { mean: p.backtest_avg_return, std: p.backtest_return_std },
      0.5,
      5.0,
    );
  }, [bundle.trades, p]);

  const replayCusum = useMemo(() => {
    if (!p) return [];
    if (!usingHoldout) return cusum;
    return computeCusum(
      activeReplayTrades,
      { mean: p.backtest_avg_return, std: p.backtest_return_std },
      0.5,
      5.0,
    );
  }, [p, usingHoldout, cusum, activeReplayTrades]);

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

  const replaySprt = useMemo(() => {
    if (!sprtConfig) return null;
    if (!usingHoldout) return sprt;
    return computeSprt(activeReplayTrades, sprtConfig);
  }, [sprtConfig, usingHoldout, sprt, activeReplayTrades]);

  const frames = useMemo(
    () => buildBotFrames(bars, activeReplayTrades, replayCusum, replaySprt),
    [bars, activeReplayTrades, replayCusum, replaySprt],
  );

  // Rolling drift, Regime PSI, Variance CUSUM, Payoff SPRT, Cost bps
  const climateInput = useMemo(() => {
    const series = bundle.v25Climate?.series;
    if (series && series.length >= 2) {
      return series.map((pt) => ({
        date: pt.date,
        regime: pt.cell_key ?? pt.market_regime ?? pt.stress_level ?? null,
        stress: pt.stress_level ?? null,
      }));
    }
    return discoveryBars;
  }, [bundle.v25Climate, discoveryBars]);

  const driftSuite = useMemo(
    () => computeRollingDriftAndPsi(dailyRets, climateInput, bundle.trades, p),
    [dailyRets, climateInput, bundle.trades, p],
  );

  // 3-Year Stationary Block Bootstrap (756 sessions, 2,000 paths, seed 413) — Client fallback/toggle
  const bootstrap3Y = useMemo(
    () =>
      computeStationaryBlockBootstrap3Y(dailyRets, {
        avgBlock: 15,
        horizon: 756,
        nPaths: 2000,
        seed: 413,
      }),
    [dailyRets],
  );

  // Engine-native Regime-Markov 3Y forward fan toggle (defaults to Engine when present)
  const engineForwardFan = bundle.forwardFan ?? null;
  const hasEngineForwardFan = Boolean(
    engineForwardFan && engineForwardFan.quantiles_by_session.length > 0,
  );
  const [fanMode, setFanMode] = useState<'engine' | 'client'>(
    hasEngineForwardFan ? 'engine' : 'client',
  );
  useEffect(() => {
    setFanMode(hasEngineForwardFan ? 'engine' : 'client');
  }, [bundle.summary.job_id, hasEngineForwardFan]);
  const usingEngineFan = hasEngineForwardFan && fanMode === 'engine';

  // Edge-decay auto-brake simulator state
  const [decayPct, setDecayPct] = useState<number>(30);
  const edgeBrake = useMemo(
    () => simulateEdgeDecayBrake(bundle.trades, p, decayPct),
    [bundle.trades, p, decayPct],
  );

  // Per-frame causal realized P&L + consecutive-loss streak + bookmark indices
  const replayStats = useMemo(() => {
    let worstDdVal = 0;
    let worstDdIdx = 0;
    let firstTradeIdx: number | null = null;
    let peakLossStreak = 0;
    let peakLossStreakIdx: number | null = null;

    // Precompute cumulative realized P&L and running loss streak by closed trade index
    const cumRealizedByCount = new Float64Array(closedReplayTrades.length + 1);
    const lossStreakByCount = new Int32Array(closedReplayTrades.length + 1);
    let streak = 0;
    let maxStreakDate: string | null = null;
    for (let i = 0; i < closedReplayTrades.length; i++) {
      const pnl = closedReplayTrades[i].realized_pnl ?? 0;
      cumRealizedByCount[i + 1] = cumRealizedByCount[i] + pnl;
      if (pnl <= 0) {
        streak += 1;
        if (streak > peakLossStreak) {
          peakLossStreak = streak;
          maxStreakDate = closedReplayTrades[i].exit_date ?? null;
        }
      } else {
        streak = 0;
      }
      lossStreakByCount[i + 1] = streak;
    }

    for (let idx = 0; idx < frames.length; idx++) {
      const f = frames[idx];
      const rawHoldout = usingHoldout ? holdoutRawBarByDate.get(f.bar.date) : undefined;
      const hasPosition =
        Boolean(rawHoldout?.position_open) ||
        rawHoldout?.open_trade_id != null ||
        f.openTradeId != null ||
        f.tradesClosed > 0;
      if (firstTradeIdx === null && hasPosition) {
        firstTradeIdx = idx;
      }
      const ddVal =
        rawHoldout?.drawdown_pct != null && Number.isFinite(rawHoldout.drawdown_pct)
          ? rawHoldout.drawdown_pct
          : f.drawdownPct;
      if (ddVal != null && ddVal < worstDdVal) {
        worstDdVal = ddVal;
        worstDdIdx = idx;
      }
      if (
        rawHoldout?.consecutive_losses != null &&
        Number.isFinite(rawHoldout.consecutive_losses) &&
        rawHoldout.consecutive_losses > peakLossStreak
      ) {
        peakLossStreak = rawHoldout.consecutive_losses;
        peakLossStreakIdx = idx;
      }
      if (maxStreakDate != null && peakLossStreakIdx === null && f.bar.date >= maxStreakDate) {
        peakLossStreakIdx = idx;
      }
    }

    return {
      cumRealizedByCount,
      lossStreakByCount,
      worstDdVal,
      worstDdIdx,
      firstTradeIdx,
      peakLossStreak,
      peakLossStreakIdx,
    };
  }, [frames, closedReplayTrades, usingHoldout, holdoutRawBarByDate]);

  const maxIdx = Math.max(0, frames.length - 1);
  const [frameIdx, setFrameIdx] = useState<number>(maxIdx);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(20);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);

  // Exhibit view toggles
  const [showTimelineTable, setShowTimelineTable] = useState<boolean>(false);
  const [cusumMode, setCusumMode] = useState<'mean' | 'variance' | 'table'>('mean');
  const [sprtMode, setSprtMode] = useState<'winrate' | 'payoff' | 'table'>('winrate');
  const [rollingMode, setRollingMode] = useState<'sharpe' | 'zscore' | 'table'>('sharpe');
  const [psiWindow, setPsiWindow] = useState<'126' | '252' | 'table'>('126');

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

  // Reset frame index cleanly when switching strategy/job or replay source
  useEffect(() => {
    setIsPlaying(false);
    setFrameIdx(Math.max(0, frames.length - 1));
  }, [bundle.summary.job_id, frames.length, replaySource]);

  const safeFrameIdx = Math.min(Math.max(0, frameIdx), maxIdx);
  const currentFrame = frames[safeFrameIdx] ?? null;

  // requestAnimationFrame playback loop
  const speedRef = useRef<PlaybackSpeed>(speed);
  speedRef.current = speed;

  const frameIdxRef = useRef(safeFrameIdx);
  useEffect(() => {
    frameIdxRef.current = safeFrameIdx;
  }, [safeFrameIdx]);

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

  const jumpToFrame = useCallback(
    (idx: number) => {
      setIsPlaying(false);
      setFrameIdx(Math.min(maxIdx, Math.max(0, idx)));
    },
    [maxIdx],
  );

  const legacyNarrative = useMemo(
    () => renderChapter7Narrative(bundle, currentFrame, replaySprt),
    [bundle, currentFrame, replaySprt],
  );

  // Fire optional reactive narration callback on user-driven frame changes
  const lastNotifiedRef = useRef<string>(`${bundle.summary.job_id}|${maxIdx}`);
  useEffect(() => {
    if (isPlaying) return;
    const key = `${bundle.summary.job_id}|${safeFrameIdx}`;
    if (key === lastNotifiedRef.current) return;
    const prevJob = lastNotifiedRef.current.split('|')[0];
    lastNotifiedRef.current = key;
    if (prevJob === bundle.summary.job_id) {
      onFrameChange?.(legacyNarrative);
    }
  }, [bundle.summary.job_id, safeFrameIdx, isPlaying, legacyNarrative, onFrameChange]);

  // Compute live book, Mark-to-Market, OMS action & 5 guardrail meters at safeFrameIdx
  const capitalScale = scenario.capitalUsd / 100_000;
  const holdoutScale = holdoutBaseEquity > 0 ? scenario.capitalUsd / holdoutBaseEquity : capitalScale;
  const liveBook = useMemo(() => {
    if (!currentFrame) {
      return {
        equityUsd: scenario.capitalUsd,
        investedUsd: 0,
        cashUsd: scenario.capitalUsd,
        investedPct: 0,
        realizedUsd: 0,
        unrealizedUsd: 0,
        positionOpen: false,
        openTrade: null as EquityTradeRecord | null,
        openMtmPct: null as number | null,
        lossStreak: 0,
        enteredToday: [] as EquityTradeRecord[],
        exitedToday: [] as EquityTradeRecord[],
        v25Cell: null as string | null,
        v25Phase: null as string | null,
        eventNote: null as string | null,
      };
    }

    const rawHoldout = usingHoldout ? holdoutRawBarByDate.get(currentFrame.bar.date) : undefined;
    const relEq =
      currentFrame.bar.equity != null && Number.isFinite(currentFrame.bar.equity)
        ? currentFrame.bar.equity
        : 1.0;
    const equityUsd =
      rawHoldout != null && Number.isFinite(rawHoldout.equity)
        ? rawHoldout.equity * holdoutScale
        : scenario.capitalUsd * relEq;

    const positionOpen =
      rawHoldout?.position_open != null
        ? Boolean(rawHoldout.position_open)
        : rawHoldout?.open_trade_id != null || currentFrame.openTradeId != null;

    const effectiveOpenTradeId =
      rawHoldout?.open_trade_id ?? (positionOpen ? currentFrame.openTradeId : null);
    const openTrade = effectiveOpenTradeId
      ? (tradeById.get(effectiveOpenTradeId) ?? null)
      : null;

    const openMtmPct =
      rawHoldout?.open_mtm_pct != null && Number.isFinite(rawHoldout.open_mtm_pct)
        ? rawHoldout.open_mtm_pct
        : null;

    let investedUsd = 0;
    let cashUsd = equityUsd;
    let unrealizedUsd = 0;

    if (
      rawHoldout != null &&
      rawHoldout.invested != null &&
      Number.isFinite(rawHoldout.invested) &&
      rawHoldout.cash != null &&
      Number.isFinite(rawHoldout.cash)
    ) {
      investedUsd = Math.max(0, rawHoldout.invested * holdoutScale);
      cashUsd = Math.max(0, rawHoldout.cash * holdoutScale);
      if (positionOpen) {
        if (openMtmPct != null) {
          const denom = 1 + openMtmPct / 100;
          unrealizedUsd = denom > 1e-6 ? investedUsd - investedUsd / denom : 0;
        } else if (openTrade && currentFrame.bar.close != null && Number.isFinite(currentFrame.bar.close)) {
          const direction = openTrade.side?.toLowerCase() === 'short' ? -1 : 1;
          unrealizedUsd =
            direction *
            (currentFrame.bar.close - openTrade.entry_price) *
            Math.abs(openTrade.quantity) *
            holdoutScale;
        }
      }
    } else {
      const holdoutPos = rawHoldout?.position;
      if (openTrade) {
        const baseNotional = Math.abs(openTrade.quantity * openTrade.entry_price);
        const scaledNotional = baseNotional * capitalScale;
        if (currentFrame.bar.close != null && Number.isFinite(currentFrame.bar.close)) {
          const direction = openTrade.side?.toLowerCase() === 'short' ? -1 : 1;
          const mtmRaw =
            direction * (currentFrame.bar.close - openTrade.entry_price) * Math.abs(openTrade.quantity);
          unrealizedUsd = mtmRaw * capitalScale;
          investedUsd = Math.max(0, Math.min(equityUsd, scaledNotional + unrealizedUsd));
        } else {
          investedUsd = Math.max(0, Math.min(equityUsd, scaledNotional));
        }
      } else if (holdoutPos != null && Number.isFinite(holdoutPos) && Math.abs(holdoutPos) > 1e-6) {
        const frac = Math.min(1, Math.abs(holdoutPos));
        investedUsd = equityUsd * (frac <= 1 ? frac : 0.1);
      }
      cashUsd = Math.max(0, equityUsd - investedUsd);
    }

    const investedPct = equityUsd > 0 ? (investedUsd / equityUsd) * 100 : 0;
    const closedIdx = Math.min(currentFrame.tradesClosed, closedReplayTrades.length);
    const realizedUsd =
      (replayStats.cumRealizedByCount[closedIdx] ?? 0) *
      (usingHoldout ? holdoutScale : capitalScale);
    const lossStreak =
      rawHoldout?.consecutive_losses != null && Number.isFinite(rawHoldout.consecutive_losses)
        ? rawHoldout.consecutive_losses
        : (replayStats.lossStreakByCount[closedIdx] ?? 0);

    const v25Meta = v25SeriesByDate.get(currentFrame.bar.date);
    const holdoutCell =
      rawHoldout?.market_regime && rawHoldout?.regime != null
        ? `${rawHoldout.market_regime}.${String(rawHoldout.regime).toLowerCase()}`
        : null;

    return {
      equityUsd,
      investedUsd,
      cashUsd,
      investedPct,
      realizedUsd,
      unrealizedUsd,
      positionOpen,
      openTrade,
      openMtmPct,
      lossStreak,
      enteredToday: entriesByDate.get(currentFrame.bar.date) ?? [],
      exitedToday: exitsByDate.get(currentFrame.bar.date) ?? [],
      v25Cell: holdoutCell ?? v25Meta?.cellKey ?? null,
      v25Phase: rawHoldout?.transition_phase ?? v25Meta?.phase ?? null,
      eventNote: rawHoldout?.event_note ?? null,
    };
  }, [
    currentFrame,
    scenario.capitalUsd,
    tradeById,
    usingHoldout,
    holdoutRawBarByDate,
    holdoutScale,
    capitalScale,
    closedReplayTrades.length,
    replayStats.cumRealizedByCount,
    replayStats.lossStreakByCount,
    v25SeriesByDate,
    entriesByDate,
    exitsByDate,
  ]);

  // 5 visual running guardrail meters
  const guardrailMeters = useMemo(() => {
    const ddAbs = Math.abs(currentFrame?.drawdownPct ?? 0);
    const cusumNeg = currentFrame?.cusum?.sNeg ?? 0;
    const latestCostBps =
      driftSuite.costBpsSeries.length > 0
        ? driftSuite.costBpsSeries[driftSuite.costBpsSeries.length - 1].rolling10Bps
        : driftSuite.meanCostBps;
    const beBps = p?.breakeven_slippage_bps ?? 0;
    const beValid = Number.isFinite(beBps) && beBps > 0 && p?.slippage_sensitivity_ran;

    return [
      {
        id: 'dd',
        label: 'Drawdown vs. 10% halt',
        currentText: `−${ddAbs.toFixed(2)}% / −10.0%`,
        ratio: Math.min(1, ddAbs / 10),
        tone: (ddAbs >= 8 ? 'bad' : ddAbs >= 4 ? 'warn' : 'good') as StatusTone,
        context:
          'Permanent drawdown latch trips at −10.0% peak-to-trough equity; requires explicit operator reset before resuming entries.',
      },
      {
        id: 'streak',
        label: 'Cold streak vs. 5 losses',
        currentText: `${liveBook.lossStreak} / 5 (peak ${replayStats.peakLossStreak})`,
        ratio: Math.min(1, liveBook.lossStreak / 5),
        tone: (liveBook.lossStreak >= 4 ? 'bad' : liveBook.lossStreak >= 2 ? 'warn' : 'good') as StatusTone,
        context:
          'Tracks consecutive closed losing fills; reaching 5 straight losses triggers a live circuit-breaker review.',
      },
      {
        id: 'cusum',
        label: 'Drift CUSUM S⁻ vs. h = 4.5',
        currentText: `${cusumNeg.toFixed(2)} / 4.50`,
        ratio: Math.min(1, cusumNeg / 4.5),
        tone: (cusumNeg >= 4.0 ? 'bad' : cusumNeg >= 2.5 ? 'warn' : 'good') as StatusTone,
        context:
          'Accumulates persistent downside return surprises against backtest mean; crossing h = 4.5 flags structural edge erosion.',
      },
      {
        id: 'weight',
        label: 'Position weight vs. 100% (1× cap)',
        currentText: `${liveBook.investedPct.toFixed(1)}% / 100%`,
        ratio: Math.min(1, liveBook.investedPct / 100),
        tone: (liveBook.investedPct >= 95 ? 'warn' : 'good') as StatusTone,
        context:
          'Share of portfolio capital currently deployed in open equity exposure versus idle cash shield (capped at 1× unlevered).',
      },
      {
        id: 'slippage',
        label: 'Modeled slippage vs. break-even bps',
        currentText:
          latestCostBps != null
            ? beValid
              ? `${latestCostBps.toFixed(1)} / ${beBps.toFixed(1)} bps`
              : `${latestCostBps.toFixed(1)} bps (break-even not run)`
            : 'Cost bps unavailable',
        ratio:
          latestCostBps != null && beValid ? Math.min(1, latestCostBps / beBps) : 0,
        tone: (
          latestCostBps != null && beValid
            ? latestCostBps / beBps >= 0.8
              ? 'bad'
              : latestCostBps / beBps >= 0.5
                ? 'warn'
                : 'good'
            : 'muted'
        ) as StatusTone,
        context:
          'Compares realized rolling execution friction against the break-even slippage budget that zeroes out strategy expectancy.',
      },
    ];
  }, [
    currentFrame,
    driftSuite.costBpsSeries,
    driftSuite.meanCostBps,
    p,
    liveBook.lossStreak,
    liveBook.investedPct,
    replayStats.peakLossStreak,
  ]);

  // 4-Stage Decision Pipeline snapshot at current bar
  const decisionPipeline = useMemo(() => {
    const reg = currentFrame?.bar.regime ?? null;
    const regName = reg != null ? REGIME_PALETTE[reg].name : 'UNKNOWN';
    const regCaution = reg === 2 || reg === 3;

    const entryAction =
      liveBook.enteredToday.length > 0
        ? `Entry filled (${liveBook.enteredToday.length})`
        : liveBook.exitedToday.length > 0
          ? `Exit (${liveBook.exitedToday[0].exit_reason ?? 'Closed'})`
          : liveBook.positionOpen || liveBook.openTrade
            ? 'Holding open'
            : 'Flat · Monitoring';

    const closeSuffix =
      currentFrame?.bar.close != null && Number.isFinite(currentFrame.bar.close)
        ? ` · Close ${fmtUsd(currentFrame.bar.close)} (split-adjusted)`
        : '';

    const anyBad =
      guardrailMeters.some((m) => m.tone === 'bad') ||
      currentFrame?.sprtState === 'degraded' ||
      currentFrame?.cusum?.alarm === 'down';
    const anyWarn = guardrailMeters.some((m) => m.tone === 'warn');

    return [
      {
        stage: '1 · Regime Gate',
        status: liveBook.v25Cell ?? regName,
        tone: (regCaution ? 'warn' : 'good') as StatusTone,
        detail: liveBook.v25Phase
          ? `Phase: ${liveBook.v25Phase} (shadow)`
          : regCaution
            ? 'Elevated/Crisis haircut window'
            : 'Calm/Normal liquidity window',
      },
      {
        stage: '2 · Entry Signal',
        status: entryAction,
        tone: (
          liveBook.enteredToday.length > 0 || liveBook.positionOpen || liveBook.openTrade
            ? 'good'
            : 'muted'
        ) as StatusTone,
        detail:
          liveBook.openTrade != null
            ? `Open since ${liveBook.openTrade.entry_date}${
                liveBook.openMtmPct != null
                  ? ` (${liveBook.openMtmPct >= 0 ? '+' : ''}${liveBook.openMtmPct.toFixed(2)}%)`
                  : ''
              }${closeSuffix}`
            : `${currentFrame?.tradesClosed ?? 0} fills closed to date${closeSuffix}`,
      },
      {
        stage: '3 · Position Size',
        status: liveBook.investedPct > 0.1 ? `${liveBook.investedPct.toFixed(1)}% Invested` : '0% (Cash)',
        tone: (liveBook.investedPct > 0.1 ? 'good' : 'muted') as StatusTone,
        detail: `${formatCompactUsd(liveBook.investedUsd)} deployed · 1× unlevered cap`,
      },
      {
        stage: '4 · Safety Guards',
        status: anyBad ? 'Guard Alarm' : anyWarn ? 'Watch' : 'All Clear',
        tone: (anyBad ? 'bad' : anyWarn ? 'warn' : 'good') as StatusTone,
        detail: `DD −${Math.abs(currentFrame?.drawdownPct ?? 0).toFixed(2)}% · SPRT ${currentFrame?.sprtState ?? '—'}`,
      },
    ];
  }, [currentFrame, liveBook, guardrailMeters]);

  // Precompute base sampled indices once per strategy
  const baseSampledIndices = useMemo(() => {
    if (frames.length === 0) return [] as number[];
    const stride = frames.length > 420 ? Math.ceil(frames.length / 400) : 1;
    const set = new Set<number>();
    for (let i = 0; i < frames.length; i += stride) set.add(i);
    // Include trade entry dates so entry marker dots always show cleanly
    for (let i = 0; i < frames.length; i++) {
      if (entryDatesSet.has(frames[i].bar.date)) set.add(i);
    }
    set.add(0);
    set.add(frames.length - 1);
    return Array.from(set).sort((a, b) => a - b);
  }, [frames, entryDatesSet]);

  // Merge adjacent equal-regime bands
  const timelineRegimeBands = useMemo(() => {
    const rawBands = !usingHoldout ? bundle.chartData?.regime_bands : undefined;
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
  }, [usingHoldout, bundle.chartData?.regime_bands, baseSampledIndices, frames]);

  // Capital & Cash Shield + Underwater Drawdown timeline series
  const timelineChartData = useMemo(() => {
    if (frames.length === 0) return [];
    const picked = new Set<number>(baseSampledIndices);
    picked.add(safeFrameIdx);

    return Array.from(picked)
      .sort((a, b) => a - b)
      .map((idx) => {
        const f = frames[idx];
        const elapsed = idx <= safeFrameIdx;
        const rawHoldout = usingHoldout ? holdoutRawBarByDate.get(f.bar.date) : undefined;
        const eqUsd =
          rawHoldout != null && Number.isFinite(rawHoldout.equity)
            ? rawHoldout.equity * holdoutScale
            : f.bar.equity != null && Number.isFinite(f.bar.equity)
              ? f.bar.equity * scenario.capitalUsd
              : null;
        let invUsd = 0;
        let cashUsd: number | null = eqUsd;
        if (
          rawHoldout != null &&
          rawHoldout.invested != null &&
          Number.isFinite(rawHoldout.invested) &&
          rawHoldout.cash != null &&
          Number.isFinite(rawHoldout.cash)
        ) {
          invUsd = Math.max(0, rawHoldout.invested * holdoutScale);
          cashUsd = Math.max(0, rawHoldout.cash * holdoutScale);
        } else if (eqUsd != null) {
          if (f.openTradeId) {
            const tr = tradeById.get(f.openTradeId);
            const rawNotional = tr ? Math.abs(tr.quantity * tr.entry_price) * capitalScale : eqUsd * 0.1;
            invUsd = Math.max(0, Math.min(eqUsd, rawNotional));
          } else if (rawHoldout?.position != null && Number.isFinite(rawHoldout.position)) {
            if (Math.abs(rawHoldout.position) > 1e-6) {
              invUsd = eqUsd * Math.min(1, Math.abs(rawHoldout.position));
            }
          }
          cashUsd = Math.max(0, eqUsd - invUsd);
        }
        const hasEntry = entryDatesSet.has(f.bar.date);

        return {
          idx,
          date: f.bar.date,
          equityElapsed: elapsed ? eqUsd : null,
          equityPending: idx >= safeFrameIdx ? eqUsd : null,
          investedElapsed: elapsed ? invUsd : null,
          cashElapsed: elapsed ? cashUsd : null,
          entryDot: elapsed && hasEntry ? eqUsd : null,
          drawdownElapsed: elapsed ? f.drawdownPct : null,
          regime: f.bar.regime,
        };
      });
  }, [
    frames,
    baseSampledIndices,
    safeFrameIdx,
    scenario.capitalUsd,
    tradeById,
    capitalScale,
    holdoutScale,
    usingHoldout,
    holdoutRawBarByDate,
    entryDatesSet,
  ]);

  const cusumAlarms = useMemo(
    () => replayCusum.filter((pt) => pt.alarm != null).length,
    [replayCusum],
  );
  const activeCusumTradeIdx = usingHoldout ? 0 : (currentFrame?.cusum?.i ?? 0);
  const activeSprtTradeIdx = usingHoldout ? 0 : (currentFrame?.tradesClosed ?? 0);

  const sprtDomain: [number, number] = useMemo(() => {
    const activePts =
      sprtMode === 'payoff' ? (driftSuite.payoffSprt?.points ?? []) : (sprt?.points ?? []);
    const upper =
      sprtMode === 'payoff' ? (driftSuite.payoffSprt?.upperA ?? 2.89) : (sprt?.upperA ?? 2.89);
    const lower =
      sprtMode === 'payoff' ? (driftSuite.payoffSprt?.lowerB ?? -2.25) : (sprt?.lowerB ?? -2.25);
    let minV = lower - 0.5;
    let maxV = upper + 0.5;
    for (const pt of activePts) {
      if (pt.llr < minV) minV = pt.llr - 0.3;
      if (pt.llr > maxV) maxV = pt.llr + 0.3;
    }
    return [Number(minV.toFixed(2)), Number(maxV.toFixed(2))];
  }, [sprt, driftSuite.payoffSprt, sprtMode]);

  // Downsampled rolling drift series for crisp plotting
  const rollingChartData = useMemo(() => {
    const src = driftSuite.rollingSeries.filter(
      (pt) => pt.sharpe63 != null || pt.sharpe126 != null,
    );
    if (src.length <= 260) return src;
    const stride = Math.ceil(src.length / 240);
    return src.filter((_, i) => i % stride === 0 || i === src.length - 1);
  }, [driftSuite.rollingSeries]);

  const activePsi = psiWindow === '252' ? driftSuite.psi252 : driftSuite.psi126;
  const psiChartData = useMemo(
    () =>
      activePsi.breakdown.map((b) => ({
        key: b.key,
        basePct: Number((b.baseShare * 100).toFixed(1)),
        recentPct: Number((b.windowShare * 100).toFixed(1)),
        contribution: b.contribution,
      })),
    [activePsi.breakdown],
  );

  // 3-Year Forward Fan chart data scaled to scenario.capitalUsd (Engine Markov default vs. Client Bootstrap)
  const fan3YData = useMemo(() => {
    if (usingEngineFan && engineForwardFan) {
      return engineForwardFan.quantiles_by_session.map((cp) => ({
        yearLabel: `${(cp.day / 252).toFixed(1)}y`,
        yearFrac: cp.day / 252,
        band90: [
          cp.p5 * scenario.capitalUsd,
          cp.p95 * scenario.capitalUsd,
        ] as [number, number],
        band50: [
          cp.p25 * scenario.capitalUsd,
          cp.p75 * scenario.capitalUsd,
        ] as [number, number],
        p5Usd: cp.p5 * scenario.capitalUsd,
        p25Usd: cp.p25 * scenario.capitalUsd,
        p50Usd: cp.p50 * scenario.capitalUsd,
        p75Usd: cp.p75 * scenario.capitalUsd,
        p95Usd: cp.p95 * scenario.capitalUsd,
      }));
    }
    return bootstrap3Y.checkpoints.map((cp) => ({
      yearLabel: `${cp.yearFrac.toFixed(1)}y`,
      yearFrac: cp.yearFrac,
      band90: [
        cp.p5 * scenario.capitalUsd,
        cp.p95 * scenario.capitalUsd,
      ] as [number, number],
      band50: [
        cp.p25 * scenario.capitalUsd,
        cp.p75 * scenario.capitalUsd,
      ] as [number, number],
      p5Usd: cp.p5 * scenario.capitalUsd,
      p25Usd: cp.p25 * scenario.capitalUsd,
      p50Usd: cp.p50 * scenario.capitalUsd,
      p75Usd: cp.p75 * scenario.capitalUsd,
      p95Usd: cp.p95 * scenario.capitalUsd,
    }));
  }, [usingEngineFan, engineForwardFan, bootstrap3Y.checkpoints, scenario.capitalUsd]);

  const hist3YData = useMemo(() => {
    if (usingEngineFan && engineForwardFan) {
      return engineForwardFan.terminal_histogram.map((b) => {
        const x0 = b.bin_start * 100;
        const x1 = b.bin_end * 100;
        const mid = (x0 + x1) / 2;
        return {
          x0,
          x1,
          mid,
          count: b.count,
          label: `${mid >= 0 ? '+' : ''}${mid.toFixed(0)}%`,
          positive: mid >= 0,
        };
      });
    }
    return bootstrap3Y.terminalHistogram.map((b) => ({
      ...b,
      label: `${b.mid >= 0 ? '+' : ''}${b.mid.toFixed(0)}%`,
      positive: b.mid >= 0,
    }));
  }, [usingEngineFan, engineForwardFan, bootstrap3Y.terminalHistogram]);

  const activeFanSummary = useMemo(() => {
    if (usingEngineFan && engineForwardFan) {
      const trq = engineForwardFan.terminal_return_quantiles;
      const mdd = engineForwardFan.max_dd_quantiles;
      return {
        nPaths: engineForwardFan.n_paths,
        pPositive3Y: engineForwardFan.prob_positive_3y ?? null,
        pPositive1Y: engineForwardFan.prob_positive_1y ?? null,
        pPositive2Y: engineForwardFan.prob_positive_2y ?? null,
        terminalPct: {
          p5: (trq.p5 ?? 0) * 100,
          p25: (trq.p25 ?? 0) * 100,
          p50: (trq.p50 ?? 0) * 100,
          p75: (trq.p75 ?? 0) * 100,
          p95: (trq.p95 ?? 0) * 100,
        },
        maxDdPct: {
          p50: (mdd.p50 ?? 0) * 100,
          p95: (mdd.p95 ?? 0) * 100,
        },
      };
    }
    return {
      nPaths: bootstrap3Y.nPaths,
      pPositive3Y: bootstrap3Y.pPositive,
      pPositive1Y: null as number | null,
      pPositive2Y: null as number | null,
      terminalPct: bootstrap3Y.terminalQuantilesPct,
      maxDdPct: bootstrap3Y.maxDdQuantilesPct
        ? {
            p50: bootstrap3Y.maxDdQuantilesPct.p50,
            p95: bootstrap3Y.maxDdQuantilesPct.p95,
          }
        : null,
    };
  }, [usingEngineFan, engineForwardFan, bootstrap3Y]);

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
    replaySprt && replaySprt.points.length > 0
      ? replaySprt.points[replaySprt.points.length - 1].state
      : replaySprt
        ? 'continue'
        : 'unavailable';

  const transportBtnClass =
    'inline-flex items-center gap-1 border border-hairline-strong bg-surface px-2.5 py-1 font-mono text-[11px] text-text transition-colors hover:border-text disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer';

  const qTerm = activeFanSummary.terminalPct;
  const brakeCf = bundle.brakeCounterfactual ?? null;

  return (
    <div className="space-y-10" data-testid="chapter-7-bot">
      {/* Chapter Masthead with Watercolor Avatar & Multi-Paragraph Operational Narrative */}
      <ChapterMasthead
        chapterId={7}
        eyebrow="Chapter 07 · The Bot — What would the live bot actually do, day by day — and when should it brake?"
        headline={`Causal replay spans ${frames.length.toLocaleString()} sessions with ${cusumAlarms} CUSUM alarm${cusumAlarms === 1 ? '' : 's'} and SPRT state “${finalSprtState}”.`}
        meta={
          <StatusWord tone={usingHoldout ? 'good' : 'warn'}>
            {usingHoldout
              ? 'Quarantined Holdout Replay'
              : 'In-sample replay — NOT live broker fills'}
          </StatusWord>
        }
        lens={{
          id: 'ch7.monitors',
          label: 'YELLOW · T1',
          lensOn,
          onInspect: onInspectLens,
        }}
        evidenceMode={isEvidence}
        evidenceStrip={
          <>
            <span>source={usingHoldout ? 'holdout_replay' : 'discovery_path0'}</span>
            <span>sessions={frames.length}</span>
            <span>trades={totalClosedTrades}</span>
            <span>mean_cusum_alarms={cusumAlarms}</span>
            <span>var_cusum_alarms={driftSuite.varianceAlarmCount}</span>
            <span>
              psi126={driftSuite.psi126.value != null ? driftSuite.psi126.value.toFixed(3) : '—'}
            </span>
          </>
        }
      >
        <p>
          A backtest is a movie watched from the end; live trading is lived one market close at a
          time. Across <LiveNum>{frames.length.toLocaleString()}</LiveNum>{' '}
          {usingHoldout ? 'quarantined holdout' : 'in-sample discovery'} sessions and{' '}
          <LiveNum>{totalClosedTrades}</LiveNum> closed trades, the replay hits a worst
          peak-to-trough drawdown of{' '}
          <LiveNum tone="warn">
            {`−${Math.abs(replayStats.worstDdVal).toFixed(2)}%`}
          </LiveNum>{' '}
          and a peak cold streak of{' '}
          <LiveNum>{replayStats.peakLossStreak}</LiveNum> consecutive losing fills.{' '}
          {usingHoldout
            ? 'These bars come from the quarantined out-of-sample holdout slice.'
            : 'No separate holdout replay bars are attached to this fixture, so the cockpit replays the discovery sample causally (not live broker fills).'}
        </p>
        <p>
          Continuous drift monitoring pairs mean &amp; variance{' '}
          <GlossaryTerm
            termKey="cusum"
            liveValue={`${cusumAlarms} mean / ${driftSuite.varianceAlarmCount} var alarms`}
          />{' '}
          with win-rate &amp; payoff{' '}
          <GlossaryTerm termKey="sprt" liveValue={finalSprtState} /> and regime-occupancy{' '}
          <GlossaryTerm
            termKey="psi"
            liveValue={
              driftSuite.psi126.value != null
                ? `${driftSuite.psi126.value.toFixed(3)} (${driftSuite.psi126.status})`
                : '—'
            }
          />
          . Looking ahead three years via {activeFanSummary.nPaths.toLocaleString()}{' '}
          <GlossaryTerm
            termKey="stationary_block_bootstrap"
            label={usingEngineFan ? 'regime-Markov' : 'stationary block bootstrap'}
            liveValue={
              qTerm ? `P50 ${fmtPct(qTerm.p50, 2)}` : '—'
            }
          />{' '}
          paths gives a median 3-year return of{' '}
          <LiveNum tone={(qTerm?.p50 ?? 0) >= 0 ? 'good' : 'bad'}>
            {qTerm ? fmtPct(qTerm.p50, 2) : '—'}
          </LiveNum>{' '}
          with a{' '}
          <LiveNum>
            {activeFanSummary.pPositive3Y != null
              ? `${(activeFanSummary.pPositive3Y * 100).toFixed(1)}%`
              : '—'}
          </LiveNum>{' '}
          probability of finishing ahead of{' '}
          <LiveNum>{formatCompactUsd(scenario.capitalUsd)}</LiveNum>.
        </p>
      </ChapterMasthead>

      {/* Bridging Setup → Operational Replay Cockpit (Zero-Jitter Ordered Layout) */}
      <ExhibitNarrativeSetup text={narrative.exhibits.ch7_replay_cockpit?.setup} />

      {/* Exhibit 1: Zero-Jitter Replay Cockpit — Transport -> Fixed-Height Charts -> Locked Pipeline/Strip/Meters/Journal */}
      <section className="space-y-4 scroll-mt-20" id="er-exhibit-ch7_replay_cockpit">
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
                onClick={() => jumpToFrame(0)}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Jump to first bar"
              >
                Start
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => handleStep(-1)}
                disabled={safeFrameIdx === 0 || frames.length === 0}
                aria-label="Step back 1 bar"
              >
                −1
              </button>
              <button
                type="button"
                className={`inline-flex items-center gap-1 border px-3 py-1 font-mono text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer ${
                  isPlaying
                    ? 'border-hairline-strong bg-surface text-text hover:border-text'
                    : 'border-text bg-text text-bg hover:opacity-90'
                }`}
                onClick={handleTogglePlay}
                disabled={prefersReducedMotion || frames.length <= 1}
                aria-pressed={isPlaying}
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              >
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => handleStep(1)}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Step forward 1 bar"
              >
                +1
              </button>
              <button
                type="button"
                className={transportBtnClass}
                onClick={() => jumpToFrame(maxIdx)}
                disabled={safeFrameIdx >= maxIdx || frames.length === 0}
                aria-label="Jump to last bar"
              >
                End
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {hasHoldoutReplay && discoveryBars.length > 0 && (
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <ToggleTextButton
                    active={replaySource === 'holdout'}
                    onClick={() => setReplaySource('holdout')}
                  >
                    Holdout Replay
                  </ToggleTextButton>
                  <span className="text-hairline-strong">/</span>
                  <ToggleTextButton
                    active={replaySource === 'discovery'}
                    onClick={() => setReplaySource('discovery')}
                  >
                    Discovery Replay
                  </ToggleTextButton>
                </div>
              )}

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
                    className={`border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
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
                {currentFrame?.bar.close != null && Number.isFinite(currentFrame.bar.close) && (
                  <>
                    {' '}
                    · Close {fmtUsd(currentFrame.bar.close)}{' '}
                    <span
                      className="text-[10px] text-text-3"
                      title="Forward split-adjusted historical close price"
                    >
                      (split-adjusted)
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Scrubber */}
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
                  jumpToFrame(next);
                }
              }}
              disabled={frames.length <= 1}
            />
            <span className="font-mono text-[10px] tabular-nums text-text-2 shrink-0">
              {frames[maxIdx]?.bar.date ?? '—'}
            </span>
          </div>

          {/* Event Jump Bookmarks */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-hairline">
            <div
              className="flex flex-wrap items-center gap-2 font-mono text-[11px]"
              role="group"
              aria-label="Event jump bookmarks"
            >
              <span className="text-[10px] uppercase tracking-[0.06em] text-text-3 mr-1">
                Jump to
              </span>
              <button
                type="button"
                disabled={replayStats.firstTradeIdx == null}
                onClick={() => {
                  if (replayStats.firstTradeIdx != null) jumpToFrame(replayStats.firstTradeIdx);
                }}
                className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4 disabled:opacity-40 disabled:no-underline cursor-pointer"
              >
                First trade
              </button>
              <span className="text-hairline-strong">·</span>
              <button
                type="button"
                disabled={frames.length === 0}
                onClick={() => jumpToFrame(replayStats.worstDdIdx)}
                className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4 disabled:opacity-40 cursor-pointer"
              >
                Worst drawdown ({`−${Math.abs(replayStats.worstDdVal).toFixed(2)}%`})
              </button>
              <span className="text-hairline-strong">·</span>
              <button
                type="button"
                disabled={replayStats.peakLossStreakIdx == null}
                onClick={() => {
                  if (replayStats.peakLossStreakIdx != null) {
                    jumpToFrame(replayStats.peakLossStreakIdx);
                  }
                }}
                className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4 disabled:opacity-40 disabled:no-underline cursor-pointer"
              >
                Longest streak ({replayStats.peakLossStreak}L)
              </button>
              <span className="text-hairline-strong">·</span>
              <button
                type="button"
                disabled={frames.length === 0}
                onClick={() => jumpToFrame(maxIdx)}
                className="text-text-2 hover:text-text underline decoration-dotted underline-offset-4 disabled:opacity-40 cursor-pointer"
              >
                Last bar
              </button>
            </div>
            {prefersReducedMotion && (
              <span className="font-mono text-[10.5px] text-text-2">
                Reduced-motion active: use Step −1 / +1 or bookmarks.
              </span>
            )}
          </div>
        </div>

        {/* Fixed-Height Animated Replay Charts immediately beneath Transport Bar (Zero-Jitter Lock) */}
        <EditorialExhibit
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Capital &amp; Cash Shield Replay with Underwater Drawdown</span>
              <GlossaryTerm termKey="mark_to_market" iconOnly />
              <GlossaryTerm termKey="time_in_market" iconOnly />
            </span>
          }
          subtitle={`Stacked invested capital vs. idle cash shield scaled to ${formatCompactUsd(scenario.capitalUsd)} through ${currentFrame?.bar.date ?? '—'}; entry fills marked on curve.`}
          actions={
            <ToggleTextButton
              active={showTimelineTable}
              onClick={() => setShowTimelineTable((prev) => !prev)}
            >
              {showTimelineTable ? 'View as chart' : 'View as table'}
            </ToggleTextButton>
          }
        >
          <div className="space-y-3 er-cockpit-chart-lock">
            {frames.length === 0 ? (
              <p className="py-12 text-center text-xs text-text-2">
                No time-series bars available for playback.
              </p>
            ) : showTimelineTable ? (
              <div className="overflow-x-auto h-[363px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 font-normal">Bar</th>
                      <th className="py-2 pr-3 font-normal">Date</th>
                      <th className="py-2 pr-3 font-normal">Regime</th>
                      <th className="py-2 pr-3 font-normal">Close (split-adjusted)</th>
                      <th className="py-2 pr-3 font-normal">Equity ($)</th>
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
                              ? fmtUsd(f.bar.equity * scenario.capitalUsd)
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
                {/* Top: Capital & Cash Shield Stacked Area + Entry Dots */}
                <div className="h-[230px] w-full">
                  <ResponsiveContainer width="100%" height={230}>
                    <ComposedChart
                      data={timelineChartData}
                      syncId="ch7-cockpit"
                      margin={{ top: 10, right: 16, left: 22, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      {timelineRegimeBands.map((b) => (
                        <ReferenceArea
                          key={b.key}
                          x1={b.x1}
                          x2={b.x2}
                          fill={REGIME_PALETTE[b.regime].color}
                          fillOpacity={0.12}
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
                        tickFormatter={(v: number) => formatCompactUsd(v)}
                        label={{
                          value: 'Portfolio Capital ($)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -6,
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
                        formatter={(val: number, name: string) => {
                          if (!Number.isFinite(val)) return ['—', name];
                          if (name === 'cashElapsed') return [fmtUsd(val), 'Cash Shield'];
                          if (name === 'investedElapsed') return [fmtUsd(val), 'Invested Capital'];
                          if (name === 'equityElapsed') return [fmtUsd(val), 'Total Equity'];
                          if (name === 'entryDot') return [fmtUsd(val), 'Trade Entry'];
                          return [fmtUsd(val), 'Unreplayed Equity'];
                        }}
                      />
                      {currentFrame && (
                        <ReferenceLine
                          x={currentFrame.bar.date}
                          stroke="var(--text)"
                          strokeWidth={1.5}
                        />
                      )}
                      <Area
                        type="monotone"
                        dataKey="investedElapsed"
                        name="investedElapsed"
                        stackId="book"
                        stroke="#0072B2"
                        fill="#0072B2"
                        fillOpacity={0.35}
                        strokeWidth={0}
                        isAnimationActive={false}
                        connectNulls={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="cashElapsed"
                        name="cashElapsed"
                        stackId="book"
                        stroke="transparent"
                        fill="#56B4E9"
                        fillOpacity={0.14}
                        strokeWidth={0}
                        isAnimationActive={false}
                        connectNulls={false}
                      />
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
                      <Line
                        type="monotone"
                        dataKey="entryDot"
                        name="entryDot"
                        stroke="none"
                        isAnimationActive={false}
                        connectNulls={false}
                        dot={{ r: 3, fill: '#1e7e4f', stroke: 'var(--surface)', strokeWidth: 1 }}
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
                      margin={{ top: 6, right: 16, left: 22, bottom: 24 }}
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
                          offset: -6,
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
                n = {frames.length.toLocaleString()} sessions ·{' '}
                {usingHoldout ? 'Quarantined Holdout Replay' : 'Single path_id=0 in-sample replay'}
              </span>
            </div>
          </div>
        </EditorialExhibit>

        {/* Locked-Height Telemetry Bands Below Replay Charts (Zero Vertical Layout Shift) */}
        <div className="space-y-4">
          {/* 4-Stage Decision Pipeline (locked 82px height) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-hairline border-y border-hairline">
            {decisionPipeline.map((item) => (
              <div
                key={item.stage}
                className="bg-surface px-3.5 py-2.5 er-bot-pipeline-locked flex flex-col justify-between"
              >
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3 truncate">
                  {item.stage}
                </div>
                <div>
                  <StatusWord tone={item.tone} className="text-xs">
                    {item.status}
                  </StatusWord>
                </div>
                <p className="text-[11px] text-text-2 leading-tight line-clamp-2">{item.detail}</p>
              </div>
            ))}
          </div>

          {/* 6-Metric Live Book Strip (locked 78px height) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Equity</div>
              <div className="mt-1 text-sm font-medium text-text truncate">
                {formatCompactUsd(liveBook.equityUsd)}
              </div>
            </div>
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Cash Shield</div>
              <div className="mt-1 text-sm font-medium text-text truncate">
                {formatCompactUsd(liveBook.cashUsd)}
              </div>
            </div>
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Invested</div>
              <div className="mt-1 text-sm font-medium text-text truncate">
                {formatCompactUsd(liveBook.investedUsd)}{' '}
                <span className="text-[10.5px] text-text-2">
                  ({liveBook.investedPct.toFixed(0)}%)
                </span>
              </div>
            </div>
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Realized $</div>
              <div
                className={`mt-1 text-sm font-medium truncate ${
                  liveBook.realizedUsd >= 0 ? 'text-mint' : 'text-alert'
                }`}
              >
                {fmtUsd(liveBook.realizedUsd, true)}
              </div>
            </div>
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Unrealized $</div>
              <div
                className={`mt-1 text-sm font-medium truncate ${
                  liveBook.unrealizedUsd > 0
                    ? 'text-mint'
                    : liveBook.unrealizedUsd < 0
                      ? 'text-alert'
                      : 'text-text-2'
                }`}
              >
                {fmtUsd(liveBook.unrealizedUsd, true)}
              </div>
            </div>
            <div className="bg-surface px-3 py-2.5 er-bot-strip-locked flex flex-col justify-center">
              <div className="text-[10px] uppercase text-text-2">Position</div>
              <div
                className={`mt-1 text-sm font-medium truncate ${
                  liveBook.positionOpen || liveBook.openTrade ? 'text-mint' : 'text-text-2'
                }`}
              >
                {liveBook.openTrade
                  ? `Long · ${liveBook.openTrade.ticker}`
                  : liveBook.positionOpen
                    ? `Long · ${bundle.summary.ticker}`
                    : 'Flat'}
                {liveBook.openMtmPct != null && (liveBook.positionOpen || liveBook.openTrade) ? (
                  <>
                    {' '}
                    <span className="text-[10.5px] text-text-2">
                      ({liveBook.openMtmPct >= 0 ? '+' : ''}
                      {liveBook.openMtmPct.toFixed(2)}%)
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          {/* 5 Visual Running Guardrail Meters (locked 62px height + hover tooltips) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 border-b border-hairline pb-3">
            {guardrailMeters.map((m) => {
              const barColor =
                m.tone === 'bad'
                  ? 'bg-alert'
                  : m.tone === 'warn'
                    ? 'bg-warn'
                    : m.tone === 'good'
                      ? 'bg-mint'
                      : 'bg-text-3';
              const meterTip = {
                title: m.label,
                subtitle: `Playhead ${currentFrame?.bar.date ?? '—'}`,
                rows: [
                  {
                    label: 'Current / Limit',
                    value: m.currentText,
                    tone: m.tone === 'muted' ? ('neutral' as const) : m.tone,
                  },
                  {
                    label: 'Utilization',
                    value: `${Math.round(m.ratio * 100)}%`,
                  },
                ],
                context: m.context,
              };
              return (
                <div
                  key={m.id}
                  className="er-bot-meter-locked flex flex-col justify-between py-1 cursor-default"
                  onMouseEnter={(e) => showMeterTooltip(e, meterTip)}
                  onMouseMove={(e) => moveMeterTooltip(e, meterTip)}
                  onMouseLeave={hideMeterTooltip}
                >
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="text-text-2 truncate">{m.label}</span>
                  </div>
                  <div className="h-1.5 w-full bg-bg-2 overflow-hidden" aria-hidden="true">
                    <div
                      className={`h-full transition-all duration-150 ${barColor}`}
                      style={{ width: `${Math.round(m.ratio * 100)}%` }}
                    />
                  </div>
                  <div className="font-mono text-[10.5px] tabular-nums text-text truncate">
                    {m.currentText}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Locked-Height Daily Bot Journal (88px with overflow-y: auto) */}
          <div className="border-b border-hairline pb-3 er-bot-journal-locked pr-1 space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Daily Bot Journal · {currentFrame?.bar.date ?? '—'}
              </span>
              <RegimeInline regime={currentFrame?.bar.regime ?? null} />
            </div>
            <p className="text-sm leading-relaxed text-text max-w-[76ch]">
              On <span className="font-mono">{currentFrame?.bar.date ?? '—'}</span>, the market
              climate reads{' '}
              <span className="font-mono font-medium">
                {liveBook.v25Cell ??
                  (currentFrame?.bar.regime != null
                    ? REGIME_PALETTE[currentFrame.bar.regime].name
                    : 'UNKNOWN')}
              </span>
              {liveBook.v25Phase ? (
                <>
                  {' '}
                  in transition phase <span className="font-mono">{liveBook.v25Phase}</span>
                </>
              ) : null}
              . Capital stands{' '}
              <LiveNum>{`${liveBook.investedPct.toFixed(1)}%`}</LiveNum> invested /{' '}
              <LiveNum>{`${(100 - liveBook.investedPct).toFixed(1)}%`}</LiveNum> cash shield.{' '}
              {liveBook.exitedToday.length > 0 ? (
                <>
                  OMS closed{' '}
                  <span className="font-mono">{liveBook.exitedToday[0].ticker}</span> via{' '}
                  <span className="font-mono">
                    {liveBook.exitedToday[0].exit_reason ?? 'Exit'}
                  </span>{' '}
                  for{' '}
                  <LiveNum
                    tone={(liveBook.exitedToday[0].realized_pnl ?? 0) >= 0 ? 'good' : 'bad'}
                  >
                    {fmtUsd((liveBook.exitedToday[0].realized_pnl ?? 0) * capitalScale, true)}
                  </LiveNum>
                  .
                </>
              ) : liveBook.enteredToday.length > 0 ? (
                <>
                  OMS filled a new{' '}
                  <span className="font-mono">{liveBook.enteredToday[0].side}</span> entry in{' '}
                  <span className="font-mono">{liveBook.enteredToday[0].ticker}</span> at{' '}
                  <span className="font-mono">
                    {fmtUsd(liveBook.enteredToday[0].entry_price)}
                  </span>{' '}
                  <span className="font-mono text-[10.5px] text-text-3">(split-adjusted)</span>.
                </>
              ) : liveBook.openTrade ? (
                <>
                  Holding open <span className="font-mono">{liveBook.openTrade.ticker}</span> from{' '}
                  <span className="font-mono">{liveBook.openTrade.entry_date}</span> · Mark-to-Market
                  (MTM{' '}
                  <LiveNum tone={liveBook.unrealizedUsd >= 0 ? 'good' : 'bad'}>
                    {fmtUsd(liveBook.unrealizedUsd, true)}
                  </LiveNum>
                  {liveBook.openMtmPct != null
                    ? ` · ${liveBook.openMtmPct >= 0 ? '+' : ''}${liveBook.openMtmPct.toFixed(2)}%`
                    : ''}
                  ); OMS holds awaiting exit condition.
                </>
              ) : liveBook.positionOpen ? (
                <>
                  Position open · Mark-to-Market (MTM{' '}
                  <LiveNum tone={liveBook.unrealizedUsd >= 0 ? 'good' : 'bad'}>
                    {fmtUsd(liveBook.unrealizedUsd, true)}
                  </LiveNum>
                  {liveBook.openMtmPct != null
                    ? ` · ${liveBook.openMtmPct >= 0 ? '+' : ''}${liveBook.openMtmPct.toFixed(2)}%`
                    : ''}
                  ); OMS holds awaiting exit condition.
                </>
              ) : (
                <>Position is flat; OMS sits in cash awaiting a qualified entry setup.</>
              )}
              {liveBook.eventNote ? (
                <>
                  {' '}
                  <span className="font-mono text-[11px] text-text-2">
                    [{liveBook.eventNote}]
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <ExhibitNarrativeReading
          reading={narrative.exhibits.ch7_replay_cockpit?.reading}
          crossReference={narrative.exhibits.ch7_replay_cockpit?.cross_reference}
          collateralLinks={narrative.exhibits.ch7_replay_cockpit?.collateralLinks}
        />
        <EditorialHoverTooltip tooltip={meterTooltip} />
      </section>

      {/* Bridging Prose → Exhibit 5: Drift Detector Suite */}
      <div className="er-prose">
        <p>
          Knowing when to stop a live strategy is harder than knowing when to start it. A four-part
          drift suite watches for edge decay from complementary angles: Mean &amp; Variance{' '}
          <GlossaryTerm termKey="cusum" /> catch subtle persistent shifts in trade returns or
          volatility, Win-Rate &amp; Payoff <GlossaryTerm termKey="sprt" /> accumulate formal
          likelihood evidence against the backtest baseline, rolling 63d/126d Sharpe tracks medium-term
          momentum, and <GlossaryTerm termKey="psi" /> flags when the underlying market regime mix
          itself has shifted away from discovery conditions.
        </p>
      </div>

      {/* Drift Suite Row 1: Mean/Variance CUSUM + Win-Rate/Payoff SPRT */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <EditorialExhibit
          id="er-exhibit-ch7_cusum"
          className="lg:col-span-6"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                {cusumMode === 'variance'
                  ? 'Variance Cumulative Sum (CUSUM) Monitor (k = 0.5, h = 4.5)'
                  : 'Mean Cumulative Sum (CUSUM) Monitor (k = 0.5, h = 5.0)'}
              </span>
              <GlossaryTerm termKey="cusum" iconOnly />
            </span>
          }
          subtitle="Tracks cumulative standardized upside/downside surprises in per-trade return mean or variance."
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={cusumMode === 'mean'}
                onClick={() => setCusumMode('mean')}
              >
                Mean
              </ToggleTextButton>
              <ToggleTextButton
                active={cusumMode === 'variance'}
                onClick={() => setCusumMode('variance')}
              >
                Variance ({driftSuite.varianceAlarmCount})
              </ToggleTextButton>
              <ToggleTextButton
                active={cusumMode === 'table'}
                onClick={() => setCusumMode('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          }
          footnote={
            <span className="font-mono tabular-nums">
              n = {cusumMode === 'variance' ? driftSuite.varianceCusum.length : cusum.length} closed
              trades · {cusumMode === 'variance' ? 'v_i = (z_i² − 1)/√2, h = 4.5' : 'k = 0.5, h = 5.0 (~465-trade ARL₀)'}; side resets on alarm.
            </span>
          }
        >
          <ExhibitNarrativeSetup text={narrative.exhibits.ch7_cusum?.setup} />
          {(cusumMode === 'variance' ? driftSuite.varianceCusum : cusum).length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              CUSUM requires passport return mean/std and closed trades.
            </p>
          ) : cusumMode === 'table' ? (
            <div className="max-h-[250px] overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-bg">
                  <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 font-normal">#</th>
                    <th className="py-2 pr-3 font-normal">Exit Date</th>
                    <th className="py-2 pr-3 font-normal">Mean S⁺ / S⁻</th>
                    <th className="py-2 pr-3 font-normal">Var S⁺ / S⁻</th>
                    <th className="py-2 font-normal">Alarm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline font-mono tabular-nums">
                  {cusum.map((pt, idx) => {
                    const vPt = driftSuite.varianceCusum[idx];
                    return (
                      <tr
                        key={pt.i}
                        className={pt.i === activeCusumTradeIdx ? 'bg-bg-2 font-semibold' : undefined}
                      >
                        <td className="py-1.5 pr-3 text-text-2">{pt.i}</td>
                        <td className="py-1.5 pr-3 text-text">{pt.date}</td>
                        <td className="py-1.5 pr-3 text-text">
                          {pt.sPos.toFixed(2)} / {pt.sNeg.toFixed(2)}
                        </td>
                        <td className="py-1.5 pr-3 text-text-2">
                          {vPt ? `${vPt.sPos.toFixed(2)} / ${vPt.sNeg.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-1.5 text-alert">
                          {pt.alarm ?? (vPt?.alarm ? `var:${vPt.alarm}` : '—')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-[245px] w-full">
              <ResponsiveContainer width="100%" height={245}>
                <ComposedChart
                  data={cusumMode === 'variance' ? driftSuite.varianceCusum : cusum}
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
                      style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                    }}
                  />
                  <YAxis
                    domain={[
                      0,
                      (dataMax: number) =>
                        Math.max(cusumMode === 'variance' ? 5.0 : 5.5, Math.ceil(dataMax + 0.5)),
                    ]}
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
                    y={cusumMode === 'variance' ? 4.5 : 5.0}
                    stroke="var(--alert)"
                    strokeDasharray="4 3"
                    label={{
                      value: `Alarm h = ${cusumMode === 'variance' ? '4.5' : '5.0'}`,
                      position: 'insideTopRight',
                      fill: 'var(--alert)',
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
                      payload?: CusumPoint | VarianceCusumPoint;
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
                          r={4.5}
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
                      payload?: CusumPoint | VarianceCusumPoint;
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
                          r={4.5}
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
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch7_cusum?.reading}
            crossReference={narrative.exhibits.ch7_cusum?.cross_reference}
            collateralLinks={narrative.exhibits.ch7_cusum?.collateralLinks}
          />
        </EditorialExhibit>

        <EditorialExhibit
          id="er-exhibit-ch7_sprt"
          className="lg:col-span-6"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                {sprtMode === 'payoff'
                  ? 'Payoff-Ratio Gaussian Sequential Probability Ratio Test (SPRT)'
                  : 'Win-Rate Bernoulli Sequential Probability Ratio Test (SPRT)'}
              </span>
              <GlossaryTerm termKey="sprt" iconOnly />
            </span>
          }
          subtitle={
            sprtMode === 'payoff'
              ? 'Tests winning trade payoff ratio y_i = r_i / avg_loss against a 25% degradation alternative.'
              : 'H₀ = backtest win rate vs. H₁ = breakeven win rate 1 / (1 + payoff_ratio).'
          }
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={sprtMode === 'winrate'}
                onClick={() => setSprtMode('winrate')}
              >
                Win Rate
              </ToggleTextButton>
              <ToggleTextButton
                active={sprtMode === 'payoff'}
                onClick={() => setSprtMode('payoff')}
              >
                Payoff Ratio
              </ToggleTextButton>
              <ToggleTextButton
                active={sprtMode === 'table'}
                onClick={() => setSprtMode('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          }
          footnote={
            <span className="font-mono tabular-nums">
              {sprtMode === 'payoff'
                ? driftSuite.payoffSprt
                  ? `n = ${driftSuite.payoffSprt.points.length} winning trades · μ₀=${driftSuite.payoffSprt.mu0.toFixed(2)} vs μ₁=${driftSuite.payoffSprt.mu1.toFixed(2)} (A=+${driftSuite.payoffSprt.upperA.toFixed(3)}, B=${driftSuite.payoffSprt.lowerB.toFixed(3)}).`
                  : 'Payoff SPRT unavailable — requires positive backtest_avg_loss_pct and winning fills.'
                : `n = ${sprt?.points.length ?? 0} closed trades · α=0.05 (A=+${sprt?.upperA.toFixed(3) ?? '2.890'}), β=0.10 (B=${sprt?.lowerB.toFixed(3) ?? '-2.251'}); E[N|H₀]≈${sprt?.expectedNHealthy ?? '—'} trades.`}
            </span>
          }
        >
          <ExhibitNarrativeSetup text={narrative.exhibits.ch7_sprt?.setup} />
          <div className="space-y-3">
            {sprtMode !== 'payoff' && sprt && sprtConfig && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-hairline py-2 font-mono text-[11px] tabular-nums text-text-2">
                <span>
                  p₀=<span className="font-medium text-text">{sprtConfig.p0.toFixed(3)}</span>
                </span>
                <span>
                  p₁=<span className="font-medium text-text">{sprtConfig.p1.toFixed(3)}</span>
                </span>
                <span>
                  A=<span className="font-medium text-alert">+{sprt.upperA.toFixed(3)}</span>
                </span>
                <span>
                  B=<span className="font-medium text-mint">{sprt.lowerB.toFixed(3)}</span>
                </span>
                <span>
                  E[N|H₀]≈<span className="font-medium text-text">{sprt.expectedNHealthy}</span>
                </span>
              </div>
            )}

            {sprtMode === 'payoff' && driftSuite.payoffSprt && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-hairline py-2 font-mono text-[11px] tabular-nums text-text-2">
                <span>
                  μ₀=<span className="font-medium text-text">{driftSuite.payoffSprt.mu0.toFixed(2)}×</span>
                </span>
                <span>
                  μ₁=<span className="font-medium text-text">{driftSuite.payoffSprt.mu1.toFixed(2)}×</span>
                </span>
                <span>
                  σ=<span className="font-medium text-text">{driftSuite.payoffSprt.sigma.toFixed(2)}</span>
                </span>
                <span>
                  Latest:{' '}
                  <span className="font-medium text-text">
                    {driftSuite.payoffSprt.points[driftSuite.payoffSprt.points.length - 1]?.state ??
                      '—'}
                  </span>
                </span>
              </div>
            )}

            {sprtMode === 'table' ? (
              <div className="max-h-[210px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-bg">
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 font-normal">#</th>
                      <th className="py-2 pr-3 font-normal">Exit Date</th>
                      <th className="py-2 pr-3 font-normal">Win Log-Likelihood (Λ)</th>
                      <th className="py-2 font-normal">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono tabular-nums">
                    {(sprt?.points ?? []).map((pt) => (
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
            ) : (sprtMode === 'payoff' ? driftSuite.payoffSprt?.points : sprt?.points)?.length ? (
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height={210}>
                  <LineChart
                    data={
                      sprtMode === 'payoff'
                        ? (driftSuite.payoffSprt?.points ?? [])
                        : (sprt?.points ?? [])
                    }
                    margin={{ top: 14, right: 16, left: 14, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="i"
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      label={{
                        value:
                          sprtMode === 'payoff'
                            ? 'Winning Trade #'
                            : 'Closed Trade # (Ordered by Exit Date)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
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
                      y={
                        sprtMode === 'payoff'
                          ? (driftSuite.payoffSprt?.upperA ?? 2.89)
                          : (sprt?.upperA ?? 2.89)
                      }
                      stroke="var(--alert)"
                      strokeDasharray="4 3"
                      label={{
                        value: 'Degraded A',
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    <ReferenceLine y={0} stroke="var(--text-2)" strokeDasharray="2 2" />
                    <ReferenceLine
                      y={
                        sprtMode === 'payoff'
                          ? (driftSuite.payoffSprt?.lowerB ?? -2.25)
                          : (sprt?.lowerB ?? -2.25)
                      }
                      stroke="var(--mint)"
                      strokeDasharray="4 3"
                      label={{
                        value: 'Healthy B',
                        position: 'insideBottomRight',
                        fill: 'var(--mint)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
                    />
                    {sprtMode === 'winrate' && activeSprtTradeIdx > 0 && (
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
                      formatter={(val: number) => [
                        val.toFixed(3),
                        sprtMode === 'payoff' ? 'Payoff SPRT Λ' : 'Win-Rate SPRT Λ',
                      ]}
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
            ) : (
              <p className="py-10 text-center text-xs text-text-2">
                {sprtMode === 'payoff'
                  ? 'Payoff SPRT unavailable — requires positive backtest_avg_loss_pct and winning trades.'
                  : 'SPRT requires valid win rate and payoff ratio (0 < p₁ < p₀ < 1).'}
              </p>
            )}
          </div>
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch7_sprt?.reading}
            crossReference={narrative.exhibits.ch7_sprt?.cross_reference}
            collateralLinks={narrative.exhibits.ch7_sprt?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Drift Suite Row 2: Rolling 63d/126d Sharpe & Mean Z-Score + Regime-Occupancy PSI */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <EditorialExhibit
          id="er-exhibit-ch7_rolling_drift"
          className="lg:col-span-6"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>
                {rollingMode === 'zscore'
                  ? 'Rolling 63-Day / 126-Day Mean-Return Z-Score'
                  : 'Rolling 63-Day / 126-Day Annualized Sharpe Ratio'}
              </span>
              <GlossaryTerm termKey="sharpe" iconOnly />
            </span>
          }
          subtitle="Tracks medium-term performance stability against the full-sample daily mean."
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={rollingMode === 'sharpe'}
                onClick={() => setRollingMode('sharpe')}
              >
                Sharpe
              </ToggleTextButton>
              <ToggleTextButton
                active={rollingMode === 'zscore'}
                onClick={() => setRollingMode('zscore')}
              >
                Mean Z-Score
              </ToggleTextButton>
              <ToggleTextButton
                active={rollingMode === 'table'}
                onClick={() => setRollingMode('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          }
          footnote={
            <span className="font-mono tabular-nums">
              Latest 63-day Sharpe={driftSuite.latestSharpe63?.toFixed(2) ?? '—'} (z=
              {driftSuite.latestZScore63?.toFixed(2) ?? '—'}) · 126-day Sharpe=
              {driftSuite.latestSharpe126?.toFixed(2) ?? '—'} (z=
              {driftSuite.latestZScore126?.toFixed(2) ?? '—'}).
            </span>
          }
        >
          <ExhibitNarrativeSetup text={narrative.exhibits.ch7_rolling_drift?.setup} />
          {rollingChartData.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              At least 63 daily return sessions are needed for rolling Sharpe / Z-score tracking.
            </p>
          ) : rollingMode === 'table' ? (
            <div className="max-h-[240px] overflow-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead className="sticky top-0 bg-bg">
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 font-normal">Date</th>
                    <th className="py-2 px-2 text-right font-normal">Sharpe 63d</th>
                    <th className="py-2 px-2 text-right font-normal">Sharpe 126d</th>
                    <th className="py-2 px-2 text-right font-normal">Z-Score 63d</th>
                    <th className="py-2 pl-2 text-right font-normal">Z-Score 126d</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {rollingChartData.slice(-40).reverse().map((pt) => (
                    <tr key={pt.date}>
                      <td className="py-1.5 pr-3 text-text">{pt.date}</td>
                      <td className="py-1.5 px-2 text-right text-text">
                        {pt.sharpe63 != null ? pt.sharpe63.toFixed(2) : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-text-2">
                        {pt.sharpe126 != null ? pt.sharpe126.toFixed(2) : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-right text-text-2">
                        {pt.zScore63 != null ? pt.zScore63.toFixed(2) : '—'}
                      </td>
                      <td className="py-1.5 pl-2 text-right text-text-2">
                        {pt.zScore126 != null ? pt.zScore126.toFixed(2) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height={240}>
                <LineChart
                  data={rollingChartData}
                  margin={{ top: 14, right: 16, left: 14, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                    minTickGap={42}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                    tickFormatter={(v: number) => v.toFixed(1)}
                    label={{
                      value: rollingMode === 'zscore' ? 'Mean Z-Score (σ)' : 'Annualized Sharpe',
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
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  {rollingMode === 'zscore' && (
                    <>
                      <ReferenceLine y={2} stroke="var(--mint)" strokeDasharray="3 3" />
                      <ReferenceLine y={-2} stroke="var(--alert)" strokeDasharray="3 3" />
                    </>
                  )}
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                      fontFamily: 'var(--f-mono)',
                    }}
                    formatter={(val: number, name: string) => [
                      Number.isFinite(val) ? val.toFixed(2) : '—',
                      name.includes('63') ? '63-day Window' : '126-day Window',
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey={rollingMode === 'zscore' ? 'zScore63' : 'sharpe63'}
                    name={rollingMode === 'zscore' ? 'zScore63' : 'sharpe63'}
                    stroke={SERIES_PALETTE.strategy}
                    strokeWidth={1.75}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey={rollingMode === 'zscore' ? 'zScore126' : 'sharpe126'}
                    name={rollingMode === 'zscore' ? 'zScore126' : 'sharpe126'}
                    stroke="#009E73"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch7_rolling_drift?.reading}
            crossReference={narrative.exhibits.ch7_rolling_drift?.cross_reference}
            collateralLinks={narrative.exhibits.ch7_rolling_drift?.collateralLinks}
          />
        </EditorialExhibit>

        <EditorialExhibit
          id="er-exhibit-ch7_psi"
          className="lg:col-span-6"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Regime-Occupancy Population Stability Index (PSI)</span>
              <GlossaryTerm termKey="psi" iconOnly />
            </span>
          }
          subtitle="Compares recent regime mix vs. full discovery baseline (<0.10 stable · 0.10–0.25 moderate · >0.25 severe)."
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={psiWindow === '126'}
                onClick={() => setPsiWindow('126')}
              >
                126d
              </ToggleTextButton>
              <ToggleTextButton
                active={psiWindow === '252'}
                onClick={() => setPsiWindow('252')}
              >
                252d
              </ToggleTextButton>
              <ToggleTextButton
                active={psiWindow === 'table'}
                onClick={() => setPsiWindow('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          }
          footnote="PSI = Σ (q_k − p_k) · ln(q_k / p_k) with ε = 10⁻⁴ smoothing. Elevated PSI warns that current market weather no longer matches the training distribution."
        >
          <ExhibitNarrativeSetup text={narrative.exhibits.ch7_psi?.setup} />
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
              <div className="bg-surface px-3 py-2 flex items-baseline justify-between gap-2">
                <span className="text-[10px] uppercase text-text-2">PSI (126d)</span>
                <span className="text-xs font-medium text-text">
                  {driftSuite.psi126.value != null ? driftSuite.psi126.value.toFixed(3) : '—'}{' '}
                  <StatusWord tone={psiTone(driftSuite.psi126.status)}>
                    {driftSuite.psi126.status}
                  </StatusWord>
                </span>
              </div>
              <div className="bg-surface px-3 py-2 flex items-baseline justify-between gap-2">
                <span className="text-[10px] uppercase text-text-2">PSI (252d)</span>
                <span className="text-xs font-medium text-text">
                  {driftSuite.psi252.value != null ? driftSuite.psi252.value.toFixed(3) : '—'}{' '}
                  <StatusWord tone={psiTone(driftSuite.psi252.status)}>
                    {driftSuite.psi252.status}
                  </StatusWord>
                </span>
              </div>
            </div>

            {psiChartData.length === 0 ? (
              <p className="py-8 text-center text-xs text-text-2">
                No regime series available to compute Population Stability Index.
              </p>
            ) : psiWindow === 'table' ? (
              <div className="max-h-[200px] overflow-auto">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 font-normal">Regime / Cell</th>
                      <th className="py-2 px-2 text-right font-normal">Baseline %</th>
                      <th className="py-2 px-2 text-right font-normal">Recent %</th>
                      <th className="py-2 pl-2 text-right font-normal">PSI Contribution</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {psiChartData.map((row) => (
                      <tr key={row.key}>
                        <td className="py-1.5 pr-3 text-text">{row.key}</td>
                        <td className="py-1.5 px-2 text-right text-text-2">{row.basePct}%</td>
                        <td className="py-1.5 px-2 text-right text-text">{row.recentPct}%</td>
                        <td className="py-1.5 pl-2 text-right text-text-2">
                          {row.contribution.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart
                    data={psiChartData}
                    margin={{ top: 10, right: 16, left: 10, bottom: 22 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      dataKey="key"
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                      tickFormatter={(v: number) => `${v}%`}
                      label={{
                        value: 'Occupancy (%)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: 2,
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
                        `${val.toFixed(1)}%`,
                        name === 'basePct' ? 'Discovery Baseline' : `Recent ${psiWindow}d`,
                      ]}
                    />
                    <Bar
                      dataKey="basePct"
                      name="basePct"
                      fill="#56B4E9"
                      fillOpacity={0.75}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="recentPct"
                      name="recentPct"
                      fill="#D55E00"
                      fillOpacity={0.85}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch7_psi?.reading}
            crossReference={narrative.exhibits.ch7_psi?.cross_reference}
            collateralLinks={narrative.exhibits.ch7_psi?.collateralLinks}
          />
        </EditorialExhibit>
      </div>

      {/* Engine-Native Paired Live-Brake Counterfactual (Rust kernel_paired) */}
      {brakeCf && brakeCf.legs.length > 0 && (
        <div className="space-y-4">
          <ExhibitNarrativeSetup text={narrative.exhibits.ch7_brake_counterfactual?.setup} />
          <EditorialExhibit
            id="er-exhibit-ch7_brake_counterfactual"
            title={
              <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>Engine-Native Paired Live-Brake Counterfactual</span>
                <GlossaryTerm termKey="circuit_breaker_counterfactual" iconOnly />
              </span>
            }
          subtitle={`${
            brakeCf.mode === 'kernel_paired'
              ? 'Verified Rust kernel-paired replay (kernel_paired)'
              : 'Post-hoc overlay counterfactual (post_hoc_overlay)'
          } · DD halt −${(brakeCf.dd_halt_pct * 100).toFixed(0)}% · Loss-streak halt ${brakeCf.loss_streak_halt} · Cooldown ${brakeCf.cooldown_sessions} sessions.`}
          actions={
            <StatusWord tone={brakeCf.mode === 'kernel_paired' ? 'good' : 'warn'}>
              {brakeCf.mode}
            </StatusWord>
          }
          footnote="Each leg replays the identical historical bar stream through the Rust execution kernel with raw unbraked rules, permanent drawdown/streak latch, or cooldown-resumed halting."
        >
          <div className="space-y-4" data-testid="ch7-brake-counterfactual">
            <div className="overflow-x-auto">
              <table
                className="w-full text-left border-collapse text-xs font-mono tabular-nums"
                data-testid="ch7-brake-counterfactual-table"
              >
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 font-normal">Policy Leg</th>
                    <th className="py-2 px-2 text-right font-normal">Return %</th>
                    <th className="py-2 px-2 text-right font-normal">Sharpe</th>
                    <th className="py-2 px-2 text-right font-normal">Max Drawdown %</th>
                    <th className="py-2 px-2 text-right font-normal">Trades</th>
                    <th className="py-2 px-2 text-right font-normal">% Halted</th>
                    <th className="py-2 px-2 text-right font-normal">Avoided Drawdown</th>
                    <th className="py-2 px-2 text-right font-normal">Forgone Return</th>
                    <th className="py-2 pl-2 font-normal">Rust Block Reasons</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {brakeCf.legs.map((leg) => {
                    const meta = BRAKE_LEG_META[leg.label];
                    const reasonsText = formatBlockReasons(
                      leg.block_reason_counts,
                      brakeCf.dd_halt_pct,
                      leg.label,
                    );
                    return (
                      <tr key={leg.label}>
                        <td className="py-2.5 pr-3 align-top">
                          <div className="font-medium text-text">{leg.label}</div>
                          <div className="font-sans text-[11px] text-text-3">
                            {meta?.subtitle ?? leg.label}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right align-top font-medium ${
                            leg.total_return_pct >= 0 ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {fmtPct(leg.total_return_pct, 2)}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-text">
                          {leg.annualized_sharpe.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-alert">
                          {`−${leg.max_dd_pct.toFixed(2)}%`}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-text">
                          {leg.n_trades}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-text-2">
                          {`${leg.pct_sessions_halted.toFixed(1)}%`}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-mint">
                          {`${leg.avoided_dd_pct >= 0 ? '+' : ''}${leg.avoided_dd_pct.toFixed(2)}%`}
                        </td>
                        <td className="py-2.5 px-2 text-right align-top text-text-2">
                          {`${leg.forgone_return_pct >= 0 ? '+' : ''}${leg.forgone_return_pct.toFixed(2)}%`}
                        </td>
                        <td className="py-2.5 pl-2 align-top font-sans text-[11px] text-text-2">
                          {reasonsText}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <BrakeCounterfactualSvg legs={brakeCf.legs} />

            {brakeCf.legs.every(
              (l) => Object.keys(l.block_reason_counts).length === 0 && l.pct_sessions_halted === 0,
            ) && (
              <EditorialNote label="Counterfactual parity:">
                No halt tripped — maximum drawdown stayed below {(brakeCf.dd_halt_pct * 100).toFixed(0)}%
                threshold (peak −{Math.max(...brakeCf.legs.map((l) => l.max_dd_pct)).toFixed(2)}%)
                and cold streaks stayed below {brakeCf.loss_streak_halt} losses, so all three
                normalized curves overlap identically.
              </EditorialNote>
            )}
          </div>
          <ExhibitNarrativeReading
            reading={narrative.exhibits.ch7_brake_counterfactual?.reading}
            crossReference={narrative.exhibits.ch7_brake_counterfactual?.cross_reference}
            collateralLinks={narrative.exhibits.ch7_brake_counterfactual?.collateralLinks}
          />
        </EditorialExhibit>
        </div>
      )}

      {/* Interactive Auto-Brake Edge-Decay Simulator */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={narrative.exhibits.ch7_edge_decay?.setup} />
        <EditorialExhibit
          id="er-exhibit-ch7_edge_decay"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Interactive Auto-Brake Edge-Decay Simulator</span>
              <GlossaryTerm termKey="cusum" iconOnly />
            </span>
          }
        subtitle="Injects 0%–70% per-trade edge decay and compares unbraked equity against automatic CUSUM/SPRT halting."
        actions={
          <StatusWord
            tone={
              edgeBrake.brakeZone === 'Brake Triggered'
                ? 'bad'
                : edgeBrake.brakeZone === 'Watch'
                  ? 'warn'
                  : 'good'
            }
          >
            {edgeBrake.brakeZone}
          </StatusWord>
        }
        footnote="Counterfactual replay shifting every trade return down by decayPct × mean(|r_i|) and flattening new entries on the first downside CUSUM or SPRT alarm."
      >
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-y border-hairline py-3">
            <div className="flex-1 space-y-2 max-w-md">
              <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                <label htmlFor="ch7-decay-slider" className="text-text font-medium">
                  Simulated Edge Decay
                </label>
                <span className="text-text font-semibold">{decayPct}%</span>
              </div>
              <Slider
                id="ch7-decay-slider"
                aria-label="Simulated edge decay percent"
                min={0}
                max={70}
                step={5}
                value={[decayPct]}
                onValueChange={(vals) => {
                  const next = vals[0];
                  if (typeof next === 'number' && Number.isFinite(next)) {
                    setDecayPct(next);
                  }
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Edge decay presets">
              {DECAY_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDecayPct(preset)}
                  aria-pressed={decayPct === preset}
                  className={`border px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                    decayPct === preset
                      ? 'border-text bg-text text-bg font-medium'
                      : 'border-hairline-strong bg-surface text-text-2 hover:border-text hover:text-text'
                  }`}
                >
                  {preset}%
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-b border-hairline font-mono tabular-nums">
            <div className="bg-surface px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-text-2">Trip Trigger</div>
              <div className="mt-1 text-xs font-medium text-text">
                {edgeBrake.tripIndex != null
                  ? `Trade #${edgeBrake.tripIndex} (${edgeBrake.tripDate ?? '—'})`
                  : 'No halt triggered'}
              </div>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-text-2">Unbraked Return</div>
              <div
                className={`mt-1 text-xs font-medium ${
                  edgeBrake.finalReturnUnbrakedPct >= 0 ? 'text-mint' : 'text-alert'
                }`}
              >
                {fmtPct(edgeBrake.finalReturnUnbrakedPct, 2)}
              </div>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-text-2">Auto-Braked Return</div>
              <div
                className={`mt-1 text-xs font-medium ${
                  edgeBrake.finalReturnBrakedPct >= 0 ? 'text-mint' : 'text-alert'
                }`}
              >
                {fmtPct(edgeBrake.finalReturnBrakedPct, 2)}
              </div>
            </div>
            <div className="bg-surface px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-text-2">Avoided Drawdown</div>
              <div className="mt-1 text-xs font-medium text-mint">
                {edgeBrake.avoidedDrawdownPct > 0
                  ? `+${edgeBrake.avoidedDrawdownPct.toFixed(2)}% saved`
                  : '0.00%'}
              </div>
            </div>
          </div>

          {edgeBrake.curve.length > 0 && (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height={220}>
                <LineChart
                  data={edgeBrake.curve}
                  margin={{ top: 12, right: 20, left: 16, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    dataKey="i"
                    tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                    label={{
                      value: 'Trade # Under Simulated Edge Decay',
                      position: 'insideBottom',
                      offset: -16,
                      style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                    }}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                    tickFormatter={(v: number) => `${((v - 1) * 100).toFixed(1)}%`}
                    label={{
                      value: 'Cumulative Return (%)',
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
                  <ReferenceLine y={1} stroke="var(--text-2)" strokeDasharray="2 2" />
                  {edgeBrake.tripIndex != null && (
                    <ReferenceLine
                      x={edgeBrake.tripIndex}
                      stroke="var(--alert)"
                      strokeDasharray="4 3"
                      label={{
                        value: `Brake #${edgeBrake.tripIndex}`,
                        position: 'insideTopRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                        fontFamily: 'var(--f-mono)',
                      }}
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
                      fmtPct((val - 1) * 100, 2),
                      name === 'brakedEquity' ? 'With Auto-Brake' : 'Unbraked',
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="unbrakedEquity"
                    name="unbrakedEquity"
                    stroke="#D55E00"
                    strokeWidth={1.75}
                    strokeDasharray="5 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="brakedEquity"
                    name="brakedEquity"
                    stroke={SERIES_PALETTE.strategy}
                    strokeWidth={2.25}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
        <ExhibitNarrativeReading
          reading={narrative.exhibits.ch7_edge_decay?.reading}
          crossReference={narrative.exhibits.ch7_edge_decay?.cross_reference}
          collateralLinks={narrative.exhibits.ch7_edge_decay?.collateralLinks}
        />
      </EditorialExhibit>
      </div>

      {/* Bridging Setup → Exhibit 6: 3-Year Forward Fan & Terminal Histogram */}
      <ExhibitNarrativeSetup text={narrative.exhibits.ch7_forward_fan?.setup} />

      {/* Exhibit 6: Projected 3-Year Forward Fan & Terminal 3-Year Return Histogram */}
      <EditorialExhibit
        id="er-exhibit-ch7_forward_fan"
        title={
          <span className="inline-flex flex-wrap items-baseline gap-1.5">
            <span>Projected 3-Year Forward Fan &amp; Terminal Return Distribution</span>
            <GlossaryTerm termKey="markov_regime_sim" iconOnly />
            <GlossaryTerm termKey="stationary_block_bootstrap" iconOnly />
          </span>
        }
        subtitle={
          usingEngineFan && engineForwardFan
            ? `${engineForwardFan.horizon_sessions} trading sessions · ${engineForwardFan.n_paths.toLocaleString()} regime-Markov paths (${engineForwardFan.mode}, start=${engineForwardFan.starting_regime ?? 'calm'}, avg block ${engineForwardFan.avg_block_len}d, seed=${engineForwardFan.seed}) scaled to ${formatCompactUsd(scenario.capitalUsd)}.`
            : `756 trading sessions · 2,000 Politis–Romano stationary block-bootstrap paths (seed = 413) scaled to ${formatCompactUsd(scenario.capitalUsd)}.`
        }
        actions={
          hasEngineForwardFan ? (
            <div
              className="flex flex-wrap items-center gap-3"
              role="group"
              aria-label="3-year forward projection model"
            >
              <ToggleTextButton
                active={usingEngineFan}
                onClick={() => setFanMode('engine')}
              >
                Regime-Markov 3Y (Engine)
              </ToggleTextButton>
              <ToggleTextButton
                active={!usingEngineFan}
                onClick={() => setFanMode('client')}
              >
                Stationary Bootstrap 3Y (Client)
              </ToggleTextButton>
            </div>
          ) : undefined
        }
        footnote={
          usingEngineFan
            ? 'Engine-native regime-conditioned Markov block-bootstrap simulates 4-state stress transitions from the current state and samples daily return blocks conditional on each regime.'
            : 'Bootstrap projections resample historical daily returns under stationarity; they quantify sampling dispersion and volatility clustering, not guaranteed future returns.'
        }
      >
        {fan3YData.length === 0 || !qTerm ? (
          <p className="py-10 text-center text-xs text-text-2">
            Daily return series is required to project the 3-year forward bootstrap fan.
          </p>
        ) : (
          <div className="space-y-5" data-testid="ch7-forward-fan">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">P(3Y &gt; 0)</div>
                <div className="mt-1 text-sm font-medium text-text">
                  {activeFanSummary.pPositive3Y != null
                    ? `${(activeFanSummary.pPositive3Y * 100).toFixed(1)}%`
                    : '—'}
                </div>
                {activeFanSummary.pPositive1Y != null && activeFanSummary.pPositive2Y != null && (
                  <div className="text-[10.5px] text-text-2">
                    1Y {(activeFanSummary.pPositive1Y * 100).toFixed(1)}% · 2Y{' '}
                    {(activeFanSummary.pPositive2Y * 100).toFixed(1)}%
                  </div>
                )}
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">P5 Downside (3Y)</div>
                <div
                  className={`mt-1 text-sm font-medium ${
                    qTerm.p5 >= 0 ? 'text-text' : 'text-alert'
                  }`}
                >
                  {fmtPct(qTerm.p5, 2)}
                </div>
                <div className="text-[10.5px] text-text-2">
                  {formatCompactUsd(scenario.capitalUsd * (1 + qTerm.p5 / 100))}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">P50 Median (3Y)</div>
                <div
                  className={`mt-1 text-sm font-medium ${
                    qTerm.p50 >= 0 ? 'text-mint' : 'text-alert'
                  }`}
                >
                  {fmtPct(qTerm.p50, 2)}
                </div>
                <div className="text-[10.5px] text-text-2">
                  {formatCompactUsd(scenario.capitalUsd * (1 + qTerm.p50 / 100))}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">P95 Upside (3Y)</div>
                <div className="mt-1 text-sm font-medium text-mint">
                  {fmtPct(qTerm.p95, 2)}
                </div>
                <div className="text-[10.5px] text-text-2">
                  {formatCompactUsd(scenario.capitalUsd * (1 + qTerm.p95 / 100))}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Median 3Y Max DD</div>
                <div className="mt-1 text-sm font-medium text-warn">
                  {activeFanSummary.maxDdPct
                    ? `−${activeFanSummary.maxDdPct.p50.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="text-[10.5px] text-text-2">
                  P95 DD{' '}
                  {activeFanSummary.maxDdPct
                    ? `−${activeFanSummary.maxDdPct.p95.toFixed(2)}%`
                    : '—'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* 7-col 3Y Fan Chart */}
              <div className="lg:col-span-7 space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  3-Year Wealth Fan (P5–P95 &amp; P25–P75 Bands + P50 Median)
                </div>
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height={250}>
                    <ComposedChart
                      data={fan3YData}
                      margin={{ top: 10, right: 16, left: 22, bottom: 24 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <XAxis
                        dataKey="yearLabel"
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        minTickGap={24}
                        label={{
                          value: 'Forward Horizon (Years · 252 sessions/yr)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                        }}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => formatCompactUsd(v)}
                        label={{
                          value: 'Projected Wealth ($)',
                          angle: -90,
                          position: 'insideLeft',
                          offset: -6,
                          style: {
                            fontSize: 10,
                            fill: 'var(--text-2)',
                            textAnchor: 'middle',
                            fontFamily: 'var(--f-mono)',
                          },
                        }}
                      />
                      <ReferenceLine
                        y={scenario.capitalUsd}
                        stroke="var(--text-2)"
                        strokeDasharray="3 3"
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--surface)',
                          borderColor: 'var(--hairline-strong)',
                          fontSize: 11,
                          fontFamily: 'var(--f-mono)',
                        }}
                        formatter={(val: unknown, name: string) => {
                          if (Array.isArray(val) && val.length === 2) {
                            return [
                              `${formatCompactUsd(Number(val[0]))} – ${formatCompactUsd(Number(val[1]))}`,
                              name === 'band90' ? 'P5–P95 Band' : 'P25–P75 Band',
                            ];
                          }
                          return [formatCompactUsd(Number(val)), 'P50 Median'];
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="band90"
                        name="band90"
                        stroke="none"
                        fill={SERIES_PALETTE.strategy}
                        fillOpacity={0.14}
                        isAnimationActive={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="band50"
                        name="band50"
                        stroke="none"
                        fill={SERIES_PALETTE.strategy}
                        fillOpacity={0.28}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="p50Usd"
                        name="p50Usd"
                        stroke={SERIES_PALETTE.strategy}
                        strokeWidth={2.25}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* 5-col Terminal 3Y Return Histogram */}
              <div className="lg:col-span-5 space-y-2">
                <div className="flex items-baseline justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  <span>Terminal 3-Year Return Distribution</span>
                  <span className="tabular-nums text-text-3">
                    P5 {fmtPct(qTerm.p5, 1)} · P50 {fmtPct(qTerm.p50, 1)} · P95{' '}
                    {fmtPct(qTerm.p95, 1)}
                  </span>
                </div>
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart
                      data={hist3YData}
                      margin={{ top: 10, right: 12, left: 8, bottom: 24 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 9, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        interval="preserveStartEnd"
                        label={{
                          value: 'Terminal 3Y Return (%)',
                          position: 'insideBottom',
                          offset: -16,
                          style: { fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' },
                        }}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        label={{
                          value: 'Paths',
                          angle: -90,
                          position: 'insideLeft',
                          offset: 4,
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
                        formatter={(val: number, _name: string, item) => {
                          const b = item?.payload as { x0?: number; x1?: number } | undefined;
                          const range =
                            b && b.x0 != null && b.x1 != null
                              ? `[${b.x0.toFixed(1)}%, ${b.x1.toFixed(1)}%]`
                              : 'Bin';
                          return [
                            `${val} paths (${((val / Math.max(1, activeFanSummary.nPaths)) * 100).toFixed(1)}%)`,
                            range,
                          ];
                        }}
                      />
                      <Bar dataKey="count" isAnimationActive={false}>
                        {hist3YData.map((entry, idx) => (
                          <Cell
                            key={`h3y-${idx}`}
                            fill={entry.positive ? '#009E73' : '#D55E00'}
                            fillOpacity={0.82}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}
        <ExhibitNarrativeReading
          reading={narrative.exhibits.ch7_forward_fan?.reading}
          crossReference={narrative.exhibits.ch7_forward_fan?.cross_reference}
          collateralLinks={narrative.exhibits.ch7_forward_fan?.collateralLinks}
        />
      </EditorialExhibit>

      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      {/* Layer 3: Technical Appendix Drawer (Circuit-Breaker Taxonomy, SH-001..SH-008, Live-vs-Replay Caveat) */}
      <AppendixDrawer
        title="Technical Appendix — Circuit-Breaker Taxonomy, SH-001–SH-008 Contract Map & Replay Caveats"
        summary="Permanent latches vs. reversible throttles, SelfHealingEventType audit, and Tier 2 MonitoringHarness note"
        countLabel={`${PERMANENT_LATCH_RULES.length + REVERSIBLE_THROTTLE_RULES.length} rules · ${SH_CAPABILITIES.length} SH capabilities`}
        evidenceMode={isEvidence}
      >
        <div className="space-y-6">
          {/* Circuit-Breaker Architecture */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
                {V8_RELABELS.circuitBreakerLatch}
              </div>
              <div className="flex items-center gap-3">
                <StatusWord tone="bad">Operator clear</StatusWord>
                <LensLink
                  lensId="ch7.breakers"
                  label="AMBER · T2"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
              </div>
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
                      <td className="py-2 pr-4 font-medium text-text whitespace-nowrap">
                        {rule.name}
                      </td>
                      <td className="py-2 pr-4 font-mono text-[11px] text-alert whitespace-nowrap">
                        {rule.threshold}
                      </td>
                      <td className="py-2 text-text-2 leading-relaxed">{rule.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <EditorialNote label="Latch recovery policy:" tone="alert">
              SH-003 AUTO_RESUME is retired; latched bots require explicit operator recovery.
            </EditorialNote>
          </div>

          <div className="space-y-3 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
                Reversible throttle: size returns when the condition clears
              </div>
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
                      <td className="py-2 pr-4 font-medium text-text whitespace-nowrap">
                        {rule.name}
                      </td>
                      <td className="py-2 pr-4 font-mono text-[11px] text-text-2 whitespace-nowrap">
                        {rule.threshold}
                      </td>
                      <td className="py-2 text-text-2 leading-relaxed">{rule.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <EditorialNote label="Passport rules:" tone="warn">
              Passport carries risk_rules=
              {riskRuleKeys.length === 0 ? '{}' : `{${riskRuleKeys.join(', ')}}`} and
              monitoring_thresholds={hasMonitoringThresholds ? 'configured' : 'null'}; thresholds
              above are illustrative runtime defaults.
            </EditorialNote>
          </div>

          {/* Self-Healing Contract Map SH-001..SH-008 */}
          <div className="space-y-3 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
                Self-Healing Capability Contract Map (SH-001 through SH-008)
              </div>
              <LensLink
                lensId="ch7.sh_map"
                label="AMBER · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </div>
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
                        <td className="py-2 pr-4 font-mono font-medium text-text whitespace-nowrap">
                          {cap.id}
                        </td>
                        <td className="py-2 pr-4 font-mono text-text whitespace-nowrap">
                          {cap.name ?? 'Source needed'}
                        </td>
                        <td className="py-2 pr-4 whitespace-nowrap">
                          <StatusWord tone={status.tone}>{status.label}</StatusWord>
                        </td>
                        <td className="py-2 text-text-2 leading-relaxed">{cap.note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Live-vs-Replay Caveat */}
          <div className="border-t border-hairline pt-3">
            <EditorialNote label="Live-vs-Replay Caveat (Tier 2 Roadmap):">
              Closed-loop broker execution telemetry via <code className="font-mono text-text">MonitoringHarness</code>{' '}
              arrives in Tier 2. Current cockpit replays, CUSUM/SPRT traces, and edge-decay
              simulations operate strictly over deterministic backtest/holdout records and do not
              reflect live broker fills or paper-account execution latency.
            </EditorialNote>
          </div>
        </div>
      </AppendixDrawer>
    </div>
  );
}
