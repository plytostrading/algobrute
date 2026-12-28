'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ScatterChart,
  Scatter,
} from 'recharts';
import {
  AppendixDrawer,
  ChapterMasthead,
  ChapterSynthesisCard,
  EditorialAsymmetricSpread,
  EditorialBand,
  EditorialExhibit,
  EditorialFloatSpread,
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
} from '@/components/equity-report/EditorialPrimitives';
import {
  closedTradesByExit,
  computeCostWaterfall,
  computeExitReasons,
  computeFullRiskScorecard,
  computeSetupFunnel,
  computeTailRibbon,
  computeTotalTradeNotionalUsd,
  dailyReturns,
  exportFullTradesCsv,
  mulberry32,
  previewStopTarget,
  REGIME_PALETTE,
  SERIES_PALETTE,
  type DatedValue,
  type WhatIfResult,
} from '@/lib/equityReportAnalytics';
import {
  fmtNum,
  fmtPct,
  fmtUsd,
  renderChapter5Narrative,
} from '@/lib/speed1Prose';
import type {
  EquityReportBundle,
  EquityTradeRecord,
  ReportViewMode,
} from '@/types/equityReport';

export interface Chapter5TradeProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
  onWhatIfChange?: (summary: string) => void;
}

const LEDGER_PAGE_SIZE = 25;

type ExcursionView = 'mfe_mae' | 'leakage' | 'table';
type HoldingView = 'scatter' | 'histogram' | 'table';
type LedgerOutcomeFilter = 'all' | 'winners' | 'losers';
type LedgerSortKey =
  | 'entry_date'
  | 'exit_date'
  | 'holding_bars'
  | 'realized_pnl_pct'
  | 'realized_pnl'
  | 'mfe_pct'
  | 'mae_pct'
  | 'cost_bps'
  | 'regime_cell';

/** Deterministic FNV-1a 32-bit hash for seeding trade_id strip-plot jitter. */
function hashStringSeed(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function quantile(sorted: readonly number[], q: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function resolveDailyReturns(bundle: EquityReportBundle): DatedValue[] {
  if (bundle.dailyReturns && bundle.dailyReturns.length >= 2) {
    return bundle.dailyReturns
      .filter((d) => Number.isFinite(d.daily_return))
      .map((d) => ({ date: d.date, value: d.daily_return }));
  }
  return dailyReturns(bundle.chartData);
}

function computeTradeCostBps(t: EquityTradeRecord): number | null {
  const notional = Math.abs(t.quantity) * t.entry_price;
  if (!Number.isFinite(notional) || notional <= 0) return null;

  if (
    t.tier0_regulatory_usd != null &&
    Number.isFinite(t.tier0_regulatory_usd) &&
    t.tier1_spread_usd != null &&
    Number.isFinite(t.tier1_spread_usd) &&
    t.tier2_impact_usd != null &&
    Number.isFinite(t.tier2_impact_usd)
  ) {
    const borrow = t.borrow_cost_usd != null && Number.isFinite(t.borrow_cost_usd) ? t.borrow_cost_usd : 0;
    return ((t.tier0_regulatory_usd + t.tier1_spread_usd + t.tier2_impact_usd + borrow) / notional) * 1e4;
  }

  if (
    t.entry_fees_usd != null &&
    Number.isFinite(t.entry_fees_usd) &&
    t.exit_fees_usd != null &&
    Number.isFinite(t.exit_fees_usd)
  ) {
    return ((t.entry_fees_usd + t.exit_fees_usd) / notional) * 1e4;
  }

  return null;
}

function resolveTradeCell(t: EquityTradeRecord): string {
  const gc = t.entry_hierarchical_context?.global_context;
  if (gc) return `${gc.market_regime}.${gc.stress_level}`;
  const regimeName = REGIME_PALETTE[t.entry_regime]?.name ?? String(t.entry_regime);
  if (t.entry_stress && t.entry_stress.trim().length > 0) {
    const s = t.entry_stress.trim().toUpperCase();
    return s === regimeName ? regimeName : `${regimeName} · ${t.entry_stress}`;
  }
  return regimeName;
}

function describeWhatIfBias(bias: WhatIfResult['bias']): {
  label: string;
  detail: string;
} {
  if (bias === 'optimistic') {
    return {
      label: 'Optimistic bias (best case)',
      detail:
        'Best case. A stop can only look helpful here, because trades that touched it and recovered are invisible.',
    };
  }
  if (bias === 'conservative') {
    return {
      label: 'Conservative bias',
      detail: 'Conservative. Missed target touches that later reversed are not credited.',
    };
  }
  if (bias === 'unknown') {
    return {
      label: 'Direction of bias unknown',
      detail:
        'Direction of bias unknown: both intraday stop-outs and missed intraday target touches are unobserved.',
    };
  }
  return {
    label: 'Baseline (no clamp)',
    detail: 'No ex-post clamp active — displaying realized closed-trade P&L.',
  };
}

interface WaterfallBarRow {
  step: string;
  deltaUsd: number;
  range: [number, number];
  kind: 'total' | 'cost' | 'credit' | 'residual';
  pctOfGross: number | null;
}

interface SideBreakdownRow {
  side: 'Long' | 'Short';
  trades: number;
  sharePct: number;
  winRatePct: number | null;
  avgReturnPct: number | null;
  profitFactor: number | null;
  grossUsd: number | null;
  netUsd: number;
  disabledNote?: string;
}

export function Chapter5Trade({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
  onWhatIfChange,
}: Chapter5TradeProps) {
  const { scenario, setScenario, evidenceMode } = useEquityReportScenario();
  const isEvidence = viewMode === 'evidence' || evidenceMode;
  const narrative = useChapterNarrative(5, bundle);
  const navSlot = (id: string) => narrative.exhibits[id];

  const [waterfallTable, setWaterfallTable] = useState(false);
  const [excursionView, setExcursionView] = useState<ExcursionView>('mfe_mae');
  const [holdingView, setHoldingView] = useState<HoldingView>('scatter');
  const [funnelTable, setFunnelTable] = useState(false);
  const [exitTable, setExitTable] = useState(false);

  // Stop / Target sliders (0 means disabled/off); initialized & synced with ScenarioBar
  const [stopPctRaw, setStopPctRaw] = useState<number>(scenario.stopLossPct ?? 0);
  const [targetPctRaw, setTargetPctRaw] = useState<number>(scenario.targetPct ?? 0);
  const lastScenarioStopRef = useRef<number | null>(scenario.stopLossPct);
  const lastScenarioTargetRef = useRef<number | null>(scenario.targetPct);

  useEffect(() => {
    if (scenario.stopLossPct !== lastScenarioStopRef.current) {
      lastScenarioStopRef.current = scenario.stopLossPct;
      setStopPctRaw(scenario.stopLossPct ?? 0);
    }
    if (scenario.targetPct !== lastScenarioTargetRef.current) {
      lastScenarioTargetRef.current = scenario.targetPct;
      setTargetPctRaw(scenario.targetPct ?? 0);
    }
  }, [scenario.stopLossPct, scenario.targetPct]);

  // Ledger state
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerOutcome, setLedgerOutcome] = useState<LedgerOutcomeFilter>('all');
  const [ledgerSortKey, setLedgerSortKey] = useState<LedgerSortKey>('entry_date');
  const [ledgerSortDir, setLedgerSortDir] = useState<'asc' | 'desc'>('desc');
  const [ledgerPage, setLedgerPage] = useState<number>(1);
  const [csvExportStatus, setCsvExportStatus] = useState<string | null>(null);

  const stopPct = stopPctRaw > 0 ? stopPctRaw : null;
  const targetPct = targetPctRaw > 0 ? targetPctRaw : null;

  const p = bundle.passport;
  const closedTrades = useMemo(() => closedTradesByExit(bundle.trades), [bundle.trades]);
  const dailyRets = useMemo(() => resolveDailyReturns(bundle), [bundle]);
  const scorecard = useMemo(
    () =>
      computeFullRiskScorecard(
        dailyRets,
        bundle.chartData?.market_price_curve,
        bundle.trades,
      ),
    [dailyRets, bundle.chartData?.market_price_curve, bundle.trades],
  );
  const tailRibbon = useMemo(
    () => computeTailRibbon(dailyRets, bundle.trades),
    [dailyRets, bundle.trades],
  );
  const waterfall = useMemo(() => computeCostWaterfall(bundle.trades), [bundle.trades]);
  const totalNotionalUsd = useMemo(
    () => computeTotalTradeNotionalUsd(bundle.trades),
    [bundle.trades],
  );
  const funnel = useMemo(
    () =>
      computeSetupFunnel(
        bundle.setupAttribution,
        bundle.setupAttributionTotal,
        p?.cpcv_n_splits ?? 6,
        p?.cpcv_k_groups ?? 2,
        closedTrades.length,
      ),
    [bundle.setupAttribution, bundle.setupAttributionTotal, p, closedTrades.length],
  );
  const exitReasons = useMemo(() => computeExitReasons(bundle.trades), [bundle.trades]);
  const whatIf = useMemo(
    () => previewStopTarget(bundle.trades, stopPct, targetPct),
    [bundle.trades, stopPct, targetPct],
  );
  const legacyNarrative = useMemo(
    () => renderChapter5Narrative(bundle, waterfall, funnel),
    [bundle, waterfall, funnel],
  );

  // Reset ledger pagination cleanly when switching strategy/job or filter
  useEffect(() => {
    setLedgerPage(1);
    setCsvExportStatus(null);
  }, [bundle.summary.job_id, ledgerSearch, ledgerOutcome]);

  // Tier 1 spread distribution (bps per round trip)
  const tier1BpsStats = useMemo(() => {
    const vals: number[] = [];
    for (const t of closedTrades) {
      const notional = Math.abs(t.quantity) * t.entry_price;
      if (
        t.tier1_spread_usd != null &&
        Number.isFinite(t.tier1_spread_usd) &&
        Number.isFinite(notional) &&
        notional > 0
      ) {
        vals.push((1e4 * t.tier1_spread_usd) / notional);
      }
    }
    vals.sort((a, b) => a - b);
    return {
      n: vals.length,
      min: quantile(vals, 0),
      p25: quantile(vals, 0.25),
      median: quantile(vals, 0.5),
      p75: quantile(vals, 0.75),
      max: quantile(vals, 1),
    };
  }, [closedTrades]);

  // Build floating horizontal waterfall rows
  const { waterfallRows, showResidualWarning, totalFrictionUsd, feeDragPct, frictionBps } =
    useMemo(() => {
      if (!waterfall) {
        return {
          waterfallRows: [] as WaterfallBarRow[],
          showResidualWarning: false,
          totalFrictionUsd: 0,
          feeDragPct: null as number | null,
          frictionBps: null as number | null,
        };
      }

      const absGross = Math.abs(waterfall.grossUsd);
      const pct = (v: number) => (absGross > 1e-6 ? (v / absGross) * 100 : null);
      const hasResidual = Math.abs(waterfall.residualUsd) > 0.01 * waterfall.nUsed;

      const rows: WaterfallBarRow[] = [];
      let running = waterfall.grossUsd;

      rows.push({
        step: 'Gross P&L',
        deltaUsd: waterfall.grossUsd,
        range: [Math.min(0, waterfall.grossUsd), Math.max(0, waterfall.grossUsd)],
        kind: 'total',
        pctOfGross: 100,
      });

      const addCost = (step: string, cost: number) => {
        const next = running - cost;
        rows.push({
          step,
          deltaUsd: -cost,
          range: [Math.min(running, next), Math.max(running, next)],
          kind: 'cost',
          pctOfGross: pct(-cost),
        });
        running = next;
      };

      addCost('− Tier 0 Reg', waterfall.tier0Usd);
      addCost('− Tier 1 Spread', waterfall.tier1Usd);
      addCost('− Tier 2 Impact', waterfall.tier2Usd);
      addCost('− Borrow', waterfall.borrowUsd);

      const afterDiv = running + waterfall.dividendUsd;
      rows.push({
        step: '+ Dividend',
        deltaUsd: waterfall.dividendUsd,
        range: [Math.min(running, afterDiv), Math.max(running, afterDiv)],
        kind: 'credit',
        pctOfGross: pct(waterfall.dividendUsd),
      });
      running = afterDiv;

      if (hasResidual) {
        const next = running - waterfall.residualUsd;
        rows.push({
          step: 'Residual',
          deltaUsd: -waterfall.residualUsd,
          range: [Math.min(running, next), Math.max(running, next)],
          kind: 'residual',
          pctOfGross: pct(-waterfall.residualUsd),
        });
      }

      rows.push({
        step: 'Net Realized P&L',
        deltaUsd: waterfall.netUsd,
        range: [Math.min(0, waterfall.netUsd), Math.max(0, waterfall.netUsd)],
        kind: 'total',
        pctOfGross: pct(waterfall.netUsd),
      });

      const friction =
        waterfall.tier0Usd + waterfall.tier1Usd + waterfall.tier2Usd + waterfall.borrowUsd;
      const bps = totalNotionalUsd > 0 ? (friction / totalNotionalUsd) * 1e4 : null;

      return {
        waterfallRows: rows,
        showResidualWarning: hasResidual,
        totalFrictionUsd: friction,
        feeDragPct: absGross > 1e-6 ? (friction / absGross) * 100 : null,
        frictionBps: bps,
      };
    }, [waterfall, totalNotionalUsd]);

  // MAE vs MFE excursion scatter & capture efficiency
  const excursionStats = useMemo(() => {
    const points: Array<{
      tradeId: string;
      exitDate: string;
      ticker: string;
      maePct: number;
      absMaePct: number;
      mfePct: number;
      realizedPct: number;
      realizedUsd: number;
      givebackPct: number;
      isWin: boolean;
    }> = [];

    let sumWinRealized = 0;
    let sumWinMfe = 0;
    const givebacks: number[] = [];

    for (const t of closedTrades) {
      if (
        t.mfe_pct == null ||
        !Number.isFinite(t.mfe_pct) ||
        t.mae_pct == null ||
        !Number.isFinite(t.mae_pct)
      ) {
        continue;
      }
      const realizedPct =
        t.realized_pnl_pct != null && Number.isFinite(t.realized_pnl_pct)
          ? t.realized_pnl_pct
          : 0;
      const realizedUsd = t.realized_pnl ?? 0;
      const isWin = realizedUsd > 0;
      const givebackPct = t.mfe_pct - realizedPct;
      givebacks.push(givebackPct);

      if (isWin && t.mfe_pct > 0) {
        sumWinRealized += realizedPct;
        sumWinMfe += t.mfe_pct;
      }

      points.push({
        tradeId: t.trade_id,
        exitDate: t.exit_date ?? t.entry_date,
        ticker: t.ticker,
        maePct: t.mae_pct,
        absMaePct: Math.abs(t.mae_pct),
        mfePct: t.mfe_pct,
        realizedPct,
        realizedUsd,
        givebackPct,
        isWin,
      });
    }

    givebacks.sort((a, b) => a - b);
    const maxAxis = points.reduce(
      (acc, pt) => Math.max(acc, pt.absMaePct, pt.mfePct, Math.abs(pt.realizedPct)),
      1,
    );
    const diagMax = Number((Math.ceil(maxAxis * 1.08 * 10) / 10).toFixed(1));

    return {
      points,
      populatedCount: points.length,
      captureEfficiencyPct: sumWinMfe > 1e-6 ? (sumWinRealized / sumWinMfe) * 100 : null,
      medianGivebackPct: quantile(givebacks, 0.5),
      diagMax,
    };
  }, [closedTrades]);

  // Setup funnel bar data
  const funnelBars = useMemo(() => {
    const base = [
      { stage: 'Unique Setups', count: funnel.uniqueSetups, color: SERIES_PALETTE.strategy },
      { stage: 'TriggeredFilled', count: funnel.filled, color: '#009E73' },
      { stage: 'ExpiredUnfilled', count: funnel.expired, color: '#E69F00' },
    ];
    if (funnel.other > 0) {
      base.push({ stage: 'Other', count: funnel.other, color: '#CC79A7' });
    }
    return base;
  }, [funnel]);

  // Holding-bar strip/scatter plot & mirrored winners/losers histogram
  const {
    scatterPoints,
    distinctHoldingBars,
    isStripMode,
    scatterXDomain,
    holdingHistogram,
    histMaxCount,
  } = useMemo(() => {
    const holdingSet = new Set<number>();
    const valid = closedTrades.filter(
      (t) =>
        t.holding_bars != null &&
        Number.isFinite(t.holding_bars) &&
        t.realized_pnl_pct != null &&
        Number.isFinite(t.realized_pnl_pct),
    );
    for (const t of valid) {
      holdingSet.add(t.holding_bars!);
    }
    const distinct = Array.from(holdingSet).sort((a, b) => a - b);
    const strip = distinct.length <= 2;

    const points = valid.map((t) => {
      const rng = mulberry32(hashStringSeed(t.trade_id));
      const jitter = strip ? (rng() - 0.5) * 0.56 : 0;
      const retPct = t.realized_pnl_pct!;
      const clampedByStop = stopPct != null && retPct < -stopPct;
      const clampedByTarget = targetPct != null && retPct > targetPct;
      return {
        tradeId: t.trade_id,
        exitDate: t.exit_date ?? t.entry_date,
        holdingBars: t.holding_bars!,
        xPlot: Number((t.holding_bars! + jitter).toFixed(4)),
        returnPct: retPct,
        realizedPnl: t.realized_pnl ?? 0,
        regimeName: REGIME_PALETTE[t.entry_regime]?.name ?? String(t.entry_regime),
        exitReason: t.exit_reason ?? 'Unspecified',
        clamped: clampedByStop || clampedByTarget,
      };
    });

    const minH = distinct.length > 0 ? distinct[0] : 0;
    const maxH = distinct.length > 0 ? distinct[distinct.length - 1] : 5;
    const domain: [number, number] = strip
      ? [minH - 0.65, maxH + 0.65]
      : [Math.max(0, minH - 1), maxH + 1];

    // Mirrored winners vs losers histogram by holding-bar bucket
    const histRows: Array<{
      bucket: string;
      winners: number;
      losersNeg: number;
      losers: number;
      winRatePct: number | null;
      avgReturnPct: number | null;
    }> = [];

    if (distinct.length > 0) {
      if (distinct.length <= 12) {
        for (const h of distinct) {
          const subset = valid.filter((t) => t.holding_bars === h);
          const wins = subset.filter((t) => (t.realized_pnl ?? 0) > 0).length;
          const losses = subset.length - wins;
          const avgRet =
            subset.length > 0
              ? subset.reduce((s, t) => s + (t.realized_pnl_pct ?? 0), 0) / subset.length
              : null;
          histRows.push({
            bucket: `${h}b`,
            winners: wins,
            losersNeg: -losses,
            losers: losses,
            winRatePct: subset.length > 0 ? (wins / subset.length) * 100 : null,
            avgReturnPct: avgRet,
          });
        }
      } else {
        const nBins = 8;
        const binW = Math.max(1, Math.ceil((maxH - minH + 1) / nBins));
        for (let start = minH; start <= maxH; start += binW) {
          const end = start + binW - 1;
          const subset = valid.filter(
            (t) => t.holding_bars! >= start && t.holding_bars! <= end,
          );
          if (subset.length === 0) continue;
          const wins = subset.filter((t) => (t.realized_pnl ?? 0) > 0).length;
          const losses = subset.length - wins;
          const avgRet =
            subset.reduce((s, t) => s + (t.realized_pnl_pct ?? 0), 0) / subset.length;
          histRows.push({
            bucket: start === end ? `${start}b` : `${start}–${end}b`,
            winners: wins,
            losersNeg: -losses,
            losers: losses,
            winRatePct: (wins / subset.length) * 100,
            avgReturnPct: avgRet,
          });
        }
      }
    }

    const maxCnt = histRows.reduce(
      (m, r) => Math.max(m, r.winners, r.losers),
      1,
    );

    return {
      scatterPoints: points,
      distinctHoldingBars: distinct,
      isStripMode: strip,
      scatterXDomain: domain,
      holdingHistogram: histRows,
      histMaxCount: maxCnt,
    };
  }, [closedTrades, stopPct, targetPct]);

  // Long vs Short side breakdown
  const sideBreakdown = useMemo<SideBreakdownRow[]>(() => {
    const buildRow = (
      side: 'Long' | 'Short',
      subset: EquityTradeRecord[],
      disabledNote?: string,
    ): SideBreakdownRow => {
      const n = subset.length;
      if (n === 0) {
        return {
          side,
          trades: 0,
          sharePct: 0,
          winRatePct: null,
          avgReturnPct: null,
          profitFactor: null,
          grossUsd: null,
          netUsd: 0,
          disabledNote,
        };
      }
      const wins = subset.filter((t) => (t.realized_pnl ?? 0) > 0);
      const losses = subset.filter((t) => (t.realized_pnl ?? 0) <= 0);
      const winSum = wins.reduce((s, t) => s + (t.realized_pnl ?? 0), 0);
      const lossSumAbs = Math.abs(losses.reduce((s, t) => s + (t.realized_pnl ?? 0), 0));
      const pcts = subset
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null && Number.isFinite(v));
      const hasGross = subset.some(
        (t) => t.gross_pnl_usd != null && Number.isFinite(t.gross_pnl_usd),
      );
      return {
        side,
        trades: n,
        sharePct: closedTrades.length > 0 ? (n / closedTrades.length) * 100 : 0,
        winRatePct: (wins.length / n) * 100,
        avgReturnPct:
          pcts.length > 0 ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null,
        profitFactor: lossSumAbs > 1e-9 ? winSum / lossSumAbs : null,
        grossUsd: hasGross
          ? subset.reduce((s, t) => s + (t.gross_pnl_usd ?? 0), 0)
          : null,
        netUsd: subset.reduce((s, t) => s + (t.realized_pnl ?? 0), 0),
      };
    };

    const longs = closedTrades.filter(
      (t) => !t.side || t.side.toLowerCase() !== 'short',
    );
    const shorts = closedTrades.filter((t) => t.side?.toLowerCase() === 'short');

    return [
      buildRow('Long', longs),
      buildRow(
        'Short',
        shorts,
        shorts.length === 0
          ? 'Long-Only — Short side disabled pending historical borrow history'
          : undefined,
      ),
    ];
  }, [closedTrades]);

  // Enriched Ledger rows (searchable, filterable, sortable, 25/page)
  const ledgerBaseRows = useMemo(() => {
    let maxAbs = 1;
    const rows = closedTrades.map((t) => {
      const net = t.realized_pnl ?? 0;
      if (Math.abs(net) > maxAbs) maxAbs = Math.abs(net);
      return {
        trade: t,
        entryDate: t.entry_date,
        exitDate: t.exit_date ?? '',
        holdingBars: t.holding_bars ?? null,
        returnPct: t.realized_pnl_pct ?? null,
        netUsd: net,
        mfePct: t.mfe_pct ?? null,
        maePct: t.mae_pct ?? null,
        costBps: computeTradeCostBps(t),
        regimeCell: resolveTradeCell(t),
        exitReason: t.exit_reason ?? 'Unspecified',
      };
    });
    return { rows, maxAbsPnl: maxAbs };
  }, [closedTrades]);

  const filteredSortedLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    const filtered = ledgerBaseRows.rows.filter((row) => {
      if (ledgerOutcome === 'winners' && row.netUsd <= 0) return false;
      if (ledgerOutcome === 'losers' && row.netUsd > 0) return false;
      if (q.length > 0) {
        const hay = `${row.trade.ticker} ${row.exitReason} ${row.regimeCell} ${row.entryDate} ${row.exitDate} ${row.trade.trade_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = ledgerSortDir === 'asc' ? 1 : -1;
    const cmpNum = (a: number | null, b: number | null): number => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      return (a - b) * dir;
    };

    return [...filtered].sort((a, b) => {
      switch (ledgerSortKey) {
        case 'entry_date':
          return a.entryDate.localeCompare(b.entryDate) * dir;
        case 'exit_date':
          return a.exitDate.localeCompare(b.exitDate) * dir;
        case 'holding_bars':
          return cmpNum(a.holdingBars, b.holdingBars);
        case 'realized_pnl_pct':
          return cmpNum(a.returnPct, b.returnPct);
        case 'realized_pnl':
          return (a.netUsd - b.netUsd) * dir;
        case 'mfe_pct':
          return cmpNum(a.mfePct, b.mfePct);
        case 'mae_pct':
          return cmpNum(a.maePct, b.maePct);
        case 'cost_bps':
          return cmpNum(a.costBps, b.costBps);
        case 'regime_cell':
          return a.regimeCell.localeCompare(b.regimeCell) * dir;
      }
    });
  }, [ledgerBaseRows.rows, ledgerSearch, ledgerOutcome, ledgerSortKey, ledgerSortDir]);

  const totalLedgerPages = Math.max(
    1,
    Math.ceil(filteredSortedLedger.length / LEDGER_PAGE_SIZE),
  );
  const safeLedgerPage = Math.min(ledgerPage, totalLedgerPages);
  const pagedLedgerRows = useMemo(() => {
    const start = (safeLedgerPage - 1) * LEDGER_PAGE_SIZE;
    return filteredSortedLedger.slice(start, start + LEDGER_PAGE_SIZE);
  }, [filteredSortedLedger, safeLedgerPage]);

  const toggleLedgerSort = (key: LedgerSortKey) => {
    if (ledgerSortKey === key) {
      setLedgerSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setLedgerSortKey(key);
      setLedgerSortDir(key === 'entry_date' || key === 'exit_date' ? 'desc' : 'desc');
    }
    setLedgerPage(1);
  };

  const handleExportFullTradesCsv = () => {
    const csv = exportFullTradesCsv(bundle.trades);
    const filename = `${bundle.summary.strategy_id}_${bundle.summary.ticker}_full_trades.csv`;
    if (typeof window !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = filename;
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          if (typeof URL.revokeObjectURL === 'function') {
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      }
    }
    setCsvExportStatus(
      `Exported ${filename} (${bundle.trades.length} trades, ${csv.length.toLocaleString()} bytes)`,
    );
  };

  const baselineNetUsd = useMemo(
    () => closedTrades.reduce((acc, t) => acc + (t.realized_pnl ?? 0), 0),
    [closedTrades],
  );

  const emitWhatIfChange = (nextStopRaw: number, nextTargetRaw: number) => {
    if (!onWhatIfChange) return;
    const ns = nextStopRaw > 0 ? nextStopRaw : null;
    const nt = nextTargetRaw > 0 ? nextTargetRaw : null;
    if (ns == null && nt == null) {
      onWhatIfChange(
        `Reset ex-post stop/target preview to baseline realized P&L (${fmtUsd(baselineNetUsd, true)} across ${closedTrades.length} trades).`,
      );
      return;
    }
    const res = previewStopTarget(bundle.trades, ns, nt);
    const stopLabel = ns != null ? `Stop -${ns.toFixed(2)}%` : 'Stop off';
    const targetLabel = nt != null ? `Target +${nt.toFixed(2)}%` : 'Target off';
    onWhatIfChange(
      `${stopLabel} / ${targetLabel}: preview net ${fmtUsd(res.netUsd, true)} (Δ ${fmtUsd(res.deltaUsd, true)}, ${res.nStopped} stopped, ${res.nTargeted} targeted; ${res.bias} bias — Linear Ex-Post Preview, requires re-backtest).`,
    );
  };

  const handleStopChange = (val: number) => {
    setStopPctRaw(val);
    emitWhatIfChange(val, targetPctRaw);
  };

  const handleTargetChange = (val: number) => {
    setTargetPctRaw(val);
    emitWhatIfChange(stopPctRaw, val);
  };

  const handleResetWhatIf = () => {
    setStopPctRaw(0);
    setTargetPctRaw(0);
    if (scenario.stopLossPct != null || scenario.targetPct != null) {
      setScenario({ stopLossPct: null, targetPct: null });
    }
    emitWhatIfChange(0, 0);
  };

  const biasMeta = describeWhatIfBias(whatIf.bias);

  const headline = useMemo(() => {
    if (!waterfall) {
      return 'Itemized Tier 0–2 trade cost records are unavailable for this run.';
    }
    return `Tier 0–2 friction takes ${fmtUsd(totalFrictionUsd)}${feeDragPct != null ? ` (${feeDragPct.toFixed(1)}%)` : ''} out of ${fmtUsd(waterfall.grossUsd, true)} gross, leaving ${fmtUsd(waterfall.netUsd, true)} net.`;
  }, [feeDragPct, totalFrictionUsd, waterfall]);

  const missingExcursionPaths = useMemo(
    () =>
      closedTrades.every(
        (t) =>
          t.mfe_pct == null &&
          t.mae_pct == null &&
          (t.pnl_path_pct == null || t.pnl_path_pct.length === 0),
      ),
    [closedTrades],
  );

  const capitalScaleFactor = scenario.capitalUsd / 100_000;

  return (
    <div className="space-y-10" data-testid="chapter-5-trade">
      {/* Chapter Masthead with Watercolor Avatar & Multi-Paragraph Living Prose */}
      <ChapterMasthead
        chapterId={5}
        eyebrow="Chapter 05 · The Trade — Where is money made, lost, or left behind?"
        headline={headline}
        meta={
          waterfall
            ? `${waterfall.nUsed}/${waterfall.nTotal} costed trades · ${funnel.uniqueSetups} unique setups`
            : `${closedTrades.length} closed trades`
        }
        evidenceMode={isEvidence}
        evidenceStrip={
          waterfall ? (
            <>
              <span>gross={waterfall.grossUsd.toFixed(2)}</span>
              <span>tier0={waterfall.tier0Usd.toFixed(2)}</span>
              <span>tier1={waterfall.tier1Usd.toFixed(2)}</span>
              <span>tier2={waterfall.tier2Usd.toFixed(2)}</span>
              <span>residual={waterfall.residualUsd.toFixed(4)}</span>
              <span>fill_mode={bundle.receipt?.stress_fill_mode ?? 'standard'}</span>
            </>
          ) : undefined
        }
      >
        <p>
          Every strategy looks cleaner on paper than on a trade blotter. Across{' '}
          <LiveNum>{closedTrades.length}</LiveNum> closed trades on{' '}
          <span className="font-mono text-text">{bundle.summary.ticker}</span>, the raw pre-cost
          edge produced{' '}
          <LiveNum tone={(waterfall?.grossUsd ?? 0) >= 0 ? 'good' : 'bad'}>
            {waterfall ? fmtUsd(waterfall.grossUsd, true) : fmtUsd(baselineNetUsd, true)}
          </LiveNum>{' '}
          gross, while Tier 0–2 execution friction removed{' '}
          <LiveNum tone="warn">
            {waterfall ? fmtUsd(totalFrictionUsd) : '—'}
          </LiveNum>{' '}
          (
          <LiveNum>
            {frictionBps != null ? `${frictionBps.toFixed(1)} bps` : '—'}
          </LiveNum>{' '}
          round-trip drag on traded notional), leaving{' '}
          <LiveNum tone={baselineNetUsd >= 0 ? 'good' : 'bad'}>
            {fmtUsd(waterfall?.netUsd ?? baselineNetUsd, true)}
          </LiveNum>{' '}
          net at the <span className="font-mono text-text">$100K</span> discovery baseline
          {Math.abs(capitalScaleFactor - 1) > 1e-6 ? (
            <>
              {' '}
              (linearly{' '}
              <LiveNum>
                {fmtUsd((waterfall?.netUsd ?? baselineNetUsd) * capitalScaleFactor, true)}
              </LiveNum>{' '}
              pre-impact at the active{' '}
              <LiveNum>{fmtUsd(scenario.capitalUsd)}</LiveNum> scenario tier).
            </>
          ) : (
            '.'
          )}
        </p>
        <p>
          Per-trade{' '}
          <GlossaryTerm
            termKey="expectancy"
            liveValue={
              scorecard.expectancyPct != null ? fmtPct(scorecard.expectancyPct, 2) : '—'
            }
          />{' '}
          averages{' '}
          <LiveNum tone={(scorecard.expectancyPct ?? 0) > 0 ? 'good' : 'bad'}>
            {scorecard.expectancyPct != null ? fmtPct(scorecard.expectancyPct, 2) : '—'}
          </LiveNum>{' '}
          with a{' '}
          <GlossaryTerm
            termKey="profit_factor"
            liveValue={
              scorecard.profitFactor != null ? scorecard.profitFactor.toFixed(2) : '—'
            }
          />{' '}
          of{' '}
          <LiveNum>
            {scorecard.profitFactor != null ? `${scorecard.profitFactor.toFixed(2)}×` : '—'}
          </LiveNum>{' '}
          across{' '}
          <LiveNum>
            {exitReasons.length} exit {exitReasons.length === 1 ? 'category' : 'categories'}
          </LiveNum>
          .{' '}
          {excursionStats.populatedCount > 0 ? (
            <>
              Intraday path tracking across{' '}
              <LiveNum>{excursionStats.populatedCount}</LiveNum> populated fills shows average{' '}
              <GlossaryTerm
                termKey="mfe"
                liveValue={
                  tailRibbon.avgMfePct != null ? fmtPct(tailRibbon.avgMfePct, 2) : '—'
                }
              />{' '}
              of{' '}
              <LiveNum tone="good">
                {tailRibbon.avgMfePct != null ? fmtPct(tailRibbon.avgMfePct, 2) : '—'}
              </LiveNum>{' '}
              against average{' '}
              <GlossaryTerm
                termKey="mae"
                liveValue={
                  tailRibbon.avgMaePct != null ? fmtPct(tailRibbon.avgMaePct, 2) : '—'
                }
              />{' '}
              of{' '}
              <LiveNum tone="bad">
                {tailRibbon.avgMaePct != null ? fmtPct(tailRibbon.avgMaePct, 2) : '—'}
              </LiveNum>
              , with winning trades capturing{' '}
              <LiveNum>
                {excursionStats.captureEfficiencyPct != null
                  ? `${excursionStats.captureEfficiencyPct.toFixed(1)}%`
                  : '—'}
              </LiveNum>{' '}
              of their peak favorable excursion.
            </>
          ) : (
            <>
              Intraday{' '}
              <GlossaryTerm termKey="mae" liveValue="null in fixture" /> and{' '}
              <GlossaryTerm termKey="mfe" liveValue="null in fixture" /> are currently unpopulated
              on these closed trades, so excursion heat and unrealized peak giveback cannot be
              measured without re-running path telemetry.
            </>
          )}
        </p>
        {isEvidence && <p className="text-xs text-text-3">{legacyNarrative}</p>}
      </ChapterMasthead>

      {/* Exhibit 1: 3-col Ledger Summary beside 9-col Gross-to-Net Cost Waterfall */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch5_cost_bridge')?.setup ?? ''} />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <aside className="lg:col-span-3 border-t border-hairline pt-5 space-y-5">
          <h3 className="font-display text-[22px] leading-[1.25] font-normal tracking-[-0.012em] text-text">
            Accounting integrity
          </h3>

          {waterfall ? (
            <div className="space-y-4">
              <div className="border-b border-hairline pb-4 space-y-1">
                <StatusWord tone={showResidualWarning ? 'bad' : 'good'}>
                  {showResidualWarning ? 'Residual above tolerance' : 'Reconciles to the cent'}
                </StatusWord>
                <p className="font-mono text-[11px] tabular-nums text-text-2">
                  Coverage {waterfall.nUsed}/{waterfall.nTotal} trades · residual{' '}
                  {fmtUsd(waterfall.residualUsd, true)}
                </p>
              </div>

              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  Tier 1 Spread Distribution (bps)
                </div>
                {tier1BpsStats.n > 0 ? (
                  <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums text-text">
                    <div>
                      <span className="block text-[10px] text-text-2">Min</span>
                      {fmtNum(tier1BpsStats.min, 1)}
                    </div>
                    <div>
                      <span className="block text-[10px] text-text-2">Median</span>
                      {fmtNum(tier1BpsStats.median, 1)}
                    </div>
                    <div>
                      <span className="block text-[10px] text-text-2">Max</span>
                      {fmtNum(tier1BpsStats.max, 1)}
                    </div>
                  </div>
                ) : (
                  <div className="font-mono text-xs text-text-2">—</div>
                )}
              </div>

              {bundle.receipt?.stress_fill_mode && (
                <div className="border-t border-hairline pt-4">
                  <EditorialNote
                    label={`Fill mode (${bundle.receipt.stress_fill_mode}):`}
                    tone="warn"
                  >
                    {bundle.receipt.stress_fill_mode_note ||
                      'Stress fill diagnostic active because equities_pit.parquet omits transactions counts.'}
                  </EditorialNote>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-text-2">
              No Tier 0–2 itemized cost records available.
            </p>
          )}
        </aside>

        <EditorialExhibit
          id="er-exhibit-ch5_cost_bridge"
          className="lg:col-span-9"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Gross-to-Net Profit &amp; Loss (P&amp;L) Bridge Across Execution Cost Tiers</span>
              <GlossaryTerm termKey="tier0_regulatory" iconOnly />
              <GlossaryTerm termKey="tier1_spread" iconOnly />
              <GlossaryTerm termKey="tier2_impact" iconOnly />
            </span>
          }
          subtitle="Gross Profit − Tier 0 Regulatory − Tier 1 Bid-Ask Spread − Tier 2 Market Impact − Borrow + Dividend = Net Profit & Loss (P&L)."
          actions={
            <>
              <ToggleTextButton
                active={waterfallTable}
                onClick={() => setWaterfallTable((v) => !v)}
              >
                {waterfallTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
              <LensLink
                lensId="ch5.cost_waterfall"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            waterfall ? (
              <>
                n = {waterfall.nUsed}/{waterfall.nTotal} closed trades with complete Tier 0–2
                fields. Residual = {fmtUsd(waterfall.residualUsd, true)} (threshold ±
                {fmtUsd(0.01 * waterfall.nUsed)}). Exact accounting sum — confidence interval not
                applicable.
              </>
            ) : undefined
          }
        >
          {!waterfall ? (
            <p className="py-10 text-center text-xs text-text-2">
              Cost waterfall unavailable — closed trades lack Tier 0–2 breakdown columns.
            </p>
          ) : waterfallTable ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 text-left font-normal">Ledger Line</th>
                    <th className="py-2 px-3 text-right font-normal">Amount (USD)</th>
                    <th className="py-2 pl-3 text-right font-normal">% of Gross</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {waterfallRows.map((row) => (
                    <tr key={row.step}>
                      <td className="py-2 pr-3 font-medium text-text">{row.step}</td>
                      <td
                        className={`py-2 px-3 text-right font-semibold ${
                          row.kind === 'cost'
                            ? 'text-alert'
                            : row.kind === 'credit'
                              ? 'text-mint'
                              : row.deltaUsd >= 0
                                ? 'text-mint'
                                : 'text-alert'
                        }`}
                      >
                        {fmtUsd(row.deltaUsd, true)}
                      </td>
                      <td className="py-2 pl-3 text-right text-text-2">
                        {row.pctOfGross != null ? fmtPct(row.pctOfGross, 1) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="h-[290px] w-full">
                <ResponsiveContainer width="100%" height={290}>
                  <BarChart
                    layout="vertical"
                    data={waterfallRows}
                    margin={{ top: 8, right: 24, left: 26, bottom: 26 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `$${Math.round(v)}`}
                      label={{
                        value: 'Cumulative Ledger Balance (USD)',
                        position: 'insideBottom',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="step"
                      width={118}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Cost Tier / Step',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -16,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <ReferenceLine x={0} stroke="var(--text-2)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(_val: unknown, _name: string, item) => {
                        const r = item?.payload as WaterfallBarRow | undefined;
                        if (!r) return ['—', 'Amount'];
                        return [
                          `${fmtUsd(r.deltaUsd, true)}${r.pctOfGross != null ? ` (${fmtPct(r.pctOfGross, 1)} of gross)` : ''}`,
                          r.step,
                        ];
                      }}
                    />
                    <Bar dataKey="range" barSize={20} isAnimationActive={false} radius={[2, 2, 2, 2]}>
                      {waterfallRows.map((row) => (
                        <Cell
                          key={row.step}
                          fill={
                            row.kind === 'total'
                              ? SERIES_PALETTE.strategy
                              : row.kind === 'cost'
                                ? '#D55E00'
                                : row.kind === 'credit'
                                  ? '#009E73'
                                  : '#E69F00'
                          }
                          fillOpacity={0.88}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-px bg-hairline border-y border-hairline font-mono text-[11px] tabular-nums">
                {waterfallRows.map((row) => (
                  <div key={row.step} className="bg-surface px-3 py-2.5">
                    <div className="text-[10px] uppercase text-text-2 truncate">{row.step}</div>
                    <div
                      className={`mt-1 font-medium ${
                        row.kind === 'cost' && row.deltaUsd < 0
                          ? 'text-alert'
                          : row.kind === 'total' && row.deltaUsd >= 0
                            ? 'text-mint'
                            : 'text-text'
                      }`}
                    >
                      {fmtUsd(row.deltaUsd, true)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </EditorialExhibit>
      </div>

        {navSlot('ch5_cost_bridge') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch5_cost_bridge')!.reading}
            crossReference={navSlot('ch5_cost_bridge')!.cross_reference}
            collateralLinks={navSlot('ch5_cost_bridge')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 2: MAE vs MFE Excursion Scatter & Edge-Leakage Plot */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch5_mae_mfe')?.setup ?? ''} />

        <EditorialExhibit
          id="er-exhibit-ch5_mae_mfe"
          title={
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
              <span>Maximum Adverse Excursion (MAE) vs. Maximum Favorable Excursion (MFE) Scatter</span>
              <GlossaryTerm termKey="mae" iconOnly />
              <GlossaryTerm termKey="mfe" iconOnly />
            </span>
          }
        subtitle="Inspects unrealized mid-trade dip (MAE) vs. peak unrealized gain (MFE) and compares realized returns against the 100% capture diagonal (Realized = MFE)."
        actions={
          excursionStats.populatedCount > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={excursionView === 'mfe_mae'}
                onClick={() => setExcursionView('mfe_mae')}
              >
                MFE vs. |MAE|
              </ToggleTextButton>
              <ToggleTextButton
                active={excursionView === 'leakage'}
                onClick={() => setExcursionView('leakage')}
              >
                Realized vs. MFE
              </ToggleTextButton>
              <ToggleTextButton
                active={excursionView === 'table'}
                onClick={() => setExcursionView('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          ) : (
            <StatusWord tone="muted">Telemetry unavailable in fixture</StatusWord>
          )
        }
        footnote={
          excursionStats.populatedCount > 0
            ? `n = ${excursionStats.populatedCount}/${closedTrades.length} closed trades with populated mfe_pct and mae_pct. Points on the diagonal realized = MFE exited at the exact peak.`
            : `0/${closedTrades.length} closed trades contain mfe_pct / mae_pct values in this snapshot. No points are synthesized; see Technical Appendix for schema details.`
        }
      >
        {excursionStats.populatedCount === 0 ? (
          <div className="border-y border-hairline py-8 px-4 space-y-2 text-center">
            <p className="font-display text-lg text-text">
              Intraday excursion telemetry is not present in this trade ledger.
            </p>
            <p className="text-xs leading-relaxed text-text-2 max-w-[60ch] mx-auto">
              All <span className="font-mono text-text">{closedTrades.length}</span> closed fills
              record <code className="font-mono text-text">mfe_pct = null</code> and{' '}
              <code className="font-mono text-text">mae_pct = null</code>. When the engine
              populates bar-by-bar excursion tracking, this scatter plots unrealized drawdown heat
              against peak gain and measures winner capture efficiency automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
              <div className="bg-surface px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-text-2 inline-flex items-baseline gap-1">
                  <span>Average MFE</span>
                  <GlossaryTerm termKey="mfe" iconOnly />
                </div>
                <div className="mt-1 text-sm font-medium text-mint">
                  {tailRibbon.avgMfePct != null ? fmtPct(tailRibbon.avgMfePct, 2) : '—'}
                </div>
              </div>
              <div className="bg-surface px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-text-2 inline-flex items-baseline gap-1">
                  <span>Average MAE</span>
                  <GlossaryTerm termKey="mae" iconOnly />
                </div>
                <div className="mt-1 text-sm font-medium text-alert">
                  {tailRibbon.avgMaePct != null ? fmtPct(tailRibbon.avgMaePct, 2) : '—'}
                </div>
              </div>
              <div className="bg-surface px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Winner Capture Efficiency</div>
                <div className="mt-1 text-sm font-medium text-text">
                  {excursionStats.captureEfficiencyPct != null
                    ? `${excursionStats.captureEfficiencyPct.toFixed(1)}%`
                    : '—'}
                </div>
              </div>
              <div className="bg-surface px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Median Giveback (MFE − Net)</div>
                <div className="mt-1 text-sm font-medium text-warn">
                  {excursionStats.medianGivebackPct != null
                    ? `${excursionStats.medianGivebackPct.toFixed(2)}%`
                    : '—'}
                </div>
              </div>
            </div>

            {excursionView === 'table' ? (
              <div className="max-h-[280px] overflow-auto">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead className="sticky top-0 bg-bg">
                    <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 text-left font-normal">Exit Date</th>
                      <th className="py-2 px-3 text-right font-normal">
                        MAE % <GlossaryTerm termKey="mae" iconOnly />
                      </th>
                      <th className="py-2 px-3 text-right font-normal">
                        MFE % <GlossaryTerm termKey="mfe" iconOnly />
                      </th>
                      <th className="py-2 px-3 text-right font-normal">Realized %</th>
                      <th className="py-2 pl-3 text-right font-normal">Giveback %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {excursionStats.points.map((pt) => (
                      <tr key={pt.tradeId}>
                        <td className="py-1.5 pr-3 text-text">{pt.exitDate}</td>
                        <td className="py-1.5 px-3 text-right text-alert">
                          {fmtPct(pt.maePct, 2)}
                        </td>
                        <td className="py-1.5 px-3 text-right text-mint">
                          {fmtPct(pt.mfePct, 2)}
                        </td>
                        <td
                          className={`py-1.5 px-3 text-right font-medium ${
                            pt.isWin ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {fmtPct(pt.realizedPct, 2)}
                        </td>
                        <td className="py-1.5 pl-3 text-right text-text-2">
                          {pt.givebackPct.toFixed(2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height={280}>
                  <ScatterChart margin={{ top: 14, right: 24, left: 16, bottom: 28 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      dataKey={excursionView === 'mfe_mae' ? 'absMaePct' : 'mfePct'}
                      domain={[0, excursionStats.diagMax]}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                      label={{
                        value:
                          excursionView === 'mfe_mae'
                            ? 'Maximum Adverse Excursion |MAE| (%)'
                            : 'Maximum Favorable Excursion MFE (%)',
                        position: 'insideBottom',
                        offset: -18,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="number"
                      dataKey={excursionView === 'mfe_mae' ? 'mfePct' : 'realizedPct'}
                      domain={
                        excursionView === 'mfe_mae'
                          ? [0, excursionStats.diagMax]
                          : ['auto', excursionStats.diagMax]
                      }
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                      label={{
                        value:
                          excursionView === 'mfe_mae'
                            ? 'Maximum Favorable Excursion MFE (%)'
                            : 'Realized Trade Return (%)',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -4,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    {excursionView === 'leakage' && (
                      <ReferenceLine y={0} stroke="var(--text-2)" />
                    )}
                    <ReferenceLine
                      segment={[
                        { x: 0, y: 0 },
                        { x: excursionStats.diagMax, y: excursionStats.diagMax },
                      ]}
                      stroke="var(--text-2)"
                      strokeDasharray="4 4"
                      label={{
                        value:
                          excursionView === 'mfe_mae'
                            ? 'MFE = |MAE| (1:1)'
                            : 'Realized = MFE (100% capture)',
                        position: 'insideTopRight',
                        fill: 'var(--text-2)',
                        fontSize: 10,
                      }}
                    />
                    <Tooltip
                      cursor={{ strokeDasharray: '3 3' }}
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(_val: unknown, _name: string, item) => {
                        const pt = item?.payload as
                          | (typeof excursionStats.points)[number]
                          | undefined;
                        if (!pt) return ['—', 'Trade'];
                        return [
                          `Realized ${fmtPct(pt.realizedPct, 2)} · MFE ${fmtPct(pt.mfePct, 2)} · MAE ${fmtPct(pt.maePct, 2)}`,
                          pt.exitDate,
                        ];
                      }}
                    />
                    <Scatter
                      name="Closed Trades"
                      data={excursionStats.points}
                      isAnimationActive={false}
                    >
                      {excursionStats.points.map((pt) => (
                        <Cell
                          key={pt.tradeId}
                          fill={pt.isWin ? '#009E73' : '#D55E00'}
                          fillOpacity={0.82}
                        />
                      ))}
                    </Scatter>
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}
        </EditorialExhibit>

        {navSlot('ch5_mae_mfe') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch5_mae_mfe')!.reading}
            crossReference={navSlot('ch5_mae_mfe')!.cross_reference}
            collateralLinks={navSlot('ch5_mae_mfe')!.collateralLinks}
          />
        )}
      </div>

      {/* Exhibit 3 + Exhibit 4 Row: Asymmetric Holding-Period Anatomy (58%) + Ex-Post Stop/Target Preview (42%) */}
      <EditorialAsymmetricSpread
        ratio="58/42"
        primary={
          <div className="space-y-4">
            <ExhibitNarrativeSetup text={navSlot('ch5_holding_period')?.setup ?? ''} />
          <EditorialExhibit
            id="er-exhibit-ch5_holding_period"
            title="Holding-period anatomy: returns and winners vs. losers"
          subtitle={
            holdingView === 'histogram'
              ? 'Mirrored holding-period histogram: winners (+count above 0) vs. losers (−count below 0).'
              : isStripMode
                ? 'Seeded strip plot (≤ 2 distinct holding-bar values) overlaid with active preview clamps.'
                : 'Scatter of realized return % vs. holding bars overlaid with active preview clamps.'
          }
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <ToggleTextButton
                active={holdingView === 'scatter'}
                onClick={() => setHoldingView('scatter')}
              >
                Return vs. Hold
              </ToggleTextButton>
              <ToggleTextButton
                active={holdingView === 'histogram'}
                onClick={() => setHoldingView('histogram')}
              >
                Winners vs. Losers
              </ToggleTextButton>
              <ToggleTextButton
                active={holdingView === 'table'}
                onClick={() => setHoldingView('table')}
              >
                Table
              </ToggleTextButton>
            </div>
          }
          footnote={
            <>
              n = {scatterPoints.length} closed trades (distinct holding horizons:{' '}
              {distinctHoldingBars.length > 0 ? distinctHoldingBars.join(', ') : '—'} bars).
              Individual trade outcomes — distribution dispersion shown directly rather than a
              parametric interval.
            </>
          }
        >
          {scatterPoints.length === 0 ? (
            <p className="py-10 text-center text-xs text-text-2">
              No closed trades with holding-bar and percentage return fields available.
            </p>
          ) : holdingView === 'table' ? (
            <div className="max-h-[290px] overflow-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-bg">
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-2.5 text-left font-normal">Exit Date</th>
                    <th className="py-2 px-2.5 text-right font-normal">Hold (bars)</th>
                    <th className="py-2 px-2.5 text-right font-normal">Return %</th>
                    <th className="py-2 px-2.5 text-right font-normal">Net P&amp;L</th>
                    <th className="py-2 px-2.5 text-left font-normal">Regime</th>
                    <th className="py-2 pl-2.5 text-left font-normal">Exit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {scatterPoints.map((pt) => (
                    <tr key={pt.tradeId}>
                      <td className="py-1.5 pr-2.5 text-text">{pt.exitDate}</td>
                      <td className="py-1.5 px-2.5 text-right text-text-2">{pt.holdingBars}</td>
                      <td
                        className={`py-1.5 px-2.5 text-right font-semibold ${
                          pt.returnPct >= 0 ? 'text-mint' : 'text-alert'
                        }`}
                      >
                        {fmtPct(pt.returnPct, 2)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-text">
                        {fmtUsd(pt.realizedPnl, true)}
                      </td>
                      <td className="py-1.5 px-2.5 text-text-2">{pt.regimeName}</td>
                      <td className="py-1.5 pl-2.5 text-text-2">{pt.exitReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : holdingView === 'histogram' ? (
            <div className="h-[275px] w-full">
              <ResponsiveContainer width="100%" height={275}>
                <BarChart
                  data={holdingHistogram}
                  stackOffset="sign"
                  margin={{ top: 14, right: 20, left: 16, bottom: 28 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    dataKey="bucket"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Holding Period Bucket (bars)',
                      position: 'insideBottom',
                      offset: -18,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    domain={[-histMaxCount - 1, histMaxCount + 1]}
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => String(Math.abs(v))}
                    label={{
                      value: '← Losers | Winners → (trades)',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <ReferenceLine y={0} stroke="var(--text)" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                    }}
                    formatter={(val: number, name: string, item) => {
                      const row = item?.payload as (typeof holdingHistogram)[number] | undefined;
                      const label = name === 'winners' ? 'Winners' : 'Losers';
                      const extra =
                        row && name === 'winners' && row.winRatePct != null
                          ? ` (${row.winRatePct.toFixed(0)}% win rate · avg ${fmtPct(row.avgReturnPct, 2)})`
                          : '';
                      return [`${Math.abs(val)} trades${extra}`, label];
                    }}
                  />
                  <Bar
                    dataKey="winners"
                    name="winners"
                    stackId="mirror"
                    fill="#009E73"
                    fillOpacity={0.85}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="losersNeg"
                    name="losers"
                    stackId="mirror"
                    fill="#D55E00"
                    fillOpacity={0.85}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[275px] w-full">
              <ResponsiveContainer width="100%" height={275}>
                <ScatterChart margin={{ top: 14, right: 22, left: 16, bottom: 28 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    type="number"
                    dataKey="xPlot"
                    domain={scatterXDomain}
                    ticks={distinctHoldingBars}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: isStripMode
                        ? 'Holding Horizon (bars · trade_id-seeded jitter)'
                        : 'Holding Horizon (bars)',
                      position: 'insideBottom',
                      offset: -18,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="returnPct"
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                    label={{
                      value: 'Realized Trade Return (%)',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -4,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <ReferenceLine y={0} stroke="var(--text-2)" />
                  {stopPct != null && (
                    <ReferenceLine
                      y={-stopPct}
                      stroke="var(--alert)"
                      strokeDasharray="4 4"
                      label={{
                        value: `Stop -${stopPct.toFixed(2)}%`,
                        position: 'insideBottomRight',
                        fill: 'var(--alert)',
                        fontSize: 10,
                      }}
                    />
                  )}
                  {targetPct != null && (
                    <ReferenceLine
                      y={targetPct}
                      stroke="var(--mint)"
                      strokeDasharray="4 4"
                      label={{
                        value: `Target +${targetPct.toFixed(2)}%`,
                        position: 'insideTopRight',
                        fill: 'var(--mint)',
                        fontSize: 10,
                      }}
                    />
                  )}
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                    }}
                    formatter={(_val: unknown, _name: string, item) => {
                      const pt = item?.payload as (typeof scatterPoints)[number] | undefined;
                      if (!pt) return ['—', 'Trade'];
                      return [
                        `${fmtPct(pt.returnPct, 2)} (${fmtUsd(pt.realizedPnl, true)}) · ${pt.holdingBars}b · ${pt.regimeName}`,
                        pt.exitDate,
                      ];
                    }}
                  />
                  <Scatter name="Closed Trades" data={scatterPoints} isAnimationActive={false}>
                    {scatterPoints.map((pt) => (
                      <Cell
                        key={pt.tradeId}
                        fill={pt.returnPct >= 0 ? SERIES_PALETTE.strategy : '#D55E00'}
                        fillOpacity={pt.clamped ? 0.35 : 0.85}
                        stroke={pt.clamped ? 'var(--text)' : 'none'}
                        strokeWidth={pt.clamped ? 1 : 0}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
          </EditorialExhibit>
          {navSlot('ch5_holding_period') && (
            <ExhibitNarrativeReading
              reading={navSlot('ch5_holding_period')!.reading}
              crossReference={navSlot('ch5_holding_period')!.cross_reference}
              collateralLinks={navSlot('ch5_holding_period')!.collateralLinks}
            />
          )}
        </div>
        }
        secondary={
          <div className="space-y-4">
            <ExhibitNarrativeSetup text={navSlot('ch5_stop_target')?.setup ?? ''} />
          <EditorialExhibit
            id="er-exhibit-ch5_stop_target"
            title="Stop / Target sensitivity preview"
          subtitle="Linear Ex-Post Preview — requires re-backtest."
          actions={
            <>
              <StatusWord tone="bad">Linear Ex-Post Preview</StatusWord>
              <LensLink
                lensId="ch5.what_if"
                label="AMBER · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            missingExcursionPaths
              ? 'mfe_pct, mae_pct, and pnl_path_pct are null in these trade records — intraday path excursions are unobserved, so clamping final returns is only a linear ex-post preview and requires a full engine re-backtest.'
              : 'Linear ex-post clamp on final realized returns — requires a full engine re-backtest for causal path execution.'
          }
        >
          <div className="space-y-4">
            <div className="border-y border-hairline divide-y divide-hairline">
              <div className="py-3 space-y-1.5">
                <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                  <label htmlFor="ch5-stop-slider" className="text-text font-medium">
                    Ex-Post Stop-Loss Clamp (%)
                  </label>
                  <span className="text-text font-semibold">
                    {stopPct != null ? `−${stopPct.toFixed(2)}%` : 'Off'}
                  </span>
                </div>
                <input
                  id="ch5-stop-slider"
                  type="range"
                  min={0}
                  max={8}
                  step={0.25}
                  value={stopPctRaw}
                  onChange={(e) => handleStopChange(Number(e.target.value))}
                  aria-label="Ex-post stop-loss percentage"
                  className="w-full accent-[#D55E00]"
                />
                <div className="flex justify-between font-mono text-[10px] text-text-2">
                  <span>Off (0%)</span>
                  <span>−4.0%</span>
                  <span>−8.0%</span>
                </div>
              </div>

              <div className="py-3 space-y-1.5">
                <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                  <label htmlFor="ch5-target-slider" className="text-text font-medium">
                    Ex-Post Profit Target Clamp (%)
                  </label>
                  <span className="text-text font-semibold">
                    {targetPct != null ? `+${targetPct.toFixed(2)}%` : 'Off'}
                  </span>
                </div>
                <input
                  id="ch5-target-slider"
                  type="range"
                  min={0}
                  max={10}
                  step={0.25}
                  value={targetPctRaw}
                  onChange={(e) => handleTargetChange(Number(e.target.value))}
                  aria-label="Ex-post profit target percentage"
                  className="w-full accent-[#0072B2]"
                />
                <div className="flex justify-between font-mono text-[10px] text-text-2">
                  <span>Off (0%)</span>
                  <span>+5.0%</span>
                  <span>+10.0%</span>
                </div>
              </div>

              <div className="py-2.5 flex items-center justify-between font-mono text-[11px] text-text-2 tabular-nums">
                <span>
                  Clamped:{' '}
                  <span className="text-text">
                    {whatIf.nStopped} stopped · {whatIf.nTargeted} targeted
                  </span>{' '}
                  (of {closedTrades.length})
                </span>
                <button
                  type="button"
                  onClick={handleResetWhatIf}
                  disabled={stopPctRaw === 0 && targetPctRaw === 0}
                  className="font-mono text-[11px] text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text disabled:opacity-40 disabled:no-underline transition-colors"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-px bg-hairline border-b border-hairline font-mono tabular-nums">
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Baseline Net</div>
                <div className="mt-1 text-xs font-semibold text-text">
                  {fmtUsd(baselineNetUsd, true)}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Preview Net</div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    whatIf.netUsd >= 0 ? 'text-mint' : 'text-alert'
                  }`}
                >
                  {fmtUsd(whatIf.netUsd, true)}
                </div>
              </div>
              <div className="bg-surface px-3 py-2.5">
                <div className="text-[10px] uppercase text-text-2">Delta</div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    whatIf.deltaUsd > 0
                      ? 'text-mint'
                      : whatIf.deltaUsd < 0
                        ? 'text-alert'
                        : 'text-text-2'
                  }`}
                >
                  {fmtUsd(whatIf.deltaUsd, true)}
                </div>
              </div>
            </div>

            <div role="status">
              <EditorialNote
                label={`Bias disclosure (${biasMeta.label}):`}
                tone={whatIf.bias === 'none' ? 'neutral' : 'warn'}
              >
                {biasMeta.detail}
              </EditorialNote>
            </div>
          </div>
          </EditorialExhibit>
          {navSlot('ch5_stop_target') && (
            <ExhibitNarrativeReading
              reading={navSlot('ch5_stop_target')!.reading}
              crossReference={navSlot('ch5_stop_target')!.cross_reference}
              collateralLinks={navSlot('ch5_stop_target')!.collateralLinks}
            />
          )}
        </div>
        }
      />

      {/* Exhibit 5 & 6: 2-Column Setup Attribution Funnel + Exit Reason Breakdown */}
      <EditorialBand cols={2} gap="wide">
        <div className="space-y-4 min-w-0">
          <ExhibitNarrativeSetup text={navSlot('ch5_setup_funnel')?.setup ?? ''} />
          <EditorialExhibit
            id="er-exhibit-ch5_setup_funnel"
            title="Setup-to-fill attribution funnel (deduplicated)"
          subtitle={`Filtered to folds ≤ ${Math.max(0, (p?.cpcv_n_splits ?? 6) - (p?.cpcv_k_groups ?? 2))} and deduplicated by (symbol, session date).`}
          actions={
            <>
              <ToggleTextButton active={funnelTable} onClick={() => setFunnelTable((v) => !v)}>
                {funnelTable ? 'View as chart' : 'View as table'}
              </ToggleTextButton>
              <LensLink
                lensId="ch5.setup_funnel"
                label="YELLOW · T2"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            <>
              n = {funnel.uniqueSetups} unique setups from {funnel.rawRows}
              {funnel.totalAvailable != null ? `/${funnel.totalAvailable}` : ''} rows (exact
              counts; expiration reason not recorded). See Technical Appendix for CPCV dedupe rules.
            </>
          }
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5 border-y border-hairline py-2.5 font-mono text-[11px] tabular-nums text-text-2">
              <span>
                Raw rows:{' '}
                <span className="text-text">
                  {funnel.rawRows}
                  {funnel.totalAvailable != null
                    ? ` of ${funnel.totalAvailable}${funnel.rawRows < funnel.totalAvailable ? ' (capped)' : ''}`
                    : ''}
                </span>
              </span>
              <span>
                Unique setups: <span className="text-text">{funnel.uniqueSetups}</span>
              </span>
              <span>
                Filled ({funnel.filled}) vs Closed Trades ({closedTrades.length}):{' '}
                <StatusWord tone={funnel.matchesTradeCount ? 'good' : 'warn'}>
                  {funnel.matchesTradeCount ? 'Match' : 'Differs'}
                </StatusWord>
              </span>
              <span>
                State conflicts: <span className="text-text">{funnel.stateConflicts}</span>
              </span>
            </div>

            {funnel.uniqueSetups === 0 ? (
              <p className="py-8 text-center text-xs text-text-2">
                No setup attribution records attached to this run.
              </p>
            ) : funnelTable ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 text-left font-normal">Funnel Stage</th>
                      <th className="py-2 px-3 text-right font-normal">Unique Count</th>
                      <th className="py-2 pl-3 text-right font-normal">Share of Unique</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {funnelBars.map((row) => (
                      <tr key={row.stage}>
                        <td className="py-2 pr-3 text-text">{row.stage}</td>
                        <td className="py-2 px-3 text-right font-medium text-text">{row.count}</td>
                        <td className="py-2 pl-3 text-right text-text-2">
                          {funnel.uniqueSetups > 0
                            ? fmtPct((row.count / funnel.uniqueSetups) * 100, 1, false)
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart
                    layout="vertical"
                    data={funnelBars}
                    margin={{ top: 8, right: 24, left: 24, bottom: 24 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Deduplicated Setups (count)',
                        position: 'insideBottom',
                        offset: -15,
                        style: { fontSize: 10, fill: 'var(--text-2)' },
                      }}
                    />
                    <YAxis
                      type="category"
                      dataKey="stage"
                      width={116}
                      tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                      label={{
                        value: 'Stage',
                        angle: -90,
                        position: 'insideLeft',
                        offset: -14,
                        style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface)',
                        borderColor: 'var(--hairline-strong)',
                        fontSize: 11,
                      }}
                      formatter={(val: number) => [
                        `${val} (${funnel.uniqueSetups > 0 ? ((val / funnel.uniqueSetups) * 100).toFixed(1) : '0.0'}%)`,
                        'Unique Setups',
                      ]}
                    />
                    <Bar dataKey="count" barSize={22} isAnimationActive={false} radius={[0, 3, 3, 0]}>
                      {funnelBars.map((entry) => (
                        <Cell key={entry.stage} fill={entry.color} fillOpacity={0.85} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
          </EditorialExhibit>
          {navSlot('ch5_setup_funnel') && (
            <ExhibitNarrativeReading
              reading={navSlot('ch5_setup_funnel')!.reading}
              crossReference={navSlot('ch5_setup_funnel')!.cross_reference}
              collateralLinks={navSlot('ch5_setup_funnel')!.collateralLinks}
            />
          )}
        </div>

        <div className="space-y-4 min-w-0">
          <ExhibitNarrativeSetup text={navSlot('ch5_exit_reasons')?.setup ?? ''} />
          <EditorialExhibit
            id="er-exhibit-ch5_exit_reasons"
            title="How closed trades exit"
          subtitle="Exit mechanism counts and P&L contribution."
          actions={
            <>
              {exitReasons.length > 1 && (
                <ToggleTextButton active={exitTable} onClick={() => setExitTable((v) => !v)}>
                  {exitTable ? 'View as chart' : 'View as table'}
                </ToggleTextButton>
              )}
              <LensLink
                lensId="ch5.exit_reasons"
                label="GREEN · T1"
                lensOn={lensOn}
                onInspect={onInspectLens}
              />
            </>
          }
          footnote={
            exitReasons.length === 1 ? (
              <>
                n = {exitReasons[0].n} closed trades (single exit category; chart omitted per
                editorial standard).
              </>
            ) : exitReasons.length > 1 ? (
              <>
                n = {closedTrades.length} closed trades across {exitReasons.length} exit categories
                (exact counts; interval not applicable).
              </>
            ) : undefined
          }
        >
          {exitReasons.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-2">
              No closed trades with recorded exit reasons.
            </p>
          ) : exitReasons.length === 1 ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="font-display text-[26px] leading-[1.22] text-text">
                  All {exitReasons[0].n} trades exited on{' '}
                  <span className="font-mono text-xl">{exitReasons[0].reason}</span>.
                </p>
                <p className="text-xs leading-relaxed text-text-2">
                  Every closed trade in this discovery sample shared the same exit reason
                  {distinctHoldingBars.length === 1
                    ? ` (closing after ${distinctHoldingBars[0]} holding bars).`
                    : '.'}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-px bg-hairline border-y border-hairline font-mono tabular-nums">
                <div className="bg-surface px-3.5 py-3">
                  <div className="text-[10px] uppercase text-text-2">Net P&amp;L</div>
                  <div
                    className={`mt-1 text-base font-medium ${
                      exitReasons[0].netUsd >= 0 ? 'text-mint' : 'text-alert'
                    }`}
                  >
                    {fmtUsd(exitReasons[0].netUsd, true)}
                  </div>
                </div>
                <div className="bg-surface px-3.5 py-3">
                  <div className="text-[10px] uppercase text-text-2">Mean Return</div>
                  <div className="mt-1 text-base font-medium text-text">
                    {fmtPct(exitReasons[0].meanReturnPct, 2)}
                  </div>
                </div>
              </div>
            </div>
          ) : exitTable ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <th className="py-2 pr-3 text-left font-normal">Exit Reason</th>
                    <th className="py-2 px-3 text-right font-normal">Trades</th>
                    <th className="py-2 px-3 text-right font-normal">Mean Return %</th>
                    <th className="py-2 pl-3 text-right font-normal">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {exitReasons.map((r) => (
                    <tr key={r.reason}>
                      <td className="py-2 pr-3 text-text">{r.reason}</td>
                      <td className="py-2 px-3 text-right text-text">{r.n}</td>
                      <td className="py-2 px-3 text-right text-text-2">
                        {fmtPct(r.meanReturnPct, 2)}
                      </td>
                      <td
                        className={`py-2 pl-3 text-right font-semibold ${
                          r.netUsd >= 0 ? 'text-mint' : 'text-alert'
                        }`}
                      >
                        {fmtUsd(r.netUsd, true)}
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
                  layout="vertical"
                  data={exitReasons}
                  margin={{ top: 8, right: 20, left: 20, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline-strong)" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Closed Trades (count)',
                      position: 'insideBottom',
                      offset: -15,
                      style: { fontSize: 10, fill: 'var(--text-2)' },
                    }}
                  />
                  <YAxis
                    type="category"
                    dataKey="reason"
                    width={110}
                    tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                    label={{
                      value: 'Exit Reason',
                      angle: -90,
                      position: 'insideLeft',
                      offset: -12,
                      style: { fontSize: 10, fill: 'var(--text-2)', textAnchor: 'middle' },
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--hairline-strong)',
                      fontSize: 11,
                    }}
                    formatter={(val: number, _name, item) => {
                      const r = item?.payload as { netUsd?: number } | undefined;
                      return [`${val} trades (${fmtUsd(r?.netUsd, true)})`, 'Exit Reason'];
                    }}
                  />
                  <Bar
                    dataKey="n"
                    fill={SERIES_PALETTE.strategy}
                    barSize={20}
                    isAnimationActive={false}
                    radius={[0, 3, 3, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          </EditorialExhibit>
          {navSlot('ch5_exit_reasons') && (
            <ExhibitNarrativeReading
              reading={navSlot('ch5_exit_reasons')!.reading}
              crossReference={navSlot('ch5_exit_reasons')!.cross_reference}
              collateralLinks={navSlot('ch5_exit_reasons')!.collateralLinks}
            />
          )}
        </div>
      </EditorialBand>

      {/* Exhibit 7: Long vs Short Breakdown Table (Floated Text-Wrap Editorial Spread) */}
      <div className="space-y-4">
        <EditorialExhibit
          id="er-exhibit-ch5_long_short"
          title="Long vs. short directional breakdown"
          subtitle="Realized trade attribution split by position side."
        >
          <EditorialFloatSpread
            side="right"
            visualWidth={54}
            visual={
              <div className="er-table-scroll overflow-x-auto border-y border-hairline">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-hairline-strong font-mono text-[10px] uppercase tracking-[0.04em] text-text-2">
                      <th className="py-2 pr-3 text-left font-normal">Side</th>
                      <th className="py-2 px-3 text-right font-normal">Trades</th>
                      <th className="py-2 px-3 text-right font-normal">Share</th>
                      <th className="py-2 px-3 text-right font-normal">Win Rate</th>
                      <th className="py-2 px-3 text-right font-normal">Average Return</th>
                      <th className="py-2 px-3 text-right font-normal">
                        Profit Factor <GlossaryTerm termKey="profit_factor" iconOnly />
                      </th>
                      <th className="py-2 px-3 text-right font-normal">Gross P&amp;L</th>
                      <th className="py-2 pl-3 text-right font-normal">
                        Net P&amp;L <GlossaryTerm termKey="pnl" iconOnly />
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono tabular-nums">
                    {sideBreakdown.map((row) => (
                      <tr key={row.side}>
                        <td className="py-2.5 pr-3 font-medium text-text">
                          {row.side}
                          {row.disabledNote && (
                            <span className="block font-sans text-[11px] font-normal text-text-2 mt-0.5">
                              {row.disabledNote}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right text-text">{row.trades}</td>
                        <td className="py-2.5 px-3 text-right text-text-2">
                          {row.trades > 0 ? `${row.sharePct.toFixed(1)}%` : '0.0%'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-text">
                          {row.winRatePct != null ? `${row.winRatePct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-text-2">
                          {row.avgReturnPct != null ? fmtPct(row.avgReturnPct, 2) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-text-2">
                          {row.profitFactor != null ? `${row.profitFactor.toFixed(2)}×` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-text-2">
                          {row.grossUsd != null ? fmtUsd(row.grossUsd, true) : '—'}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-semibold ${
                            row.trades === 0
                              ? 'text-text-2'
                              : row.netUsd >= 0
                                ? 'text-mint'
                                : 'text-alert'
                          }`}
                        >
                          {row.trades > 0 ? fmtUsd(row.netUsd, true) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          >
            <div className="space-y-3 text-sm leading-relaxed text-text-2">
              {navSlot('ch5_long_short')?.setup && <p>{navSlot('ch5_long_short')!.setup}</p>}
              {navSlot('ch5_long_short')?.reading && <p>{navSlot('ch5_long_short')!.reading}</p>}
              {navSlot('ch5_long_short')?.cross_reference && (
                <p className="text-xs text-text-3">{navSlot('ch5_long_short')!.cross_reference}</p>
              )}
            </div>
          </EditorialFloatSpread>
        </EditorialExhibit>
      </div>

      {/* Exhibit 8: Full Paginated, Searchable, Sortable Executed Trade Ledger */}
      <div className="space-y-4">
        <ExhibitNarrativeSetup text={navSlot('ch5_trade_ledger')?.setup ?? ''} />
        <EditorialExhibit
          id="er-exhibit-ch5_trade_ledger"
          title="Executed trade ledger"
        subtitle={`${filteredSortedLedger.length} matching trades (25 per page) · click any column header to sort.`}
        actions={
          <button
            type="button"
            onClick={handleExportFullTradesCsv}
            className="border border-hairline-strong bg-surface px-3 py-1 font-mono text-[11px] text-text hover:border-text transition-colors cursor-pointer"
          >
            Export Full Trades CSV
          </button>
        }
        footnote={
          csvExportStatus ? (
            <span role="status" className="font-mono text-mint">
              {csvExportStatus}
            </span>
          ) : (
            'Cost bps reflects itemized Tier 0–2 + borrow divided by entry notional (or entry + exit fees when tiers are absent). CSV export escapes leading formula characters (=, +, -, @, tab, CR).'
          )
        }
      >
        <div className="space-y-4">
          {/* Search + Outcome Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-hairline py-2.5">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[200px]">
              <input
                type="search"
                aria-label="Search executed trades"
                placeholder="Filter by ticker, exit reason, regime, date, or ID…"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                className="w-full max-w-xs border border-hairline-strong bg-surface px-2.5 py-1 font-mono text-[11px] text-text placeholder:text-text-3 focus:outline-none focus:border-text"
              />
              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label="Filter trades by outcome"
              >
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'winners', label: 'Winners' },
                    { id: 'losers', label: 'Losers' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={ledgerOutcome === opt.id}
                    onClick={() => setLedgerOutcome(opt.id)}
                    className={`border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                      ledgerOutcome === opt.id
                        ? 'border-text bg-text text-bg font-medium'
                        : 'border-hairline-strong bg-surface text-text-2 hover:border-text hover:text-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="font-mono text-[11px] text-text-2 tabular-nums">
              {filteredSortedLedger.length === 0
                ? '0 trades'
                : `Showing ${(safeLedgerPage - 1) * LEDGER_PAGE_SIZE + 1}–${Math.min(
                    safeLedgerPage * LEDGER_PAGE_SIZE,
                    filteredSortedLedger.length,
                  )} of ${filteredSortedLedger.length}`}
            </span>
          </div>

          {pagedLedgerRows.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-2">
              No closed trades match the current search or outcome filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table
                className="w-full border-collapse font-mono text-[11px] tabular-nums"
                data-testid="ch5-trade-ledger"
              >
                <thead>
                  <tr className="border-b border-hairline-strong text-[10px] uppercase tracking-[0.04em] text-text-2">
                    <SortableTh
                      label="Entry"
                      active={ledgerSortKey === 'entry_date'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('entry_date')}
                      align="left"
                    />
                    <SortableTh
                      label="Exit"
                      active={ledgerSortKey === 'exit_date'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('exit_date')}
                      align="left"
                    />
                    <SortableTh
                      label="Hold"
                      active={ledgerSortKey === 'holding_bars'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('holding_bars')}
                      align="right"
                    />
                    <SortableTh
                      label="Return %"
                      active={ledgerSortKey === 'realized_pnl_pct'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('realized_pnl_pct')}
                      align="right"
                    />
                    <SortableTh
                      label="Net $"
                      active={ledgerSortKey === 'realized_pnl'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('realized_pnl')}
                      align="right"
                    />
                    <th className="py-2 px-2 text-left font-normal w-[72px]">P&amp;L Bar</th>
                    <SortableTh
                      label="MFE %"
                      active={ledgerSortKey === 'mfe_pct'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('mfe_pct')}
                      align="right"
                    />
                    <SortableTh
                      label="MAE %"
                      active={ledgerSortKey === 'mae_pct'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('mae_pct')}
                      align="right"
                    />
                    <SortableTh
                      label="Cost bps"
                      active={ledgerSortKey === 'cost_bps'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('cost_bps')}
                      align="right"
                    />
                    <SortableTh
                      label="Regime / Cell"
                      active={ledgerSortKey === 'regime_cell'}
                      dir={ledgerSortDir}
                      onClick={() => toggleLedgerSort('regime_cell')}
                      align="left"
                    />
                    <th className="py-2 pl-2 text-left font-normal">Exit Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {pagedLedgerRows.map((row) => {
                    const barPct = Math.min(
                      100,
                      Math.round((Math.abs(row.netUsd) / ledgerBaseRows.maxAbsPnl) * 100),
                    );
                    const isWin = row.netUsd >= 0;
                    return (
                      <tr key={row.trade.trade_id} className="hover:bg-bg-2/50">
                        <td className="py-1.5 pr-2 text-text whitespace-nowrap">
                          {row.entryDate}
                        </td>
                        <td className="py-1.5 px-2 text-text-2 whitespace-nowrap">
                          {row.exitDate || '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text-2">
                          {row.holdingBars != null ? `${row.holdingBars}b` : '—'}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-medium ${
                            (row.returnPct ?? 0) >= 0 ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {row.returnPct != null ? fmtPct(row.returnPct, 2) : '—'}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-medium whitespace-nowrap ${
                            isWin ? 'text-mint' : 'text-alert'
                          }`}
                        >
                          {fmtUsd(row.netUsd, true)}
                        </td>
                        <td className="py-1.5 px-2">
                          <div
                            className="h-1.5 w-[64px] bg-bg-2 overflow-hidden"
                            aria-hidden="true"
                          >
                            <div
                              className={`h-full ${isWin ? 'bg-mint' : 'bg-alert'}`}
                              style={{ width: `${Math.max(4, barPct)}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right text-text-2">
                          {row.mfePct != null ? fmtPct(row.mfePct, 2) : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text-2">
                          {row.maePct != null ? fmtPct(row.maePct, 2) : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-text-2">
                          {row.costBps != null ? row.costBps.toFixed(1) : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-text-2 whitespace-nowrap">
                          {row.regimeCell}
                        </td>
                        <td className="py-1.5 pl-2 text-text-2 whitespace-nowrap">
                          {row.exitReason}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Bar */}
          {totalLedgerPages > 1 && (
            <div className="flex items-center justify-between border-t border-hairline pt-2.5 font-mono text-[11px] text-text-2">
              <button
                type="button"
                onClick={() => setLedgerPage((pg) => Math.max(1, pg - 1))}
                disabled={safeLedgerPage <= 1}
                className="border border-hairline-strong bg-surface px-2.5 py-1 text-text hover:border-text disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                ← Prev
              </button>
              <span className="tabular-nums">
                Page {safeLedgerPage} of {totalLedgerPages}
              </span>
              <button
                type="button"
                onClick={() => setLedgerPage((pg) => Math.min(totalLedgerPages, pg + 1))}
                disabled={safeLedgerPage >= totalLedgerPages}
                className="border border-hairline-strong bg-surface px-2.5 py-1 text-text hover:border-text disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Next →
              </button>
            </div>
          )}
        </div>
        </EditorialExhibit>
        {navSlot('ch5_trade_ledger') && (
          <ExhibitNarrativeReading
            reading={navSlot('ch5_trade_ledger')!.reading}
            crossReference={navSlot('ch5_trade_ledger')!.cross_reference}
            collateralLinks={navSlot('ch5_trade_ledger')!.collateralLinks}
          />
        )}
      </div>

      {/* Chapter 5 Synthesis */}
      <ChapterSynthesisCard
        synthesis={narrative.chapter_synthesis}
        nextBridge={narrative.next_chapter_bridge}
        nextChapterId={narrative.next_chapter_id}
      />

      {/* Layer 3: Technical Appendix Drawer */}
      <AppendixDrawer
        title="Technical Appendix — Ledger Reconciliation, CPCV Dedupe & Excursion Schema"
        summary="Cent-exact residual proof, double-count avoidance, 500-row setup cap, and MFE/MAE nulls"
        countLabel={`${closedTrades.length} fills · ${funnel.rawRows} raw setup rows`}
        evidenceMode={isEvidence}
      >
        <div className="space-y-4 text-xs leading-relaxed text-text-2">
          <div className="space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Cent-Level Ledger Reconciliation Proof
            </div>
            {waterfall ? (
              <p className="font-mono text-[11px] tabular-nums">
                Gross ({fmtUsd(waterfall.grossUsd, true)}) − Tier 0 ({fmtUsd(waterfall.tier0Usd)}) −
                Tier 1 ({fmtUsd(waterfall.tier1Usd)}) − Tier 2 ({fmtUsd(waterfall.tier2Usd)}) −
                Borrow ({fmtUsd(waterfall.borrowUsd)}) + Dividend ({fmtUsd(waterfall.dividendUsd)})
                − Net ({fmtUsd(waterfall.netUsd, true)}) = Residual{' '}
                <span className="text-text font-medium">
                  {fmtUsd(waterfall.residualUsd, true)}
                </span>{' '}
                (tolerance ±{fmtUsd(0.01 * waterfall.nUsed)} across {waterfall.nUsed}/
                {waterfall.nTotal} costed fills).
              </p>
            ) : (
              <p>Tier 0–2 itemized cost columns are absent on this run.</p>
            )}
          </div>

          <div className="border-t border-hairline pt-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Double-Count Avoidance Rule
            </div>
            <p>
              <code className="font-mono text-text">entry_fees_usd + exit_fees_usd</code> equals
              Tiers 0 + 1 + 2 combined, and{' '}
              <code className="font-mono text-text">(exit_price − entry_price) × quantity</code> is
              already net of Tiers 1 and 2. The waterfall strictly deducts Tier 0, Tier 1, Tier 2,
              and Borrow from <code className="font-mono text-text">gross_pnl_usd</code> and never
              re-applies fee totals on top.
            </p>
          </div>

          <div className="border-t border-hairline pt-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              CPCV Fold Deduplication &amp; 500-Row Setup Cap
            </div>
            <p>
              Setup attribution rows repeat across Combinatorial Purged Cross-Validation folds (
              <code className="font-mono text-text">backtest_path_id</code>). The funnel filters to
              folds ≤{' '}
              <span className="font-mono text-text">
                {Math.max(0, (p?.cpcv_n_splits ?? 6) - (p?.cpcv_k_groups ?? 2))}
              </span>{' '}
              and deduplicates by{' '}
              <code className="font-mono text-text">(symbol, original_t0_session_date)</code>{' '}
              retaining the lowest <code className="font-mono text-text">backtest_path_id</code>.
              Raw payload returned{' '}
              <span className="font-mono text-text">
                {funnel.rawRows}
                {funnel.totalAvailable != null ? ` of ${funnel.totalAvailable}` : ''}
              </span>{' '}
              rows (API snapshot cap 500 rows; <code className="font-mono text-text">opportunity_id</code>{' '}
              exceeds <code className="font-mono text-text">Number.MAX_SAFE_INTEGER</code> and is
              never read or displayed). The reason a setup expired unfilled is not stored in this
              schema.
            </p>
          </div>

          <div className="border-t border-hairline pt-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text">
              Excursion Telemetry Schema (mfe_pct / mae_pct / pnl_path_pct)
            </div>
            <p>
              Populated MFE/MAE count:{' '}
              <span className="font-mono text-text">
                {excursionStats.populatedCount} / {closedTrades.length}
              </span>{' '}
              closed trades. When <code className="font-mono text-text">mfe_pct</code>,{' '}
              <code className="font-mono text-text">mae_pct</code>, and{' '}
              <code className="font-mono text-text">pnl_path_pct</code> are{' '}
              <code className="font-mono text-text">null</code>, intraday stops and targets cannot
              be simulated causally; clamping final trade returns yields only a directional linear
              ex-post preview.
            </p>
          </div>
        </div>
      </AppendixDrawer>
    </div>
  );
}

function SortableTh({
  label,
  active,
  dir,
  onClick,
  align,
}: {
  label: string;
  active: boolean;
  dir: 'asc' | 'desc';
  onClick: () => void;
  align: 'left' | 'right';
}) {
  return (
    <th className={`py-2 px-2 font-normal whitespace-nowrap ${align === 'right' ? 'text-right' : 'text-left'}`}>
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 uppercase tracking-[0.04em] cursor-pointer transition-colors ${
          active ? 'text-text font-medium' : 'text-text-2 hover:text-text'
        }`}
      >
        {label}
        {active && <span aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span>}
      </button>
    </th>
  );
}
