'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  Eye,
  Info,
  Scale,
  SlidersHorizontal,
  Table as TableIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
import {
  CAPITAL_STEPS,
  SERIES_PALETTE,
  closedTradesByExit,
  computeCapacity,
  computeCostWaterfall,
  computeMeanCurveMaxDdPct,
  computeMedianTradeNotionalUsd,
  computeObservedTier2Bps,
  computeTotalTradeNotionalUsd,
  resolveSizing,
  scaleCapital,
  wilsonInterval,
  type CapitalPoint,
  type SizingMode,
  type SizingResult,
} from '@/lib/equityReportAnalytics';
import { fmtNum, fmtPct, fmtUsd, renderChapter6Narrative } from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

export interface Chapter6SizeProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  onWhatIfChange?: (summary: string) => void;
}

type SizingKind = SizingMode['kind'];

const DEFAULT_CAPITAL_IDX = 1; // $100,000 measured baseline
const CUSTOM_RISK_PRESETS = [0.5, 1.0, 2.0, 5.0] as const;

function LensChip({
  lensId,
  label,
  lensOn,
  onInspect,
}: {
  lensId: string;
  label: string;
  lensOn: boolean;
  onInspect: (id: string) => void;
}) {
  if (!lensOn) return null;
  return (
    <button
      type="button"
      onClick={() => onInspect(lensId)}
      className="inline-flex items-center gap-1 rounded-full border border-warn/50 bg-warn/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-text hover:bg-warn/25 transition-colors"
    >
      <Eye className="h-2.5 w-2.5 text-warn" aria-hidden="true" />
      {label}
    </button>
  );
}

function formatCompactUsd(value: number | null | undefined, signed = false): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = signed && value > 0 ? '+' : value < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(abs >= 10e6 ? 0 : 1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(abs >= 100e3 ? 0 : 1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatCapitalStep(cap: number): string {
  if (cap >= 1_000_000) return `$${cap / 1_000_000}M`;
  return `$${cap / 1_000}K`;
}

function formatNotionalMultiple(fraction: number | null | undefined): string {
  if (fraction == null || !Number.isFinite(fraction)) return '—';
  const pct = `${(fraction * 100).toFixed(0)}%`;
  return fraction >= 1 ? `${pct} (${fraction.toFixed(2)}×)` : pct;
}

const MODELED_HATCH_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, transparent, transparent 6px, color-mix(in srgb, var(--hairline-strong) 45%, transparent) 6px, color-mix(in srgb, var(--hairline-strong) 45%, transparent) 7px)',
} as const;

export function Chapter6Size({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  onWhatIfChange,
}: Chapter6SizeProps) {
  const [capitalIdx, setCapitalIdx] = useState<number>(DEFAULT_CAPITAL_IDX);
  const [sizingKind, setSizingKind] = useState<SizingKind>('as_tested');
  const [customRiskPct, setCustomRiskPct] = useState<number>(1.0);
  const [showCurveTable, setShowCurveTable] = useState<boolean>(false);

  const p = bundle.passport;

  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const waterfall = useMemo(() => computeCostWaterfall(bundle.trades), [bundle.trades]);
  const observedNotionalUsd = useMemo(
    () => computeTotalTradeNotionalUsd(bundle.trades),
    [bundle.trades],
  );
  const derivedMedianNotionalUsd = useMemo(
    () => computeMedianTradeNotionalUsd(bundle.trades),
    [bundle.trades],
  );
  const derivedMaxDdPct = useMemo(
    () => computeMeanCurveMaxDdPct(bundle.chartData),
    [bundle.chartData],
  );
  const observedTier2Bps = useMemo(
    () => computeObservedTier2Bps(bundle.trades),
    [bundle.trades],
  );

  const sizingMode: SizingMode = useMemo(() => {
    if (sizingKind === 'custom') return { kind: 'custom', riskPct: customRiskPct };
    return { kind: sizingKind };
  }, [sizingKind, customRiskPct]);

  const sizing: SizingResult | null = useMemo(() => {
    if (p) return resolveSizing(p, sizingMode);
    if (sizingMode.kind === 'as_tested') {
      return {
        riskFraction: null,
        requestedNotional: 0.1,
        appliedNotional: 0.1,
        capped: false,
      };
    }
    return null;
  }, [p, sizingMode]);

  const appliedNotional = sizing?.appliedNotional ?? 0.1;
  const selectedCapitalUsd = CAPITAL_STEPS[capitalIdx] ?? 100_000;

  const curvePoints: Array<CapitalPoint & { label: string }> = useMemo(() => {
    if (!waterfall) return [];
    return CAPITAL_STEPS.map((cap) => ({
      ...scaleCapital(waterfall, observedNotionalUsd, cap, appliedNotional),
      label: formatCapitalStep(cap),
    }));
  }, [waterfall, observedNotionalUsd, appliedNotional]);

  const activePoint = curvePoints[capitalIdx] ?? null;

  const measuredBaseline = useMemo(() => {
    if (!waterfall) return null;
    return scaleCapital(waterfall, observedNotionalUsd, 100_000, 0.1);
  }, [waterfall, observedNotionalUsd]);

  const capacity = useMemo(() => {
    if (!waterfall) return null;
    return computeCapacity(waterfall, bundle.trades, appliedNotional);
  }, [waterfall, bundle.trades, appliedNotional]);

  const narrative = useMemo(
    () => renderChapter6Narrative(bundle, activePoint, capacity, sizing),
    [bundle, activePoint, capacity, sizing],
  );

  // Comparison sizing modes (using resolveSizing + Wilson lower-bound Kelly)
  const sizingComparison = useMemo(() => {
    if (!p) return [];
    const asTested = resolveSizing(p, { kind: 'as_tested' });
    const halfKelly = resolveSizing(p, { kind: 'half_kelly' });
    const fullKelly = resolveSizing(p, { kind: 'kelly' });
    const custom = resolveSizing(p, { kind: 'custom', riskPct: customRiskPct });

    const wins = closedTrades.filter((t) => (t.realized_pnl ?? 0) > 0).length;
    const wCi = closedTrades.length >= 2 ? wilsonInterval(wins, closedTrades.length) : null;
    const pLow = wCi ? wCi[0] : null;
    const payoff = p.backtest_payoff_ratio;
    const lowerBoundRisk =
      pLow != null && Number.isFinite(payoff) && payoff > 0
        ? Math.max(0, pLow - (1 - pLow) / payoff)
        : 0;
    const lossFrac = p.backtest_avg_loss_pct / 100;
    const lowerBoundNotional = lossFrac > 0 ? lowerBoundRisk / lossFrac : 0;

    return [
      {
        id: 'as_tested' as const,
        label: 'As Tested (10%)',
        selectable: true,
        result: asTested,
        status: 'Measured baseline (10% notional)',
      },
      {
        id: 'lower_bound' as const,
        label: 'Lower-Bound Kelly (95% CI)',
        selectable: false,
        result: {
          riskFraction: lowerBoundRisk,
          requestedNotional: lowerBoundNotional,
          appliedNotional: Math.min(lowerBoundNotional, 1),
          capped: lowerBoundNotional > 1,
        } satisfies SizingResult,
        status:
          lowerBoundRisk <= 0
            ? '0% — lower-bound edge ≤ 0'
            : `Wilson p_low=${fmtPct(pLow != null ? pLow * 100 : null, 1, false)}`,
      },
      {
        id: 'half_kelly' as const,
        label: 'Half-Kelly',
        selectable: true,
        result: halfKelly,
        status: halfKelly?.capped ? 'Capped at 1× (no leverage)' : 'Uncapped',
      },
      {
        id: 'kelly' as const,
        label: 'Full Kelly',
        selectable: true,
        result: fullKelly,
        status: fullKelly?.capped ? 'Capped at 1× (no leverage)' : 'Uncapped',
      },
      {
        id: 'custom' as const,
        label: `Custom Risk (${customRiskPct.toFixed(2)}%)`,
        selectable: true,
        result: custom,
        status: custom?.capped ? 'Capped at 1× (no leverage)' : 'Risk-targeted',
      },
    ];
  }, [p, closedTrades, customRiskPct]);

  // Notify parent reactive narration only when user adjusts controls
  const lastControlKeyRef = useRef<string>(
    `${bundle.summary.job_id}|${DEFAULT_CAPITAL_IDX}|as_tested|1.00`,
  );
  useEffect(() => {
    const key = `${bundle.summary.job_id}|${capitalIdx}|${sizingKind}|${customRiskPct.toFixed(2)}`;
    if (key === lastControlKeyRef.current) return;
    const prevJob = lastControlKeyRef.current.split('|')[0];
    lastControlKeyRef.current = key;
    if (prevJob === bundle.summary.job_id) {
      onWhatIfChange?.(narrative);
    }
  }, [bundle.summary.job_id, capitalIdx, sizingKind, customRiskPct, narrative, onWhatIfChange]);

  const dsrBlocked = p != null && p.dsr < 0.5;
  const ciCrossesZero = p != null && p.bootstrap_sharpe_ci_lower <= 0;
  const liveSizingBlocked = !p || dsrBlocked || ciCrossesZero || !p.reliability_passed;

  const headline =
    capacity && !capacity.established
      ? 'Capacity not established: the edge interval includes zero.'
      : capacity?.established
        ? `Modeled peak net profit occurs near ${formatCompactUsd(capacity.maxDollarUsd)} under square-root impact.`
        : 'Capital scaling requires itemized Tier 0–2 trade cost records.';

  const impactDollarMultiplier = activePoint ? Math.pow(activePoint.scale, 1.5) : null;
  const impactBpsMultiplier = activePoint ? Math.sqrt(activePoint.scale) : null;

  const isMeasuredActive = activePoint?.basis === 'measured';

  return (
    <div className="space-y-6" data-testid="chapter-6-size">
      {/* Chapter Header & Speed-1 Reactive Lead (1 eyebrow in chapter header) */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow !text-text-2 !mb-0">
            Chapter 06 · The Size — How much should I risk?
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={`font-mono text-[10px] ${
                isMeasuredActive
                  ? 'border-mint-2/50 bg-mint/10 text-mint-2'
                  : 'border-warn/50 bg-warn/15 text-text'
              }`}
            >
              {isMeasuredActive ? 'Measured Baseline ($100K @ 10%)' : 'Modeled √s / s^1.5 Preview'}
            </Badge>
          </div>
        </div>

        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {headline}
        </h2>

        <p className="max-w-4xl text-sm leading-relaxed text-text-2">{narrative}</p>

        {liveSizingBlocked && (
          <div
            role="note"
            className="rounded-md border border-alert/40 bg-alert/10 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-text"
          >
            <AlertTriangle className="h-4 w-4 text-alert shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="font-semibold">Live position sizing blocked:</strong>{' '}
              {!p
                ? 'No passport snapshot is attached.'
                : [
                    dsrBlocked ? `DSR is ${p.dsr.toFixed(3)} (< 0.50)` : null,
                    ciCrossesZero
                      ? `95% bootstrap Sharpe CI [${p.bootstrap_sharpe_ci_lower.toFixed(2)}, ${p.bootstrap_sharpe_ci_upper.toFixed(2)}] crosses zero`
                      : null,
                    !p.reliability_passed ? 'reliability_passed=false' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
              . Outputs below are offline sensitivity diagnostics, not a live allocation recommendation.
            </div>
          </div>
        )}
      </section>

      {/* Calculator Desk: 4-col sticky controls beside 8-col live outputs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 4-col sticky controls (reorders below chart on mobile < 768px) */}
        <V3Card className="lg:col-span-4 lg:sticky lg:top-6 order-2 lg:order-1">
          <V3CardHead className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-text-2" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-text">
                Capital & position-sizing desk
              </h3>
            </div>
          </V3CardHead>
          <V3CardBody className="space-y-5">
            {/* Capital Tier Selector */}
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="ch6-capital-slider"
                  className="font-mono text-[11px] uppercase tracking-wider text-text-2"
                >
                  Allocated Capital
                </label>
                <span className="font-mono text-base font-semibold text-text numeric-data">
                  {formatCapitalStep(selectedCapitalUsd)}
                </span>
              </div>

              <Slider
                id="ch6-capital-slider"
                aria-label="Allocated capital tier"
                min={0}
                max={CAPITAL_STEPS.length - 1}
                step={1}
                value={[capitalIdx]}
                onValueChange={(vals) => {
                  const next = vals[0];
                  if (typeof next === 'number' && next >= 0 && next < CAPITAL_STEPS.length) {
                    setCapitalIdx(next);
                  }
                }}
              />

              <div
                className="flex flex-wrap gap-1.5 pt-1"
                role="group"
                aria-label="Capital tier quick steps"
              >
                {CAPITAL_STEPS.map((cap, idx) => {
                  const active = idx === capitalIdx;
                  const isBaseline = cap === 100_000;
                  return (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => setCapitalIdx(idx)}
                      aria-pressed={active}
                      className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-text bg-text text-bg font-semibold'
                          : isBaseline
                            ? 'border-mint-2/60 bg-surface-2 text-text hover:bg-surface-3'
                            : 'border-hairline-strong bg-surface text-text-2 hover:text-text hover:bg-surface-2'
                      }`}
                    >
                      {formatCapitalStep(cap)}
                      {isBaseline && !active ? ' ·' : ''}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-text-2">
                <span className="font-mono font-medium text-text">$100K</span> at 10% notional is
                the sole measured backtest point; all other tiers are modeled.
              </p>
            </div>

            {/* Sizing Mode Toggle */}
            <div className="space-y-2 border-t border-hairline pt-4">
              <div className="font-mono text-[11px] uppercase tracking-wider text-text-2">
                Sizing Mode
              </div>
              <div
                className="grid grid-cols-2 gap-1.5"
                role="group"
                aria-label="Position sizing mode"
              >
                {(
                  [
                    { kind: 'as_tested', label: 'As Tested (10%)' },
                    { kind: 'half_kelly', label: 'Half-Kelly' },
                    { kind: 'kelly', label: 'Full Kelly' },
                    { kind: 'custom', label: 'Custom Risk %' },
                  ] as const
                ).map((item) => {
                  const active = sizingKind === item.kind;
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => setSizingKind(item.kind)}
                      aria-pressed={active}
                      className={`rounded-md border px-2.5 py-2 text-left font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-text bg-text text-bg font-semibold'
                          : 'border-hairline-strong bg-surface text-text-2 hover:bg-surface-2 hover:text-text'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Risk % Slider */}
            {sizingKind === 'custom' && (
              <div className="space-y-2.5 rounded-md border border-hairline-strong bg-surface-2/50 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="ch6-custom-risk-slider"
                    className="font-mono text-[11px] uppercase tracking-wider text-text-2"
                  >
                    Risk per Trade
                  </label>
                  <span className="font-mono text-sm font-semibold text-text numeric-data">
                    {customRiskPct.toFixed(2)}%
                  </span>
                </div>
                <Slider
                  id="ch6-custom-risk-slider"
                  aria-label="Custom risk per trade percent"
                  min={0.25}
                  max={5.0}
                  step={0.25}
                  value={[customRiskPct]}
                  onValueChange={(vals) => {
                    const next = vals[0];
                    if (typeof next === 'number' && Number.isFinite(next)) {
                      setCustomRiskPct(Number(next.toFixed(2)));
                    }
                  }}
                />
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_RISK_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCustomRiskPct(preset)}
                      aria-pressed={Math.abs(customRiskPct - preset) < 1e-6}
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                        Math.abs(customRiskPct - preset) < 1e-6
                          ? 'border-text bg-text text-bg font-semibold'
                          : 'border-hairline-strong bg-surface text-text-2 hover:text-text'
                      }`}
                    >
                      {preset.toFixed(2)}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Requested vs Applied (1x Capped) Notional Box */}
            <div className="rounded-md border border-hairline-strong bg-surface-2/40 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-text-2">
                  Requested vs. Applied Notional
                </span>
                {sizing?.capped && (
                  <Badge
                    variant="outline"
                    className="border-warn/50 bg-warn/15 text-text font-mono text-[10px]"
                  >
                    1× Capped
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded border border-hairline bg-surface p-2.5">
                  <div className="font-mono text-[10px] uppercase text-text-2">Requested</div>
                  <div
                    className="mt-0.5 font-mono text-sm font-semibold text-text numeric-data"
                    data-testid="ch6-requested-notional"
                  >
                    {formatNotionalMultiple(sizing?.requestedNotional)}
                  </div>
                </div>
                <div className="rounded border border-hairline bg-surface p-2.5">
                  <div className="font-mono text-[10px] uppercase text-text-2">
                    Applied (No Lev.)
                  </div>
                  <div
                    className="mt-0.5 font-mono text-sm font-semibold text-mint-2 numeric-data"
                    data-testid="ch6-applied-notional"
                  >
                    {formatNotionalMultiple(sizing?.appliedNotional)}
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 text-[11px] leading-relaxed text-text-2">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-text-2" aria-hidden="true" />
                <span>
                  Because <code className="font-mono text-text">stop_price</code> is{' '}
                  <code className="font-mono text-text">null</code>, &ldquo;risk&rdquo; denotes the
                  average losing trade (
                  <span className="font-mono text-text">
                    {p ? fmtPct(p.backtest_avg_loss_pct, 2, false) : '—'}
                  </span>
                  {(() => {
                    const prefix = '), not a stop-loss distance.';
                    if (!p) {
                      return `${prefix} Sizing caps at the 1× unlevered ceiling.`;
                    }
                    const halfRes = resolveSizing(p, { kind: 'half_kelly' });
                    const fullRes = resolveSizing(p, { kind: 'kelly' });
                    if (halfRes?.capped && fullRes?.capped) {
                      return `${prefix} Both Full and Half-Kelly exceed 100% notional and clamp at the 1× unlevered cap.`;
                    }
                    if (fullRes?.capped) {
                      return `${prefix} Full Kelly exceeds 100% notional and clamps at the 1× unlevered cap; Half-Kelly stays unlevered.`;
                    }
                    return `${prefix} Both Full and Half-Kelly sit within the 1× unlevered cap.`;
                  })()}
                </span>
              </div>
            </div>
          </V3CardBody>
        </V3Card>

        {/* 8-col live outputs split visually at $100K Measured Baseline vs Modeled */}
        <div className="lg:col-span-8 order-1 lg:order-2 space-y-5">
          {/* Split comparison rule: $100K Measured Baseline | Selected Modeled Scenario */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-0 rounded-lg border border-hairline-strong overflow-hidden bg-surface">
            {/* Left: Measured Baseline */}
            <div className="p-4 space-y-3 border-b md:border-b-0 md:border-r-2 border-hairline-strong">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-text">
                  $100K Measured Baseline
                </span>
                <Badge
                  variant="outline"
                  className="border-mint-2/50 bg-mint/10 text-mint-2 font-mono text-[10px]"
                >
                  Measured
                </Badge>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Net P&L</div>
                  <div className="font-mono text-sm font-semibold text-text numeric-data mt-0.5">
                    {fmtUsd(measuredBaseline?.netUsd, true)}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Tier 2 ($)</div>
                  <div className="font-mono text-sm font-semibold text-text numeric-data mt-0.5">
                    {fmtUsd(measuredBaseline?.impactUsd)}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Impact (bps)</div>
                  <div className="font-mono text-sm font-semibold text-text numeric-data mt-0.5">
                    {measuredBaseline ? `${measuredBaseline.impactBps.toFixed(2)} bps` : '—'}
                  </div>
                </div>
              </div>
              <div className="font-mono text-[11px] text-text-2">
                Scale <span className="text-text">1.00×</span> · 10% trade notional (~$10K/trade)
              </div>
            </div>

            {/* Right: Selected Capital & Sizing Output */}
            <div
              className="p-4 space-y-3"
              style={isMeasuredActive ? undefined : MODELED_HATCH_STYLE}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-text">
                  {formatCapitalStep(selectedCapitalUsd)} @ {(appliedNotional * 100).toFixed(0)}%
                  Notional
                </span>
                <Badge
                  variant="outline"
                  className={`font-mono text-[10px] ${
                    isMeasuredActive
                      ? 'border-mint-2/50 bg-mint/10 text-mint-2'
                      : 'border-dashed border-warn/60 bg-surface text-text'
                  }`}
                >
                  {isMeasuredActive ? 'Measured' : 'Modeled √s / s^1.5'}
                </Badge>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Projected Net</div>
                  <div
                    className={`font-mono text-sm font-semibold numeric-data mt-0.5 ${
                      (activePoint?.netUsd ?? 0) >= 0 ? 'text-mint-2' : 'text-alert'
                    }`}
                  >
                    {formatCompactUsd(activePoint?.netUsd, true)}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Tier 2 ($)</div>
                  <div className="font-mono text-sm font-semibold text-text numeric-data mt-0.5">
                    {formatCompactUsd(activePoint?.impactUsd)}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase text-text-2">Impact (bps)</div>
                  <div className="font-mono text-sm font-semibold text-text numeric-data mt-0.5">
                    {activePoint ? `${activePoint.impactBps.toFixed(2)} bps` : '—'}
                  </div>
                </div>
              </div>
              <div className="font-mono text-[11px] text-text-2">
                Scale{' '}
                <span className="text-text">
                  {activePoint ? `${activePoint.scale.toFixed(2)}×` : '—'}
                </span>{' '}
                · bps{' '}
                <span className="text-text">
                  {impactBpsMultiplier != null ? `${impactBpsMultiplier.toFixed(1)}×` : '—'}
                </span>{' '}
                · impact ${' '}
                <span className="text-text">
                  {impactDollarMultiplier != null
                    ? `${impactDollarMultiplier.toLocaleString('en-US', { maximumFractionDigits: 1 })}×`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Capital Scaling Curve Chart / Table Card */}
          <V3Card>
            <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-text">
                  Capital scaling curve: projected net P&L and square-root impact
                </h3>
                <p className="text-xs text-text-2 mt-0.5">
                  Modeled (square-root bps / s^1.5 $ impact — not 2000 linear Almgren–Chriss)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <LensChip
                  lensId="ch6.capital_scaling"
                  label="YELLOW · T2"
                  lensOn={lensOn}
                  onInspect={onInspectLens}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setShowCurveTable((prev) => !prev)}
                  aria-pressed={showCurveTable}
                >
                  {showCurveTable ? (
                    <>
                      <BarChart3 className="h-3 w-3" aria-hidden="true" />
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
              {curvePoints.length === 0 ? (
                <p className="py-10 text-center text-xs text-text-2">
                  Itemized Tier 0–2 trade cost records are required to compute capital scaling.
                </p>
              ) : showCurveTable ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                        <th className="py-2 pr-3">Capital (USD)</th>
                        <th className="py-2 pr-3">Basis</th>
                        <th className="py-2 pr-3">Scale (s)</th>
                        <th className="py-2 pr-3">Net P&L (USD)</th>
                        <th className="py-2 pr-3">Tier 2 Impact (USD)</th>
                        <th className="py-2">Impact (bps)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {curvePoints.map((pt, idx) => {
                        const selected = idx === capitalIdx;
                        return (
                          <tr
                            key={pt.capitalUsd}
                            className={`border-b border-hairline ${
                              selected ? 'bg-surface-2/80 font-semibold' : ''
                            }`}
                          >
                            <td className="py-2 pr-3 font-mono text-text">{pt.label}</td>
                            <td className="py-2 pr-3 font-mono text-[11px] text-text-2">
                              {pt.basis === 'measured' ? 'Measured' : 'Modeled'}
                            </td>
                            <td className="py-2 pr-3 font-mono text-text-2 numeric-data">
                              {pt.scale.toFixed(2)}×
                            </td>
                            <td
                              className={`py-2 pr-3 font-mono numeric-data ${
                                pt.netUsd >= 0 ? 'text-mint-2' : 'text-alert'
                              }`}
                            >
                              {fmtUsd(pt.netUsd, true)}
                            </td>
                            <td className="py-2 pr-3 font-mono text-text-2 numeric-data">
                              {fmtUsd(pt.impactUsd)}
                            </td>
                            <td className="py-2 font-mono text-text-2 numeric-data">
                              {pt.impactBps.toFixed(2)} bps
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="h-[300px] w-full">
                  <ResponsiveContainer width="100%" height={300}>
                    <ComposedChart
                      data={curvePoints}
                      margin={{ top: 22, right: 32, left: 20, bottom: 28 }}
                    >
                      <defs>
                        <pattern
                          id="ch6-modeled-hatch"
                          width="8"
                          height="8"
                          patternUnits="userSpaceOnUse"
                          patternTransform="rotate(45)"
                        >
                          <line
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="8"
                            stroke="var(--warn)"
                            strokeOpacity="0.22"
                            strokeWidth="1.5"
                          />
                        </pattern>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                      <ReferenceArea
                        x1="$100K"
                        x2="$25M"
                        yAxisId="pnl"
                        fill="url(#ch6-modeled-hatch)"
                        fillOpacity={1}
                      />
                      <ReferenceArea
                        x1="$50K"
                        x2="$100K"
                        yAxisId="pnl"
                        fill="url(#ch6-modeled-hatch)"
                        fillOpacity={0.7}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        label={{
                          value: 'Allocated Capital Tier (USD, discrete steps)',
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
                        yAxisId="pnl"
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => formatCompactUsd(v)}
                        label={{
                          value: 'Net P&L (USD)',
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
                      <YAxis
                        yAxisId="bps"
                        orientation="right"
                        tick={{ fontSize: 10, fill: 'var(--text-2)', fontFamily: 'var(--f-mono)' }}
                        tickFormatter={(v: number) => `${v.toFixed(1)}`}
                        label={{
                          value: 'Tier 2 Impact (bps)',
                          angle: 90,
                          position: 'insideRight',
                          offset: 4,
                          style: {
                            fontSize: 10,
                            fill: 'var(--text-2)',
                            textAnchor: 'middle',
                            fontFamily: 'var(--f-mono)',
                          },
                        }}
                      />
                      <ReferenceLine
                        yAxisId="pnl"
                        y={0}
                        stroke="var(--text-2)"
                        strokeDasharray="3 3"
                      />
                      <ReferenceLine
                        yAxisId="pnl"
                        x="$100K"
                        stroke="var(--text)"
                        strokeWidth={2}
                        label={{
                          value:
                            measuredBaseline?.basis === 'measured' &&
                            Math.abs(appliedNotional - 0.1) < 1e-6
                              ? 'Measured ($100K)'
                              : 'Anchor ($100K, modeled)',
                          position: 'top',
                          fill: 'var(--text)',
                          fontSize: 10,
                          fontFamily: 'var(--f-mono)',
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
                          if (name === 'netUsd') return [fmtUsd(val, true), 'Projected Net P&L'];
                          if (name === 'impactBps') return [`${val.toFixed(2)} bps`, 'Impact (bps)'];
                          return [String(val), name];
                        }}
                      />
                      <Line
                        yAxisId="pnl"
                        type="monotone"
                        dataKey="netUsd"
                        name="netUsd"
                        stroke={SERIES_PALETTE.strategy}
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        isAnimationActive={false}
                        dot={(dotProps: {
                          cx?: number;
                          cy?: number;
                          index?: number;
                          payload?: CapitalPoint;
                        }) => {
                          const { cx, cy, index, payload } = dotProps;
                          if (cx == null || cy == null || !payload) {
                            return <g key={`empty-${index ?? 0}`} />;
                          }
                          const isSelected = index === capitalIdx;
                          const isMeasured = payload.basis === 'measured';
                          return (
                            <circle
                              key={`pnl-${payload.capitalUsd}`}
                              cx={cx}
                              cy={cy}
                              r={isSelected ? 6 : isMeasured ? 5 : 3.5}
                              fill={isMeasured ? SERIES_PALETTE.strategy : 'var(--surface)'}
                              stroke={SERIES_PALETTE.strategy}
                              strokeWidth={isSelected ? 2.5 : 2}
                            />
                          );
                        }}
                      />
                      <Line
                        yAxisId="bps"
                        type="monotone"
                        dataKey="impactBps"
                        name="impactBps"
                        stroke="#D55E00"
                        strokeWidth={2}
                        strokeDasharray="4 3"
                        isAnimationActive={false}
                        dot={{ r: 3, fill: 'var(--surface)', stroke: '#D55E00', strokeWidth: 1.5 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}

              {/* Chart legend + n= & uncertainty caption */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-[11px] text-text-2">
                <div className="flex flex-wrap items-center gap-4 font-mono">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SERIES_PALETTE.strategy }}
                    />
                    Solid dot = Measured ($100K @ 10%)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-0.5 w-4 border-t-2 border-dashed"
                      style={{ borderColor: SERIES_PALETTE.strategy }}
                    />
                    Net P&L (Modeled)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block h-0.5 w-4 border-t-2 border-dashed"
                      style={{ borderColor: '#D55E00' }}
                    />
                    Impact bps (√s)
                  </span>
                </div>
                <span className="font-mono">
                  n = {closedTrades.length} trades ({waterfall?.nUsed ?? 0}/
                  {waterfall?.nTotal ?? 0} costed) · 95% trade-return CI:{' '}
                  {capacity?.edgeCiPct
                    ? `[${capacity.edgeCiPct[0].toFixed(2)}%, ${capacity.edgeCiPct[1].toFixed(2)}%]`
                    : 'interval not available'}
                </span>
              </div>
            </V3CardBody>
          </V3Card>

          {/* Derived Fallbacks Strip (transparently replaces 0.0 passport defaults) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-hairline-strong bg-surface p-3.5 space-y-1">
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                Derived Median Trade Notional
              </div>
              <div className="font-mono text-lg font-semibold text-text numeric-data">
                {fmtUsd(derivedMedianNotionalUsd)}
              </div>
              <p className="text-[11px] text-text-2">
                Computed from closed fills (passport{' '}
                <code className="font-mono text-text">median_trade_notional</code> ={' '}
                {p ? p.median_trade_notional.toFixed(1) : '—'}).
              </p>
            </div>

            <div className="rounded-lg border border-hairline-strong bg-surface p-3.5 space-y-1">
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                Derived Mean-Curve Max DD
              </div>
              <div className="font-mono text-lg font-semibold text-text numeric-data">
                {derivedMaxDdPct != null ? `-${derivedMaxDdPct.toFixed(2)}%` : '—'}
              </div>
              <p className="text-[11px] text-text-2">
                Peak-to-trough on mean equity curve (passport{' '}
                <code className="font-mono text-text">bootstrap_max_dd_ci_upper</code> ={' '}
                {p ? p.bootstrap_max_dd_ci_upper.toFixed(1) : '—'}).
              </p>
            </div>

            <div className="rounded-lg border border-hairline-strong bg-surface p-3.5 space-y-1">
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-2">
                Observed Tier-2 Impact
              </div>
              <div className="font-mono text-lg font-semibold text-text numeric-data">
                {observedTier2Bps != null ? `${observedTier2Bps.toFixed(2)} bps` : '—'}
              </div>
              <p className="text-[11px] text-text-2">
                From Tier-2 fills (passport{' '}
                <code className="font-mono text-text">breakeven_slippage_bps</code> ={' '}
                {p ? p.breakeven_slippage_bps.toFixed(1) : '—'},{' '}
                {p?.slippage_sensitivity_ran ? 'ran' : 'not run'}).
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width Capacity & Kelly Comparison Strip (1 eyebrow across bottom strip) */}
      <V3Card>
        <V3CardHead className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow !text-text-2">Capacity & Kelly Diagnostics</div>
            <h3 className="font-display text-2xl font-normal text-text">
              Point-estimate capacity versus uncertainty-adjusted sizing
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-text-2" aria-hidden="true" />
            <LensChip
              lensId="ch6.kelly"
              label="YELLOW · T2"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>
        </V3CardHead>

        <V3CardBody className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Capacity Summary (5 cols) */}
          <div className="lg:col-span-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border border-hairline bg-surface-2/40 p-3">
                <div className="font-mono text-[10px] uppercase text-text-2">
                  Breakeven Capital (Point Est.)
                </div>
                <div className="font-mono text-base font-semibold text-text numeric-data mt-1">
                  {formatCompactUsd(capacity?.breakevenUsd)}
                </div>
                <div className="text-[11px] text-text-2 mt-0.5">
                  Where s^1.5 impact wipes edge
                </div>
              </div>
              <div className="rounded-md border border-hairline bg-surface-2/40 p-3">
                <div className="font-mono text-[10px] uppercase text-text-2">
                  Max-Dollar Capital (4/9 · C_be)
                </div>
                <div className="font-mono text-base font-semibold text-text numeric-data mt-1">
                  {formatCompactUsd(capacity?.maxDollarUsd)}
                </div>
                <div className="text-[11px] text-text-2 mt-0.5">Peak net-profit scale</div>
              </div>
            </div>

            <div className="rounded-md border border-warn/40 bg-warn/10 p-3 text-xs leading-relaxed text-text">
              <strong className="font-semibold">Why point-estimate capacity looks large:</strong>{' '}
              Observed Tier-2 impact averages only{' '}
              <span className="font-mono">
                {observedTier2Bps != null ? `${observedTier2Bps.toFixed(2)} bps` : '—'}
              </span>{' '}
              and average daily volume (ADV) participation data is absent. Because the 95% mean
              trade-return interval{' '}
              <span className="font-mono">
                {capacity?.edgeCiPct
                  ? `[${capacity.edgeCiPct[0].toFixed(2)}%, ${capacity.edgeCiPct[1].toFixed(2)}%]`
                  : '—'}
              </span>{' '}
              {capacity?.established ? (
                <>
                  excludes zero, though real-world deployment still requires ADV participation
                  limits not present in this snapshot.
                </>
              ) : (
                <>
                  includes zero, capacity is <strong className="font-semibold">not established</strong>.
                </>
              )}
            </div>

            {viewMode === 'evidence' && p && (
              <div className="rounded-md border border-hairline bg-bg/50 p-3 font-mono text-[11px] text-text-2 space-y-1">
                <div>
                  win_rate={fmtNum(p.backtest_win_rate, 4)} · payoff=
                  {fmtNum(p.backtest_payoff_ratio, 4)} · avg_loss_pct=
                  {fmtNum(p.backtest_avg_loss_pct, 4)}
                </div>
                <div>
                  observed_notional={fmtUsd(observedNotionalUsd)} · sum_tier2=
                  {fmtUsd(waterfall?.tier2Usd)}
                </div>
              </div>
            )}
          </div>

          {/* Sizing Comparison Table (7 cols) */}
          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase text-text-2">
                  <th className="py-2 pr-3">Sizing Mode</th>
                  <th className="py-2 pr-3">Risk Fraction (f)</th>
                  <th className="py-2 pr-3">Requested</th>
                  <th className="py-2 pr-3">Applied (1× Cap)</th>
                  <th className="py-2">Note</th>
                </tr>
              </thead>
              <tbody>
                {sizingComparison.map((row) => {
                  const isCurrent = row.selectable && row.id === sizingKind;
                  return (
                    <tr
                      key={row.id}
                      className={`border-b border-hairline ${
                        isCurrent ? 'bg-surface-2/80' : ''
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-medium text-text">
                        {row.selectable ? (
                          <button
                            type="button"
                            onClick={() => setSizingKind(row.id as SizingKind)}
                            className="text-left hover:underline underline-offset-4"
                          >
                            {row.label}
                          </button>
                        ) : (
                          <span>{row.label}</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-text-2 numeric-data">
                        {row.result?.riskFraction != null
                          ? fmtPct(row.result.riskFraction * 100, 1, false)
                          : '—'}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-text numeric-data">
                        {formatNotionalMultiple(row.result?.requestedNotional)}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-mint-2 numeric-data">
                        {formatNotionalMultiple(row.result?.appliedNotional)}
                      </td>
                      <td className="py-2.5 text-[11px] text-text-2">{row.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </V3CardBody>
      </V3Card>
    </div>
  );
}
