'use client';

import { useMemo } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  ChapterLead,
  EditorialExhibit,
  EditorialNote,
  LensLink,
  StatusWord,
} from '@/components/equity-report/EditorialPrimitives';
import {
  fmtPct,
  fmtUsd,
  renderChapter2Narrative,
  selectMedianTrade,
} from '@/lib/speed1Prose';
import type { EquityReportBundle, ReportViewMode } from '@/types/equityReport';

interface Chapter2IdeaProps {
  bundle: EquityReportBundle;
  viewMode: ReportViewMode;
  lensOn: boolean;
  onInspectLens: (lensId: string) => void;
}

export function Chapter2Idea({
  bundle,
  viewMode,
  lensOn,
  onInspectLens,
}: Chapter2IdeaProps) {
  const narrative = useMemo(() => renderChapter2Narrative(bundle), [bundle]);
  const medianTrade = useMemo(() => selectMedianTrade(bundle.trades), [bundle.trades]);
  const p = bundle.passport;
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

  const sparkPoints = useMemo(() => {
    if (!medianTrade?.pnl_path_pct || medianTrade.pnl_path_pct.length === 0) return [];
    return medianTrade.pnl_path_pct.map((val, idx) => ({ bar: idx, pnlPct: val }));
  }, [medianTrade]);

  const riskEntries = p ? Object.entries(p.risk_rules) : [];
  const paramEntries = p ? Object.entries(p.strategy_parameters) : [];
  const regimeEntries = p ? Object.entries(p.n_trades_per_regime) : [];

  return (
    <div className="space-y-10" data-testid="chapter-2-idea">
      {/* Editorial thesis lead */}
      <ChapterLead
        eyebrow="Chapter 02 · The Idea — What am I betting on?"
        headline={p?.strategy_class ?? bundle.summary.strategy_name ?? bundle.summary.strategy_id}
        narrative={narrative}
      />

      {/* Asymmetric hairline 2-column layout: Strategy DNA + Worked Median Trade */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-10 items-start">
        {/* Left 5 cols: Blueprint / Strategy DNA */}
        <EditorialExhibit
          className="xl:col-span-5"
          title="Strategy DNA & Read-Only Rule Sheet"
          subtitle="Frozen passport parameters, risk rules, and CPCV fold structure."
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
            {/* Parameters as clean hairline dl */}
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2 mb-2">
                Parameters (Frozen in Passport)
              </div>
              {paramEntries.length === 0 ? (
                <p className="text-xs text-text-2">No strategy parameters recorded.</p>
              ) : (
                <dl className="divide-y divide-hairline border-y border-hairline">
                  {paramEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="py-2 flex items-baseline justify-between gap-4 font-mono text-xs"
                    >
                      <dt className="text-text-2">{k}</dt>
                      <dd className="font-medium text-text tabular-nums">{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            {/* Risk Rules caveat as plain EditorialNote */}
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                Risk Rules
              </div>
              {riskEntries.length === 0 ? (
                <EditorialNote label="No risk_rules embedded ({}):" tone="warn">
                  this discovery snapshot does not attach autonomous stop or sizing caps.
                </EditorialNote>
              ) : (
                <dl className="divide-y divide-hairline border-y border-hairline">
                  {riskEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="py-2 flex items-baseline justify-between gap-4 font-mono text-xs"
                    >
                      <dt className="text-text-2">{k}</dt>
                      <dd className="text-text tabular-nums">{JSON.stringify(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            {/* Discovery Trade Counts by Regime */}
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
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
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-2 block">
                    CPCV Splits
                  </span>
                  <span className="text-text font-medium mt-0.5 block">
                    {p.cpcv_n_splits} / k={p.cpcv_k_groups}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-2 block">
                    Paths
                  </span>
                  <span className="text-text font-medium mt-0.5 block">{p.cpcv_n_paths}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-[0.05em] text-text-2 block">
                    Duplication
                  </span>
                  <span className="text-text font-medium mt-0.5 block">
                    {p.n_observation_duplication_factor.toFixed(1)}×
                  </span>
                </div>
              </div>
            )}
          </div>
        </EditorialExhibit>

        {/* Right 7 cols: Worked Median Trade Walkthrough */}
        <EditorialExhibit
          className="xl:col-span-7"
          title="Worked Median-P&L Trade Walkthrough"
          subtitle="Single realized trade selected at the median of closed-trade net P&L."
          actions={
            <LensLink
              lensId="ch2.worked_trade"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          }
        >
          {!medianTrade ? (
            <p className="text-xs text-text-2">No closed trades available to walk through.</p>
          ) : (
            <div className="space-y-5">
              {/* Quiet mono trade metadata line */}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-xs text-text-2 pb-3 border-b border-hairline tabular-nums">
                <span className="uppercase font-medium text-text">{medianTrade.side}</span>
                <span aria-hidden="true">·</span>
                <span className="text-text">
                  {medianTrade.ticker} · {medianTrade.quantity} sh
                </span>
                <span aria-hidden="true">·</span>
                <span>Exit: {medianTrade.exit_reason ?? 'Unspecified'}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Held {medianTrade.holding_bars ?? '—'} bars · Wait{' '}
                  {medianTrade.realized_wait_bars ?? 0} bars
                </span>
              </div>

              {/* 4-column key figures separated by hairline */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-5 border-b border-hairline">
                <TradeFigure
                  label="Entry"
                  value={fmtUsd(medianTrade.entry_price)}
                  sub={medianTrade.entry_date}
                />
                <TradeFigure
                  label="Exit"
                  value={fmtUsd(medianTrade.exit_price)}
                  sub={medianTrade.exit_date ?? '—'}
                />
                <TradeFigure
                  label="Gross P&L"
                  value={fmtUsd(medianTrade.gross_pnl_usd, true)}
                  sub="Before fees & impact"
                />
                <TradeFigure
                  label="Net P&L"
                  value={fmtUsd(medianTrade.realized_pnl, true)}
                  sub={fmtPct(medianTrade.realized_pnl_pct, 2)}
                  tone={(medianTrade.realized_pnl ?? 0) >= 0 ? 'mint' : 'alert'}
                />
              </div>

              {/* Tier 0-2 Cost breakdown */}
              <div className="space-y-3 pb-5 border-b border-hairline">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                    Transaction Cost Breakdown (Tier 0–2)
                  </span>
                  <span className="font-mono text-xs text-text tabular-nums">
                    Total: {fmtUsd(totalCostUsd)}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono text-xs tabular-nums">
                  <div>
                    <span className="text-text-2 text-[10px] block">Tier 0 Reg</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd(medianTrade.tier0_regulatory_usd ?? 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-2 text-[10px] block">Tier 1 Spread</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd(medianTrade.tier1_spread_usd ?? 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-2 text-[10px] block">Tier 2 Impact</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd(medianTrade.tier2_impact_usd ?? 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-text-2 text-[10px] block">Borrow / Div</span>
                    <span className="text-text mt-0.5 block">
                      {fmtUsd(medianTrade.borrow_cost_usd ?? 0)} /{' '}
                      {fmtUsd(medianTrade.dividend_usd ?? 0)}
                    </span>
                  </div>
                </div>
                {viewMode === 'evidence' && (
                  <div className="border-t border-hairline pt-2.5 font-mono text-[11px] text-text-2 break-all">
                    trade_id={medianTrade.trade_id} · setup_id={medianTrade.setup_id ?? '—'} ·
                    entry_fees={fmtUsd(medianTrade.entry_fees_usd)} · exit_fees=
                    {fmtUsd(medianTrade.exit_fees_usd)} · entry_stress=
                    {medianTrade.entry_stress ?? '—'} · exit_stress=
                    {medianTrade.exit_stress ?? '—'}
                  </div>
                )}
              </div>

              {/* In-trade P&L path sparkline */}
              <div className="space-y-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                  In-Trade P&L Path (pnl_path_pct)
                </div>
                {sparkPoints.length >= 2 ? (
                  <div className="h-[110px] w-full">
                    <ResponsiveContainer width="100%" height={110}>
                      <LineChart
                        data={sparkPoints}
                        margin={{ top: 6, right: 12, left: 6, bottom: 18 }}
                      >
                        <XAxis
                          dataKey="bar"
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          label={{
                            value: 'Bar Offset',
                            position: 'insideBottom',
                            offset: -12,
                            style: { fontSize: 9, fill: 'var(--text-2)' },
                          }}
                        />
                        <YAxis
                          tick={{ fontSize: 10, fill: 'var(--text-2)' }}
                          tickFormatter={(v: number) => `${v.toFixed(1)}%`}
                          label={{
                            value: 'Return %',
                            angle: -90,
                            position: 'insideLeft',
                            style: { fontSize: 9, fill: 'var(--text-2)' },
                          }}
                        />
                        <ReferenceLine y={0} stroke="var(--text-2)" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            borderColor: 'var(--hairline-strong)',
                            color: 'var(--text)',
                            fontSize: 11,
                          }}
                          formatter={(v: number) => [`${v.toFixed(2)}%`, 'P&L']}
                        />
                        <Line
                          type="monotone"
                          dataKey="pnlPct"
                          stroke="var(--mint)"
                          strokeWidth={2}
                          dot={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="text-xs text-text-2 leading-relaxed">
                    Bar-by-bar in-trade path (pnl_path_pct) is not persisted for this run; only
                    realized entry/exit and Tier 0–2 cost totals are shown above.
                  </p>
                )}
              </div>
            </div>
          )}
        </EditorialExhibit>
      </div>

      {/* Data-Integrity & Provenance footer exhibit */}
      <EditorialExhibit
        title="Data-Integrity & Provenance"
        subtitle="Cryptographic hashes, custody isolation, and execution fill-mode disclosure."
        actions={
          <LensLink
            lensId="ch2.provenance"
            label="GREEN · T1"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        }
      >
        <div className="space-y-5">
          {/* Isolation & fill mode hairline strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pb-5 border-b border-hairline">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                0400 Custody Touched
              </div>
              <div className="mt-1">
                <StatusWord tone="good" className="text-sm">
                  {bundle.receipt ? String(bundle.receipt.custody_0400_touched) : 'Unknown'}
                </StatusWord>
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
                Options Dependencies
              </div>
              <div className="mt-1">
                <StatusWord tone="good" className="text-sm">
                  {bundle.receipt ? bundle.receipt.options_dependencies : 'Unknown'}
                </StatusWord>
              </div>
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-2">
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
            <EditorialNote label="Honest Disclosure:" tone="warn">
              {bundle.receipt.stress_fill_mode_note}
            </EditorialNote>
          )}

          {/* Quiet mono provenance hash footer */}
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
                  {bundle.holdoutSummary.mean_sharpe.toFixed(2)}
                </span>
                )
              </span>
              {viewMode === 'evidence' && (
                <span className="font-mono text-[11px] text-text-2">
                  {bundle.holdoutSummary.note}
                </span>
              )}
            </div>
          )}
        </div>
      </EditorialExhibit>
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
      <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-text-2">{label}</div>
      <div className={`font-mono text-base font-medium tabular-nums mt-0.5 ${color}`}>{value}</div>
      <div className="font-mono text-[11px] text-text-2 mt-0.5 tabular-nums">{sub}</div>
    </div>
  );
}

function HashRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[10px] uppercase tracking-[0.05em] text-text-2">{label}</dt>
      <dd className="text-[11px] text-text break-all">{value}</dd>
    </div>
  );
}
