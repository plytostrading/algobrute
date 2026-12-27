'use client';

import { useMemo, useState } from 'react';
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
  EditorialAsymmetricSpread,
  EditorialExhibit,
  EditorialHoverTooltip,
  EditorialNote,
  EditorialProseColumns,
  ExhibitNarrativeReading,
  ExhibitNarrativeSetup,
  GlossaryTerm,
  LensLink,
  LiveNum,
  StatusWord,
  useChapterNarrative,
  useEquityReportScenario,
  useFloatingTooltip,
} from '@/components/equity-report/EditorialPrimitives';
import {
  closedTradesByExit,
  computeExitReasons,
  REGIME_PALETTE,
  SERIES_PALETTE,
  type RegimeId,
} from '@/lib/equityReportAnalytics';
import {
  fmtPct,
  fmtUsd,
  selectMedianTrade,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  EquityTradeRecord,
  ReportViewMode,
  StrategyPassportSnapshot,
} from '@/types/equityReport';

interface Chapter2IdeaProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

interface StrategyBlueprintCopy {
  headline: string;
  economicBet: string;
  entryPlain: string;
  exitPlain: string;
  invalidation: string;
}

const PARAM_PLAIN_LABELS: Record<string, string> = {
  entry_band_atr: 'Breakout buffer above channel high (ATR multiple)',
  exit_band_atr: 'Trailing exit band buffer (ATR multiple)',
  rsi_entry_threshold: '2-day RSI oversold entry cutoff',
  trend_buffer_pct: 'Distance required above long-term trend average (%)',
  fast_period: 'Short moving-average lookback (sessions)',
  slow_period: 'Long moving-average lookback (sessions)',
};

function describeStrategyBlueprint(
  bundle: EquityReportBundle,
  p: StrategyPassportSnapshot | null,
  dominantExit: string | null,
  medianHold: number | null,
): StrategyBlueprintCopy {
  const id = (p?.strategy_id ?? bundle.summary.strategy_id).toLowerCase();
  const cls = (p?.strategy_class ?? '').toLowerCase();
  const ticker = p?.ticker ?? bundle.summary.ticker;
  const params = p?.strategy_parameters ?? {};
  const holdText =
    medianHold != null ? `${medianHold} trading ${medianHold === 1 ? 'session' : 'sessions'}` : 'a short fixed window';

  if (id.includes('donchian') || cls.includes('donchian')) {
    const entryAtr = params.entry_band_atr != null ? String(params.entry_band_atr) : '0.25';
    return {
      headline: `Long-only breakout trend following on ${ticker}, buying fresh highs to capture persistent momentum`,
      economicBet: `Trend-following breakouts bet that when ${ticker} pushes past its recent multi-week price ceiling, institutional flows and slow-moving news digestion carry price further in the same direction rather than snapping straight back.`,
      entryPlain: `Opens a long position when ${ticker} breaks above its 55-session upper Donchian channel plus a ${entryAtr}× ATR confirmation buffer.`,
      exitPlain:
        dominantExit === 'HoldingHorizon'
          ? `Closes positions via a fixed holding-horizon rule (median ${holdText}); the configured exit band parameter did not bind before horizon expiry in discovery.`
          : `Exits when price retreats through the lower 20-session channel or reaches the holding-horizon cap (median ${holdText}).`,
      invalidation: `This thesis breaks in choppy, range-bound markets where breakouts repeatedly stall and reverse before covering transaction friction, or if volatility spikes compress the reward-to-cost ratio below break-even.`,
    };
  }

  if (id.includes('connors') || id.includes('rsi') || cls.includes('meanreversion')) {
    const rsiCut = params.rsi_entry_threshold != null ? String(params.rsi_entry_threshold) : '15';
    const trendBuf = params.trend_buffer_pct != null ? String(params.trend_buffer_pct) : '2.0';
    return {
      headline: `Short-horizon mean reversion on ${ticker}, buying sharp oversold dips inside an intact uptrend`,
      economicBet: `Short-term mean reversion bets that sudden two-day selloffs in an otherwise healthy uptrend on ${ticker} reflect temporary liquidity panic rather than permanent value loss, creating quick snap-back rallies.`,
      entryPlain: `Buys ${ticker} when 2-period RSI drops below ${rsiCut} while price remains at least ${trendBuf}% above its long-term trend filter.`,
      exitPlain:
        dominantExit === 'HoldingHorizon'
          ? `Exits once the short-term rebound plays out or hits the fixed holding horizon (median ${holdText}).`
          : `Closes on short-term overbought recovery or holding-horizon cap (median ${holdText}).`,
      invalidation: `This thesis breaks during structural bear transitions or earnings regime breaks where oversold dips keep falling instead of bouncing — catching falling knives while volatility jumps.`,
    };
  }

  if (id.includes('sma') || id.includes('mom')) {
    return {
      headline: `Long-horizon moving-average momentum on ${ticker}, staying invested only while intermediate trend leads`,
      economicBet: `Dual moving-average momentum bets that major directional cycles on ${ticker} persist over quarters, allowing the portfolio to participate in sustained expansions while stepping into cash during prolonged bear markets.`,
      entryPlain: `Enters long when the faster moving average crosses above the slower structural average.`,
      exitPlain: `Exits to cash when the faster trend rolls back underneath the slower average (median hold ${holdText}).`,
      invalidation: `This thesis breaks during extended sideways markets or V-shaped selloffs where lagging crossovers enter late and step aside only after a sharp drawdown has already occurred.`,
    };
  }

  return {
    headline: `${bundle.summary.strategy_name ?? p?.strategy_class ?? bundle.summary.strategy_id} — systematic single-name equity strategy on ${ticker}`,
    economicBet: `This systematic rule set trades ${ticker} strictly from historical price and regime signals without discretionary overrides, aiming for positive net expectancy after Tier 0–2 execution friction.`,
    entryPlain: `Triggered deterministically from the frozen strategy parameters recorded in the passport.`,
    exitPlain: `Closed automatically on rule exit or holding horizon (median ${holdText}; primary observed reason: ${dominantExit ?? 'unspecified'}).`,
    invalidation: `Invalidated if realized win rate or payoff ratio degrades below round-trip transaction costs, or if market microstructure shifts away from discovery conditions.`,
  };
}

function regimeLabel(
  regime: number | null | undefined,
  stress: string | null | undefined,
): string {
  if (stress && stress.trim().length > 0) {
    return stress.toUpperCase();
  }
  if (regime === 0 || regime === 1 || regime === 2 || regime === 3) {
    return REGIME_PALETTE[regime as RegimeId].name;
  }
  return 'Unspecified';
}

function priceToReturnPct(
  targetPrice: number | null | undefined,
  entryPrice: number,
  side: string,
): number | null {
  if (
    targetPrice == null ||
    !Number.isFinite(targetPrice) ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0
  ) {
    return null;
  }
  const raw = ((targetPrice - entryPrice) / entryPrice) * 100;
  return side.toLowerCase() === 'short' ? -raw : raw;
}

export function Chapter2Idea({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter2IdeaProps) {
  const { scenario } = useEquityReportScenario();
  const narrative = useChapterNarrative(2, bundle);
  const isEvidence = viewMode === 'evidence';
  const capitalScale = scenario.capitalUsd / 100_000;

  const p = bundle.passport;
  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const medianTrade = useMemo(() => selectMedianTrade(bundle.trades), [bundle.trades]);
  const exitReasons = useMemo(() => computeExitReasons(bundle.trades), [bundle.trades]);

  const holdStats = useMemo(() => {
    const bars = closedTrades
      .map((t) => t.holding_bars)
      .filter((v): v is number => v != null && Number.isFinite(v))
      .sort((a, b) => a - b);
    if (bars.length === 0) return { median: null, avg: null, min: null, max: null };
    const mid = Math.floor(bars.length / 2);
    const median =
      bars.length % 2 === 1 ? bars[mid] : Math.round((bars[mid - 1] + bars[mid]) / 2);
    const avg = bars.reduce((a, b) => a + b, 0) / bars.length;
    return { median, avg, min: bars[0], max: bars[bars.length - 1] };
  }, [closedTrades]);

  const dominantExit = exitReasons[0]?.reason ?? null;
  const blueprint = useMemo(
    () => describeStrategyBlueprint(bundle, p, dominantExit, holdStats.median),
    [bundle, p, dominantExit, holdStats.median],
  );

  const manifestSha =
    bundle.receiptStrategy?.artifact_manifest_sha256 ??
    bundle.diagnostics?.output_summary?.artifact_manifest_sha256 ??
    null;

  const totalCostUsd = medianTrade
    ? (medianTrade.tier0_regulatory_usd ?? 0) +
      (medianTrade.tier1_spread_usd ?? 0) +
      (medianTrade.tier2_impact_usd ?? 0) +
      (medianTrade.borrow_cost_usd ?? 0)
    : 0;

  const scaledGrossUsd =
    medianTrade?.gross_pnl_usd != null ? medianTrade.gross_pnl_usd * capitalScale : null;
  const scaledNetUsd =
    medianTrade?.realized_pnl != null ? medianTrade.realized_pnl * capitalScale : null;
  const scaledTotalCostUsd = totalCostUsd * capitalScale;
  const costShareOfGross =
    scaledGrossUsd != null && Math.abs(scaledGrossUsd) > 1e-6
      ? (scaledTotalCostUsd / Math.abs(scaledGrossUsd)) * 100
      : null;

  const stopPct = medianTrade
    ? priceToReturnPct(medianTrade.stop_price, medianTrade.entry_price, medianTrade.side)
    : null;
  const targetPct = medianTrade
    ? priceToReturnPct(medianTrade.target_price, medianTrade.entry_price, medianTrade.side)
    : null;

  const riskEntries = p ? Object.entries(p.risk_rules) : [];
  const paramEntries = p ? Object.entries(p.strategy_parameters) : [];
  const regimeEntries = p ? Object.entries(p.n_trades_per_regime) : [];

  const ticker = p?.ticker ?? bundle.summary.ticker;
  const scaledQty = medianTrade ? Math.round(medianTrade.quantity * capitalScale) : null;

  return (
    <div className="space-y-10" data-testid="chapter-2-idea">
      {/* Chapter 2 Masthead — Sable Heron */}
      <ChapterMasthead
        chapterId={2}
        eyebrow="Chapter 02 · The Idea — What am I betting on?"
        headline={blueprint.headline}
        meta={
          p ? (
            <span className="tabular-nums">
              {ticker} · {p.data_start_date} → {p.data_end_date} · {p.n_trades_total} trades
            </span>
          ) : undefined
        }
        lens={{
          id: 'ch2.strategy_dna',
          label: 'YELLOW · T1',
          onInspect: onInspectLens,
          lensOn,
        }}
        evidenceMode={isEvidence}
        evidenceStrip={
          isEvidence && p ? (
            <>
              <span>strategy_id={p.strategy_id}</span>
              <span>
                cpcv={p.cpcv_n_splits}s/k={p.cpcv_k_groups}/{p.cpcv_n_paths}p
              </span>
              <span>cost_pct={p.backtest_cost_pct_per_trade.toFixed(4)}%</span>
              <span>risk_rules_count={riskEntries.length}</span>
            </>
          ) : undefined
        }
      >
        <p>{blueprint.economicBet}</p>
        <p>
          In practice, the rule set enters on a deterministic price signal ({blueprint.entryPlain.replace(/\.$/, '')})
          and exits without human discretion ({blueprint.exitPlain.replace(/\.$/, '')}). Across{' '}
          <LiveNum>{p?.cpcv_n_paths ?? 15}</LiveNum>{' '}
          <GlossaryTerm
            termKey="cpcv"
            label="Combinatorial Purged Cross-Validation (CPCV)"
          />{' '}
          out-of-sample combinations spanning{' '}
          <LiveNum>{p?.data_start_date ?? bundle.summary.start_date}</LiveNum> through{' '}
          <LiveNum>{p?.data_end_date ?? bundle.summary.end_date}</LiveNum>, each trade earned an
          average net{' '}
          <GlossaryTerm
            termKey="expectancy"
            label="expectancy"
            liveValue={p ? fmtPct(p.backtest_avg_return, 2) : '—'}
          />{' '}
          of <LiveNum>{p ? fmtPct(p.backtest_avg_return, 2) : '—'}</LiveNum> after{' '}
          <LiveNum>{p ? `${p.backtest_cost_pct_per_trade.toFixed(3)}%` : '—'}</LiveNum> round-trip
          costs.
          {riskEntries.length === 0
            ? ' Because this is an early discovery snapshot, no automated stop-loss or live position-sizing cap is embedded yet — guardrails must be added before live deployment.'
            : ` This passport embeds ${riskEntries.length} explicit automated risk guardrail${riskEntries.length === 1 ? '' : 's'}.`}
        </p>
        <p>
          <strong className="font-medium text-text">What would invalidate this bet:</strong>{' '}
          {blueprint.invalidation}
        </p>
      </ChapterMasthead>

      {/* Bridging prose before Strategy DNA & Worked Median Trade */}
      <EditorialProseColumns columns={2}>
        <p>
          Below left is the frozen rule sheet locked into the strategy passport — the exact
          knobs, holding rhythm, and data boundaries that generated every result in this dossier.
        </p>
        <p>
          Beside it, we walk through a single typical trade (selected at the exact median net P&amp;L)
          so you can see how a raw price move turns into net dollars after spreads and market impact.
        </p>
      </EditorialProseColumns>

      {/* Asymmetric 2-column layout: Strategy DNA + Worked Median Trade */}
      <EditorialAsymmetricSpread
        ratio="42/58"
        primary={
          <EditorialExhibit
            id="er-exhibit-ch2_strategy_dna"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Strategy Blueprint &amp; Plain-English Rule Sheet</span>
              <GlossaryTerm termKey="technical_indicators" iconOnly />
            </span>
          }
          subtitle="Frozen entry/exit logic, holding horizon, stop rules, and discovery universe."
          actions={
            <LensLink
              lensId="ch2.strategy_dna"
              label="YELLOW · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          <div className="space-y-6">
            <ExhibitNarrativeSetup text={narrative.exhibits.ch2_strategy_dna?.setup} />
            {/* Plain-English Mechanics */}
            <dl className="divide-y divide-hairline border-y border-hairline text-xs">
              <div className="py-2.5 space-y-1">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Strategy Class
                </dt>
                <dd className="font-mono text-xs font-medium text-text">
                  {p?.strategy_class ?? bundle.summary.strategy_name ?? bundle.summary.strategy_id}
                </dd>
              </div>
              <div className="py-2.5 space-y-1">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Entry Rule
                </dt>
                <dd className="text-text-2 leading-relaxed">{blueprint.entryPlain}</dd>
              </div>
              <div className="py-2.5 space-y-1">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Exit Rule
                </dt>
                <dd className="text-text-2 leading-relaxed">{blueprint.exitPlain}</dd>
              </div>
              <div className="py-2.5 flex items-baseline justify-between gap-4">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Holding Horizon
                </dt>
                <dd className="font-mono text-xs text-text tabular-nums text-right">
                  {holdStats.median != null
                    ? `Median ${holdStats.median}d · Avg ${holdStats.avg!.toFixed(1)}d (${holdStats.min}–${holdStats.max}d)`
                    : '—'}
                </dd>
              </div>
              <div className="py-2.5 space-y-1">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Stop / Target Guardrails
                </dt>
                <dd className="text-text-2 leading-relaxed">
                  {riskEntries.length > 0 ? (
                    <span className="font-mono text-[11px] text-text">
                      {riskEntries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(' · ')}
                    </span>
                  ) : (
                    <span>
                      None embedded in this discovery snapshot (no autonomous stop-loss or sizing
                      cap attached yet; inspect Chapter 5 for stop/target previews).
                    </span>
                  )}
                </dd>
              </div>
              <div className="py-2.5 space-y-1">
                <dt className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                  Universe &amp; Split Honesty
                </dt>
                <dd className="text-text-2 leading-relaxed">
                  Long-only single equity (<span className="font-mono text-text">{ticker}</span>).
                  Discovery covers{' '}
                  <span className="font-mono text-text tabular-nums">
                    {p?.data_start_date ?? bundle.summary.start_date} →{' '}
                    {p?.data_end_date ?? bundle.summary.end_date}
                  </span>
                  {bundle.holdoutSummary
                    ? `; reserved out-of-sample holdout begins ${bundle.holdoutSummary.holdout_start} (${bundle.holdoutSummary.sessions} sessions).`
                    : '.'}
                </dd>
              </div>
            </dl>

            {/* Frozen Parameters */}
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3 mb-2">
                Frozen Passport Parameters
              </div>
              {paramEntries.length === 0 ? (
                <p className="text-xs text-text-2">No strategy parameters recorded.</p>
              ) : (
                <dl className="divide-y divide-hairline border-y border-hairline">
                  {paramEntries.map(([k, v]) => (
                    <div key={k} className="py-2 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-4 font-mono text-xs">
                        <dt className="text-text">{k}</dt>
                        <dd className="font-medium text-text tabular-nums">{String(v)}</dd>
                      </div>
                      {PARAM_PLAIN_LABELS[k] && (
                        <div className="text-[11px] text-text-2">{PARAM_PLAIN_LABELS[k]}</div>
                      )}
                    </div>
                  ))}
                </dl>
              )}
            </div>

            {/* Discovery Trade Counts by Regime */}
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Discovery Trade Counts by Regime
              </div>
              {regimeEntries.length === 0 ? (
                <p className="text-xs text-text-2">Regime breakdown unavailable.</p>
              ) : (
                <dl className="divide-y divide-hairline border-y border-hairline">
                  {regimeEntries.map(([reg, count]) => (
                    <div
                      key={reg}
                      className="py-1.5 flex items-baseline justify-between gap-4 font-mono text-xs"
                    >
                      <dt className="text-text-2">{reg}</dt>
                      <dd className="text-text font-medium tabular-nums">{count}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            {/* CPCV configuration strip */}
            {p && (
              <div className="border-t border-hairline pt-4 grid grid-cols-3 gap-4 font-mono text-xs tabular-nums">
                <div>
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-3 inline-flex items-baseline gap-1">
                    <span>CPCV Splits</span>
                    <GlossaryTerm termKey="cpcv" iconOnly />
                  </span>
                  <span className="text-text font-medium mt-0.5 block">
                    {p.cpcv_n_splits} / k={p.cpcv_k_groups}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-3 block">
                    Paths
                  </span>
                  <span className="text-text font-medium mt-0.5 block">{p.cpcv_n_paths}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-3 block">
                    Duplication
                  </span>
                  <span className="text-text font-medium mt-0.5 block">
                    {p.n_observation_duplication_factor.toFixed(1)}×
                  </span>
                </div>
              </div>
            )}

            <ExhibitNarrativeReading
              reading={narrative.exhibits.ch2_strategy_dna?.reading}
              crossReference={narrative.exhibits.ch2_strategy_dna?.cross_reference}
              collateralLinks={narrative.exhibits.ch2_strategy_dna?.collateralLinks}
            />
          </div>
        </EditorialExhibit>
        }
        secondary={
          <EditorialExhibit
            id="er-exhibit-ch2_worked_trade"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Worked Median Profit &amp; Loss (P&amp;L) Trade Walkthrough</span>
              <GlossaryTerm termKey="pnl" iconOnly />
            </span>
          }
          subtitle={`Single realized trade selected at the median of closed-trade net Profit & Loss (P&L)${capitalScale !== 1 ? ` (scaled linearly to ${fmtUsd(scenario.capitalUsd)} account)` : ''}.`}
          actions={
            <LensLink
              lensId="ch2.worked_trade"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          <ExhibitNarrativeSetup text={narrative.exhibits.ch2_worked_trade?.setup} />
          {!medianTrade ? (
            <p className="text-xs text-text-2">No closed trades available to walk through.</p>
          ) : (
            <div className="space-y-5">
              {/* Quiet mono trade context line */}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-xs text-text-2 pb-3 border-b border-hairline tabular-nums">
                <span className="uppercase font-medium text-text">{medianTrade.side}</span>
                <span aria-hidden="true">·</span>
                <span className="text-text">
                  {medianTrade.ticker} ·{' '}
                  <LiveNum flashKey={scaledQty ?? medianTrade.quantity}>
                    {scaledQty ?? medianTrade.quantity} sh
                  </LiveNum>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Regime: {regimeLabel(medianTrade.entry_regime, medianTrade.entry_stress)} →{' '}
                  {regimeLabel(medianTrade.exit_regime, medianTrade.exit_stress)}
                </span>
                <span aria-hidden="true">·</span>
                <span>Exit: {medianTrade.exit_reason ?? 'Unspecified'}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Held {medianTrade.holding_bars ?? '—'} bars · Wait{' '}
                  {medianTrade.realized_wait_bars ?? 0} bars
                </span>
              </div>

              {/* 4-column key figures */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-5 border-b border-hairline">
                <TradeFigure
                  label="Entry Fill"
                  value={fmtUsd(medianTrade.entry_price)}
                  sub={medianTrade.entry_date}
                />
                <TradeFigure
                  label="Exit Fill"
                  value={fmtUsd(medianTrade.exit_price)}
                  sub={medianTrade.exit_date ?? '—'}
                />
                <TradeFigure
                  label="Gross P&L"
                  value={fmtUsd(scaledGrossUsd, true)}
                  sub="Before Tier 0–2 drag"
                />
                <TradeFigure
                  label="Net P&L"
                  value={fmtUsd(scaledNetUsd, true)}
                  sub={fmtPct(medianTrade.realized_pnl_pct, 2)}
                  tone={(scaledNetUsd ?? 0) >= 0 ? 'mint' : 'alert'}
                />
              </div>

              {/* Itemized Gross -> Tier 0/1/2 Costs -> Net P&L */}
              <div className="space-y-3 pb-5 border-b border-hairline">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    Itemized Friction Bridge (Gross → Tier 0/1/2 → Net)
                  </span>
                  <span className="font-mono text-xs text-text tabular-nums">
                    Total Friction:{' '}
                    <LiveNum flashKey={scaledTotalCostUsd.toFixed(2)}>
                      {fmtUsd(scaledTotalCostUsd)}
                    </LiveNum>
                    {costShareOfGross != null && (
                      <span className="text-text-2"> ({costShareOfGross.toFixed(1)}% of gross)</span>
                    )}
                  </span>
                </div>

                {/* Proportional Tier 0/1/2 hairline bar */}
                {totalCostUsd > 0 && (
                  <div className="space-y-1">
                    <div
                      className="h-2 w-full flex overflow-hidden border border-hairline bg-bg-2"
                      aria-hidden="true"
                    >
                      <span
                        style={{
                          width: `${(((medianTrade.tier0_regulatory_usd ?? 0) / totalCostUsd) * 100).toFixed(1)}%`,
                          backgroundColor: REGIME_PALETTE[0].color,
                        }}
                      />
                      <span
                        style={{
                          width: `${(((medianTrade.tier1_spread_usd ?? 0) / totalCostUsd) * 100).toFixed(1)}%`,
                          backgroundColor: REGIME_PALETTE[2].color,
                        }}
                      />
                      <span
                        style={{
                          width: `${(((medianTrade.tier2_impact_usd ?? 0) / totalCostUsd) * 100).toFixed(1)}%`,
                          backgroundColor: REGIME_PALETTE[3].color,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono text-xs tabular-nums">
                  <div>
                    <span className="text-text-3 text-[10px] block">Tier 0 Regulatory</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd((medianTrade.tier0_regulatory_usd ?? 0) * capitalScale)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-3 text-[10px] block">Tier 1 Bid-Ask Spread</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd((medianTrade.tier1_spread_usd ?? 0) * capitalScale)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-3 text-[10px] block">Tier 2 Market Impact</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd((medianTrade.tier2_impact_usd ?? 0) * capitalScale)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-3 text-[10px] block">Borrow / Dividend</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd((medianTrade.borrow_cost_usd ?? 0) * capitalScale)} /{' '}
                      {fmtUsd((medianTrade.dividend_usd ?? 0) * capitalScale)}
                    </span>
                  </div>
                </div>
              </div>

              {/* In-trade P&L Path SVG Sparkline (with Stop / Target lines when populated) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                    In-Trade P&amp;L Path Sparkline
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-text-2 tabular-nums">
                    {medianTrade.mfe_pct != null && (
                      <span>
                        <GlossaryTerm termKey="mfe" label="MFE" /> {fmtPct(medianTrade.mfe_pct, 2)}
                      </span>
                    )}
                    {medianTrade.mae_pct != null && (
                      <span>
                        <GlossaryTerm termKey="mae" label="MAE" /> {fmtPct(medianTrade.mae_pct, 2)}
                      </span>
                    )}
                    {stopPct != null && (
                      <span className="text-alert">Stop {fmtPct(stopPct, 2)}</span>
                    )}
                    {targetPct != null && (
                      <span className="text-mint">Target {fmtPct(targetPct, 2)}</span>
                    )}
                  </div>
                </div>

                <TradePathSparkline
                  trade={medianTrade}
                  stopPct={stopPct}
                  targetPct={targetPct}
                />
              </div>

              <ExhibitNarrativeReading
                reading={narrative.exhibits.ch2_worked_trade?.reading}
                crossReference={narrative.exhibits.ch2_worked_trade?.cross_reference}
                collateralLinks={narrative.exhibits.ch2_worked_trade?.collateralLinks}
              />
            </div>
          )}
        </EditorialExhibit>
        }
      />

      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      {/* Layer 3: Technical Appendix Drawer (Data Integrity, TouchDiagnostic, Split Note, Hashes) */}
      <AppendixDrawer
        title="Technical Appendix · Data Integrity, Execution Fill Mode & Provenance"
        summary="0400 custody isolation, TouchDiagnostic fill-mode disclosure, pre-2020 split basis, and SHA-256 hashes"
        countLabel={manifestSha ? `sha ${manifestSha.slice(0, 8)}` : undefined}
        evidenceMode={isEvidence}
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-hairline">
            <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
              Custody &amp; Execution Isolation Audit
            </span>
            <LensLink
              lensId="ch2.provenance"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pb-5 border-b border-hairline">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                0400 Custody Touched (custody_0400_touched)
              </div>
              <div className="mt-1">
                <StatusWord tone="good" className="text-sm">
                  {bundle.receipt ? String(bundle.receipt.custody_0400_touched) : 'Unknown'}
                </StatusWord>
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Options Dependencies (options_dependencies)
              </div>
              <div className="mt-1">
                <StatusWord tone="good" className="text-sm">
                  {bundle.receipt ? bundle.receipt.options_dependencies : 'Unknown'}
                </StatusWord>
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Stress Fill Mode
              </div>
              <div className="mt-1">
                <StatusWord tone="warn" className="text-sm">
                  {bundle.receipt?.stress_fill_mode ?? 'Not reported'}
                </StatusWord>
              </div>
            </div>
          </div>

          {bundle.receipt?.stress_fill_mode_note && (
            <EditorialNote label="Fill-Mode Disclosure:" tone="warn">
              {bundle.receipt.stress_fill_mode_note}
            </EditorialNote>
          )}

          <EditorialNote label="Pre-2020 Split Price Basis:">
            Historical underlying quotes prior to August 2020 reflect pre-4:1 split share prices in
            the point-in-time archive; percentage returns, equity growth curves, and position
            notionals are split-consistent and unaffected.
          </EditorialNote>

          {riskEntries.length === 0 && (
            <EditorialNote label="Raw Passport risk_rules:" tone="warn">
              Embedded <span className="font-mono text-text">risk_rules</span> object is empty (
              <span className="font-mono text-text">{'{}'}</span>) on this discovery passport.
            </EditorialNote>
          )}

          {isEvidence && medianTrade && (
            <div className="border-t border-hairline pt-3 font-mono text-[11px] text-text-2 break-all">
              Worked trade raw telemetry: trade_id={medianTrade.trade_id} · setup_id=
              {medianTrade.setup_id ?? '—'} · entry_fees={fmtUsd(medianTrade.entry_fees_usd)} ·
              exit_fees={fmtUsd(medianTrade.exit_fees_usd)} · entry_stress=
              {medianTrade.entry_stress ?? '—'} · exit_stress={medianTrade.exit_stress ?? '—'}
            </div>
          )}

          {/* Cryptographic Provenance Hashes */}
          <dl className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-2.5 border-t border-hairline pt-4 font-mono text-[11px]">
            <HashRow label="data_hash" value={p?.data_hash ?? '—'} />
            <HashRow label="artifact_manifest_sha256" value={manifestSha ?? '—'} />
            <HashRow label="passport content_hash" value={p?.content_hash ?? '—'} />
            <HashRow label="discovery_run_id" value={bundle.summary.job_id} />
          </dl>

          {bundle.holdoutSummary && (
            <div className="border-t border-hairline pt-4 text-xs text-text-2 flex flex-wrap items-baseline justify-between gap-2">
              <span>
                Holdout window:{' '}
                <span className="font-mono text-text tabular-nums">
                  {bundle.holdoutSummary.holdout_start} → {bundle.holdoutSummary.holdout_end}
                </span>{' '}
                ({bundle.holdoutSummary.sessions} sessions, {bundle.holdoutSummary.trades} trades,
                mean Sharpe{' '}
                <span className="font-mono text-text tabular-nums">
                  {bundle.holdoutSummary.mean_sharpe != null
                    ? bundle.holdoutSummary.mean_sharpe.toFixed(2)
                    : '—'}
                </span>
                )
              </span>
              <span className="font-mono text-[11px] text-text-3">
                {bundle.holdoutSummary.note}
              </span>
            </div>
          )}
        </div>
      </AppendixDrawer>
    </div>
  );
}

function TradePathSparkline({
  trade,
  stopPct,
  targetPct,
}: {
  trade: EquityTradeRecord;
  stopPct: number | null;
  targetPct: number | null;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();
  const path = trade.pnl_path_pct;

  if (!path || path.length < 2) {
    const realized = trade.realized_pnl_pct ?? 0;
    const isPos = realized >= 0;
    return (
      <div className="space-y-2">
        <div className="border-y border-hairline py-3 flex flex-wrap items-center justify-between gap-4 font-mono text-[11px] tabular-nums">
          <span className="text-text-2">Entry 0.00% ({trade.entry_date})</span>
          <div className="flex-1 min-w-[120px] h-1.5 bg-bg-2 relative overflow-hidden">
            <div
              className="h-full"
              style={{
                width: `${Math.min(100, Math.max(8, Math.abs(realized) * 14))}%`,
                backgroundColor: isPos ? 'var(--mint)' : 'var(--alert)',
              }}
            />
          </div>
          <span className={isPos ? 'text-mint font-medium' : 'text-alert font-medium'}>
            Exit {fmtPct(trade.realized_pnl_pct, 2)} ({trade.exit_date ?? '—'})
          </span>
        </div>
        <p className="text-xs text-text-2 leading-relaxed">
          Bar-by-bar in-trade path (<span className="font-mono text-text">pnl_path_pct</span>) is
          not persisted for this snapshot; no intermediate path points are fabricated.
        </p>
      </div>
    );
  }

  const w = 560;
  const h = 152;
  const padL = 52;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const allVals = [...path, 0];
  if (stopPct != null) allVals.push(stopPct);
  if (targetPct != null) allVals.push(targetPct);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = Math.max(0.5, rawMax - rawMin);
  const lo = rawMin - span * 0.1;
  const hi = rawMax + span * 0.1;

  const toX = (i: number) => padL + (i / (path.length - 1)) * innerW;
  const toY = (v: number) => padT + ((hi - v) / (hi - lo)) * innerH;

  const lineD = path
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(v).toFixed(1)}`)
    .join(' ');
  const zeroY = toY(0);
  const lastVal = path[path.length - 1];
  const strokeColor = lastVal >= 0 ? 'var(--mint)' : 'var(--alert)';

  const peakVal = Math.max(...path);
  const troughVal = Math.min(...path);

  return (
    <div className="space-y-1.5">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block select-none overflow-visible"
        role="img"
        aria-label={`In-trade P&L path across ${path.length} bars ending at ${lastVal.toFixed(2)}%`}
        onMouseLeave={() => {
          setHoverIdx(null);
          hideTooltip();
        }}
      >
        {/* Y-axis min / zero / max ticks */}
        <line
          x1={padL}
          x2={w - padR}
          y1={zeroY}
          y2={zeroY}
          stroke="var(--hairline-strong)"
          strokeWidth={1}
        />
        <text
          x={padL - 8}
          y={zeroY + 4}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          0.0%
        </text>
        <text
          x={padL - 8}
          y={padT + 4}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          {hi >= 0 ? `+${hi.toFixed(1)}%` : `${hi.toFixed(1)}%`}
        </text>
        <text
          x={padL - 8}
          y={h - padB}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          {lo >= 0 ? `+${lo.toFixed(1)}%` : `${lo.toFixed(1)}%`}
        </text>

        {/* Stop dashed line when populated */}
        {stopPct != null && (
          <g>
            <line
              x1={padL}
              x2={w - padR}
              y1={toY(stopPct)}
              y2={toY(stopPct)}
              stroke="var(--alert)"
              strokeWidth={1.1}
              strokeDasharray="4 3"
            />
            <text
              x={w - padR}
              y={toY(stopPct) - 4}
              textAnchor="end"
              fontSize="10.5"
              fill="var(--alert)"
              fontFamily="var(--f-mono)"
            >
              Stop {fmtPct(stopPct, 1)}
            </text>
          </g>
        )}

        {/* Target dashed line when populated */}
        {targetPct != null && (
          <g>
            <line
              x1={padL}
              x2={w - padR}
              y1={toY(targetPct)}
              y2={toY(targetPct)}
              stroke="var(--mint)"
              strokeWidth={1.1}
              strokeDasharray="4 3"
            />
            <text
              x={w - padR}
              y={toY(targetPct) - 4}
              textAnchor="end"
              fontSize="10.5"
              fill="var(--mint)"
              fontFamily="var(--f-mono)"
            >
              Target {fmtPct(targetPct, 1)}
            </text>
          </g>
        )}

        {/* Path stroke */}
        <path
          d={lineD}
          fill="none"
          stroke={SERIES_PALETTE.strategy}
          strokeWidth={1.65}
        />

        {/* Hover crosshair & highlight dot */}
        {hoverIdx != null && path[hoverIdx] != null && (
          <g>
            <line
              x1={toX(hoverIdx)}
              x2={toX(hoverIdx)}
              y1={padT}
              y2={padT + innerH}
              stroke="var(--hairline-strong)"
              strokeDasharray="2 2"
            />
            <circle
              cx={toX(hoverIdx)}
              cy={toY(path[hoverIdx])}
              r={3.5}
              fill={SERIES_PALETTE.strategy}
              stroke="var(--surface)"
              strokeWidth={1.2}
            />
          </g>
        )}

        {/* Entry and exit square markers */}
        <rect
          x={toX(0) - 2.5}
          y={toY(path[0]) - 2.5}
          width={5}
          height={5}
          fill="var(--text)"
        />
        <rect
          x={toX(path.length - 1) - 3}
          y={toY(lastVal) - 3}
          width={6}
          height={6}
          fill={strokeColor}
        />

        {/* X-axis endpoints */}
        <text
          x={padL}
          y={h - 6}
          textAnchor="start"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          Bar 0 ({trade.entry_date})
        </text>
        <text
          x={w - padR}
          y={h - 6}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--text-3)"
          fontFamily="var(--f-mono)"
        >
          Bar {path.length - 1} ({trade.exit_date ?? 'Exit'})
        </text>

        {/* Interactive hover hit strips */}
        {path.map((val, i) => {
          const cx = toX(i);
          const stripW = path.length > 1 ? innerW / (path.length - 1) : innerW;
          const tip = {
            title: `Holding Bar ${i} of ${path.length - 1}`,
            subtitle: `${trade.ticker} · ${trade.entry_date} → ${trade.exit_date ?? 'Exit'}`,
            rows: [
              {
                label: 'Unrealized P&L',
                value: fmtPct(val, 2),
                tone: val >= 0 ? ('good' as const) : ('bad' as const),
              },
              { label: 'Peak MFE / Trough', value: `${fmtPct(peakVal, 2)} / ${fmtPct(troughVal, 2)}` },
            ],
            context:
              i === path.length - 1
                ? `Closed via ${trade.exit_reason ?? 'Exit'} at ${fmtPct(lastVal, 2)}.`
                : val >= 0
                  ? 'Position sitting in unrealized gain above entry fill.'
                  : 'Position experiencing unrealized heat beneath entry fill.',
          };
          return (
            <rect
              key={i}
              x={Math.max(padL, cx - stripW / 2)}
              y={padT}
              width={stripW}
              height={innerH}
              fill="transparent"
              onMouseEnter={(e) => {
                setHoverIdx(i);
                showTooltip(e, tip);
              }}
              onMouseMove={(e) => moveTooltip(e, tip)}
            />
          );
        })}
      </svg>

      <div className="flex flex-wrap justify-between gap-2 font-mono text-[10.5px] text-text-3 tabular-nums">
        <span>Peak path excursion: {fmtPct(peakVal, 2)}</span>
        <span>Deepest path dip: {fmtPct(troughVal, 2)}</span>
        <span>Final close: {fmtPct(lastVal, 2)}</span>
      </div>
      <EditorialHoverTooltip tooltip={tooltip} />
    </div>
  );
}

function TradeFigure({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'neutral' | 'mint' | 'alert';
}) {
  const color =
    tone === 'mint' ? 'text-mint' : tone === 'alert' ? 'text-alert' : 'text-text';
  return (
    <div>
      <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">{label}</div>
      <div className={`font-mono text-base font-medium tabular-nums mt-0.5 ${color}`}>{value}</div>
      <div className="font-mono text-[11px] text-text-2 mt-0.5 tabular-nums">{sub}</div>
    </div>
  );
}

function HashRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[10px] uppercase tracking-[0.05em] text-text-3">{label}</dt>
      <dd className="text-[11px] text-text break-all">{value}</dd>
    </div>
  );
}
