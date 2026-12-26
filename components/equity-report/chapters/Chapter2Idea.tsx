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
import { ShieldCheck, Eye, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { V3Card, V3CardBody, V3CardHead } from '@/components/v3/primitives/Card';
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
      className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-warn hover:bg-warn/20 transition-colors"
    >
      <Eye className="h-2.5 w-2.5" />
      {label}
    </button>
  );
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
    <div className="space-y-6" data-testid="chapter-2-idea">
      {/* Editorial thesis */}
      <section className="rounded-lg border border-hairline-strong bg-surface p-6">
        <div className="eyebrow mb-2">Chapter 02 · The Idea — What am I betting on?</div>
        <h2 className="font-display text-3xl leading-tight font-normal text-text">
          {p?.strategy_class ?? bundle.summary.strategy_name ?? bundle.summary.strategy_id}
        </h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-text-2">
          {narrative}
        </p>
      </section>

      {/* Asymmetric 7/5 layout: Strategy DNA + Worked Median Trade */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Dynamic Strategy DNA & read-only rule sheet */}
        <V3Card className="xl:col-span-5">
          <V3CardHead className="flex items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Blueprint</div>
              <h3 className="text-sm font-medium text-text">
                Strategy DNA & Read-Only Rule Sheet
              </h3>
            </div>
            <LensChip
              lensId="ch2.strategy_dna"
              label="YELLOW · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>
          <V3CardBody className="space-y-4">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-3 mb-2">
                Parameters (Frozen in Passport)
              </div>
              {paramEntries.length === 0 ? (
                <p className="text-xs text-text-3">No strategy parameters recorded.</p>
              ) : (
                <dl className="grid grid-cols-2 gap-2">
                  {paramEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="rounded border border-hairline bg-surface-2/40 px-2.5 py-2"
                    >
                      <dt className="font-mono text-[10px] text-text-3">{k}</dt>
                      <dd className="font-mono text-sm font-medium text-text mt-0.5">
                        {String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-3 mb-2">
                Risk Rules
              </div>
              {riskEntries.length === 0 ? (
                <div className="rounded-md border border-warn/35 bg-warn/10 p-3 flex items-start gap-2 text-xs text-text">
                  <AlertTriangle className="h-4 w-4 text-warn shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-medium">No risk_rules embedded (`{}`):</strong>{' '}
                    this discovery snapshot does not attach autonomous stop or sizing caps.
                  </span>
                </div>
              ) : (
                <dl className="space-y-1.5">
                  {riskEntries.map(([k, v]) => (
                    <div
                      key={k}
                      className="flex justify-between text-xs border-b border-hairline py-1"
                    >
                      <dt className="font-mono text-text-2">{k}</dt>
                      <dd className="font-mono text-text">{JSON.stringify(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-text-3 mb-2">
                Discovery Trade Counts by Regime
              </div>
              {regimeEntries.length === 0 ? (
                <p className="text-xs text-text-3">Regime breakdown unavailable.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {regimeEntries.map(([reg, count]) => (
                    <Badge key={reg} variant="outline" className="font-mono text-[10px]">
                      {reg}: {count}
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            {p && (
              <div className="border-t border-hairline pt-3 grid grid-cols-3 gap-2 font-mono text-[10px] text-text-2">
                <div>
                  <span className="text-text-3 block">CPCV Splits</span>
                  {p.cpcv_n_splits} / k={p.cpcv_k_groups}
                </div>
                <div>
                  <span className="text-text-3 block">Paths</span>
                  {p.cpcv_n_paths}
                </div>
                <div>
                  <span className="text-text-3 block">Duplication</span>
                  {p.n_observation_duplication_factor.toFixed(1)}×
                </div>
              </div>
            )}
          </V3CardBody>
        </V3Card>

        {/* Worked Median Trade Walkthrough */}
        <V3Card className="xl:col-span-7">
          <V3CardHead className="flex items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Concrete Example</div>
              <h3 className="text-sm font-medium text-text">
                Worked Median-P&L Trade Walkthrough
              </h3>
            </div>
            <LensChip
              lensId="ch2.worked_trade"
              label="GREEN · T1"
              lensOn={lensOn}
              onInspect={onInspectLens}
            />
          </V3CardHead>
          <V3CardBody className="space-y-4">
            {!medianTrade ? (
              <p className="text-xs text-text-3">No closed trades available to walk through.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono text-[10px] uppercase">
                    {medianTrade.side}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {medianTrade.ticker} · {medianTrade.quantity} sh
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    Exit: {medianTrade.exit_reason ?? 'Unspecified'}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    Held {medianTrade.holding_bars ?? '—'} bars · Wait{' '}
                    {medianTrade.realized_wait_bars ?? 0} bars
                  </Badge>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <MiniMetric
                    label="Entry"
                    value={fmtUsd(medianTrade.entry_price)}
                    sub={medianTrade.entry_date}
                  />
                  <MiniMetric
                    label="Exit"
                    value={fmtUsd(medianTrade.exit_price)}
                    sub={medianTrade.exit_date ?? '—'}
                  />
                  <MiniMetric
                    label="Gross P&L"
                    value={fmtUsd(medianTrade.gross_pnl_usd, true)}
                    sub="Before fees & impact"
                  />
                  <MiniMetric
                    label="Net P&L"
                    value={fmtUsd(medianTrade.realized_pnl, true)}
                    sub={fmtPct(medianTrade.realized_pnl_pct, 2)}
                    tone={(medianTrade.realized_pnl ?? 0) >= 0 ? 'mint' : 'alert'}
                  />
                </div>

                {/* Tier 0-2 Cost breakdown */}
                <div className="rounded-md border border-hairline bg-surface-2/40 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium text-text">
                    <span>Transaction Cost Breakdown (Tier 0–2)</span>
                    <span className="font-mono text-text-2">
                      Total: {fmtUsd(totalCostUsd)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                    <div>
                      <span className="text-text-3 text-[10px] block">Tier 0 Reg</span>
                      {fmtUsd(medianTrade.tier0_regulatory_usd ?? 0)}
                    </div>
                    <div>
                      <span className="text-text-3 text-[10px] block">Tier 1 Spread</span>
                      {fmtUsd(medianTrade.tier1_spread_usd ?? 0)}
                    </div>
                    <div>
                      <span className="text-text-3 text-[10px] block">Tier 2 Impact</span>
                      {fmtUsd(medianTrade.tier2_impact_usd ?? 0)}
                    </div>
                    <div>
                      <span className="text-text-3 text-[10px] block">Borrow / Div</span>
                      {fmtUsd(medianTrade.borrow_cost_usd ?? 0)} /{' '}
                      {fmtUsd(medianTrade.dividend_usd ?? 0)}
                    </div>
                  </div>
                  {viewMode === 'evidence' && (
                    <div className="border-t border-hairline pt-2 font-mono text-[10px] text-text-3 break-all">
                      trade_id={medianTrade.trade_id} · setup_id={medianTrade.setup_id ?? '—'} ·
                      entry_fees={fmtUsd(medianTrade.entry_fees_usd)} · exit_fees=
                      {fmtUsd(medianTrade.exit_fees_usd)} · entry_stress=
                      {medianTrade.entry_stress ?? '—'} · exit_stress=
                      {medianTrade.exit_stress ?? '—'}
                    </div>
                  )}
                </div>

                {/* pnl_path_pct sparkline */}
                <div className="rounded-md border border-hairline p-3">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-text-3 mb-2">
                    In-Trade P&L Path (`pnl_path_pct`)
                  </div>
                  {sparkPoints.length >= 2 ? (
                    <div className="h-[110px] w-full">
                      <ResponsiveContainer width="100%" height={110}>
                        <LineChart data={sparkPoints} margin={{ top: 6, right: 12, left: 6, bottom: 18 }}>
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
                          <ReferenceLine y={0} stroke="var(--text-3)" />
                          <Tooltip formatter={(v: number) => [`${v.toFixed(2)}%`, 'P&L']} />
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
                    <p className="text-xs text-text-3">
                      Bar-by-bar in-trade path (`pnl_path_pct`) is not persisted for this run;
                      only realized entry/exit and Tier 0–2 cost totals are shown above.
                    </p>
                  )}
                </div>
              </>
            )}
          </V3CardBody>
        </V3Card>
      </div>

      {/* Data-Integrity & Provenance Panel */}
      <V3Card>
        <V3CardHead className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-mint" />
            <div>
              <div className="eyebrow">Cryptographic & Isolation Checks</div>
              <h3 className="text-sm font-medium text-text">
                Data-Integrity & Provenance Panel
              </h3>
            </div>
          </div>
          <LensChip
            lensId="ch2.provenance"
            label="GREEN · T1"
            lensOn={lensOn}
            onInspect={onInspectLens}
          />
        </V3CardHead>
        <V3CardBody className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-md border border-hairline bg-surface-2/40 p-3">
              <div className="font-mono text-[10px] uppercase text-text-3">
                0400 Custody Touched
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-mint">
                {bundle.receipt ? String(bundle.receipt.custody_0400_touched) : 'Unknown'}
              </div>
            </div>
            <div className="rounded-md border border-hairline bg-surface-2/40 p-3">
              <div className="font-mono text-[10px] uppercase text-text-3">
                Options Dependencies
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-mint">
                {bundle.receipt ? bundle.receipt.options_dependencies : 'Unknown'}
              </div>
            </div>
            <div className="rounded-md border border-hairline bg-surface-2/40 p-3">
              <div className="font-mono text-[10px] uppercase text-text-3">
                Stress Fill Mode
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-warn">
                {bundle.receipt?.stress_fill_mode ?? 'Not reported'}
              </div>
            </div>
          </div>

          {bundle.receipt?.stress_fill_mode_note && (
            <div className="rounded-md border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-text">
              <span className="font-mono uppercase text-[9px] text-warn mr-2">
                Honest Disclosure
              </span>
              {bundle.receipt.stress_fill_mode_note}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 font-mono text-[11px]">
            <HashRow label="data_hash" value={p?.data_hash ?? '—'} />
            <HashRow label="artifact_manifest_sha256" value={manifestSha ?? '—'} />
            <HashRow label="passport content_hash" value={p?.content_hash ?? '—'} />
            <HashRow label="discovery_run_id" value={bundle.summary.job_id} />
          </div>

          {bundle.holdoutSummary && (
            <div className="border-t border-hairline pt-3 text-xs text-text-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                Holdout window:{' '}
                <span className="font-mono text-text">
                  {bundle.holdoutSummary.holdout_start} → {bundle.holdoutSummary.holdout_end}
                </span>{' '}
                ({bundle.holdoutSummary.sessions} sessions, {bundle.holdoutSummary.trades} trades,
                mean Sharpe{' '}
                <span className="font-mono text-text">
                  {bundle.holdoutSummary.mean_sharpe.toFixed(2)}
                </span>
                )
              </span>
              {viewMode === 'evidence' && (
                <span className="font-mono text-[10px] text-text-3">
                  {bundle.holdoutSummary.note}
                </span>
              )}
            </div>
          )}
        </V3CardBody>
      </V3Card>
    </div>
  );
}

function MiniMetric({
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
    <div className="rounded-md border border-hairline bg-bg/40 p-2.5">
      <div className="font-mono text-[10px] uppercase text-text-3">{label}</div>
      <div className={`font-mono text-sm font-semibold mt-0.5 ${color}`}>{value}</div>
      <div className="text-[10px] text-text-3 mt-0.5">{sub}</div>
    </div>
  );
}

function HashRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-hairline bg-bg/40 px-2.5 py-2">
      <span className="text-[9px] uppercase text-text-3 block">{label}</span>
      <span className="text-[10px] text-text-2 break-all">{value}</span>
    </div>
  );
}
