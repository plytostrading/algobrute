'use client';

import { useMemo, useState } from 'react';
import {
  EditorialExhibit,
  EditorialNote,
  GlossaryTerm,
  StatusWord,
  ToggleTextButton,
} from '@/components/equity-report/EditorialPrimitives';
import {
  DEFAULT_USER_DECISION_LENS,
  evaluateTwoLayerLens,
  extractStage2Snapshot,
  shortenDigest,
} from '@/lib/stage2LensAnalytics';
import type {
  EquityReportBundle,
  UserDecisionLensCriteria,
} from '@/types/equityReport';

function parseFiniteInput(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function Stage2TwoLayerLensExhibit({
  bundle,
}: {
  bundle: EquityReportBundle;
}) {
  const [criteria, setCriteria] = useState<UserDecisionLensCriteria>(
    DEFAULT_USER_DECISION_LENS,
  );

  const snapshot = useMemo(() => extractStage2Snapshot(bundle), [bundle]);
  const evalResult = useMemo(
    () => evaluateTwoLayerLens(snapshot, criteria),
    [snapshot, criteria],
  );

  const axesLabel =
    [
      snapshot.evaluationInstrument,
      snapshot.evaluationHorizon,
      snapshot.viabilityClass,
    ]
      .filter((part): part is string => Boolean(part))
      .join(' · ') || 'Not stamped';

  const sciTone =
    evalResult.scientificPassed === true
      ? 'good'
      : evalResult.scientificPassed === false
        ? 'bad'
        : 'muted';

  const combinedVerdict = evalResult.exploratoryOnly
    ? { label: 'Exploratory Only', tone: 'warn' as const }
    : evalResult.combinedLiveEligible
      ? { label: 'Eligible', tone: 'good' as const }
      : evalResult.scientificPassed !== true
        ? { label: 'Blocked by Engine Gate', tone: 'bad' as const }
        : { label: 'Blocked by Your Mandate', tone: 'warn' as const };

  return (
    <div data-testid="ch1-stage2-two-layer-lens">
      <EditorialExhibit
        id="ch1-two-layer-lens"
        title={
          <span className="inline-flex items-center gap-2">
            <span>Scientific Gate vs. Your Decision Lens</span>
            <GlossaryTerm termKey="decision_lens" iconOnly />
          </span>
        }
        subtitle="Separates the engine&apos;s immutable scientific validity check (Layer 1) from your personal risk tolerance and screening thresholds (Layer 2)."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <ToggleTextButton
              active={criteria.mode === 'mandate_overlay'}
              onClick={() =>
                setCriteria((prev) => ({ ...prev, mode: 'mandate_overlay' }))
              }
            >
              Mandate Overlay
            </ToggleTextButton>
            <ToggleTextButton
              active={criteria.mode === 'exploratory_screening'}
              onClick={() =>
                setCriteria((prev) => ({
                  ...prev,
                  mode: 'exploratory_screening',
                }))
              }
            >
              Exploratory Screening
            </ToggleTextButton>
            <ToggleTextButton
              onClick={() => setCriteria(DEFAULT_USER_DECISION_LENS)}
            >
              Reset
            </ToggleTextButton>
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Layer 1: Immutable Engine Scientific Gate */}
          <div className="space-y-4 min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
              Layer 1 · Engine Scientific Gate (Immutable)
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <tbody className="divide-y divide-hairline border-y border-hairline">
                <tr>
                  <td className="py-2 pr-3 text-text-2">Evaluation Axes</td>
                  <td className="py-2 pl-3 text-right font-mono text-[11px] text-text">
                    {axesLabel}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-text-2">Gate Profile</td>
                  <td className="py-2 pl-3 text-right font-mono text-[11px] text-text tabular-nums">
                    {snapshot.gateProfileId ?? 'Not stamped'}
                    {snapshot.gateProfileSha256
                      ? ` · ${shortenDigest(snapshot.gateProfileSha256)}`
                      : ''}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-text-2">Profile Digest</td>
                  <td
                    className="py-2 pl-3 text-right font-mono text-[11px] text-text tabular-nums"
                    title={snapshot.evaluationProfileSha256 ?? undefined}
                  >
                    {shortenDigest(snapshot.evaluationProfileSha256)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-3 text-text-2">Scientific Verdict</td>
                  <td className="py-2 pl-3 text-right">
                    <StatusWord tone={sciTone}>
                      {evalResult.scientificStatusLabel}
                    </StatusWord>
                  </td>
                </tr>
                {(snapshot.isPooledMl ||
                  snapshot.entitySplitOosPassed !== null) && (
                  <tr>
                    <td className="py-2 pr-3 text-text-2">Entity-Split OOS</td>
                    <td className="py-2 pl-3 text-right">
                      <StatusWord
                        tone={
                          snapshot.entitySplitOosPassed === true
                            ? 'good'
                            : snapshot.entitySplitOosPassed === false
                              ? 'bad'
                              : 'warn'
                        }
                      >
                        {snapshot.entitySplitOosPassed === true
                          ? 'Pass'
                          : snapshot.entitySplitOosPassed === false
                            ? 'Fail'
                            : 'Pending'}
                      </StatusWord>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            {evalResult.scientificBlockers.length > 0 && (
              <div className="space-y-1 text-xs text-text-2">
                <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-alert">
                  Engine Hard Blockers
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] leading-snug">
                  {evalResult.scientificBlockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </div>
            )}

            <EditorialNote label="One-way ratchet:">
              Layer 1 tests scientific validity using immutable engine profiles.
              Your personal criteria on the right can tighten approval or flag a
              run as exploratory, never bypass a failed scientific gate.
            </EditorialNote>
          </div>

          {/* Layer 2: Interactive User Decision Lens */}
          <div className="space-y-4 min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
              Layer 2 · Your Decision Lens (Interactive)
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                <span>Max Drawdown %</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  aria-label="Max Drawdown %"
                  value={criteria.maxDrawdownPct}
                  onChange={(e) =>
                    setCriteria((prev) => ({
                      ...prev,
                      maxDrawdownPct: parseFiniteInput(
                        e.target.value,
                        prev.maxDrawdownPct,
                      ),
                    }))
                  }
                  className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                />
              </label>
              <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                <span>Min Profit Factor</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  aria-label="Min Profit Factor"
                  value={criteria.minProfitFactor}
                  onChange={(e) =>
                    setCriteria((prev) => ({
                      ...prev,
                      minProfitFactor: parseFiniteInput(
                        e.target.value,
                        prev.minProfitFactor,
                      ),
                    }))
                  }
                  className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                />
              </label>
              <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                <span>Min Profit Factor ex-5</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  aria-label="Min PF ex-Top-5"
                  value={criteria.minPfExTop5}
                  onChange={(e) =>
                    setCriteria((prev) => ({
                      ...prev,
                      minPfExTop5: parseFiniteInput(
                        e.target.value,
                        prev.minPfExTop5,
                      ),
                    }))
                  }
                  className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                />
              </label>
              <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                <span>Min Trades</span>
                <input
                  type="number"
                  step="10"
                  min="0"
                  aria-label="Min Trades"
                  value={criteria.minTrades}
                  onChange={(e) =>
                    setCriteria((prev) => ({
                      ...prev,
                      minTrades: parseFiniteInput(
                        e.target.value,
                        prev.minTrades,
                      ),
                    }))
                  }
                  className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                />
              </label>
              <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                <span>Min Half Profit Factor</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  aria-label="Min Half A/B PF"
                  value={criteria.minHalfPf}
                  onChange={(e) =>
                    setCriteria((prev) => ({
                      ...prev,
                      minHalfPf: parseFiniteInput(
                        e.target.value,
                        prev.minHalfPf,
                      ),
                    }))
                  }
                  className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                />
              </label>
              {snapshot.isMultiTicker && (
                <label className="space-y-1 text-[10px] font-mono uppercase tracking-[0.04em] text-text-3">
                  <span>Min n_eff</span>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    aria-label="Min Effective Samples"
                    value={criteria.minEffectiveSamples}
                    onChange={(e) =>
                      setCriteria((prev) => ({
                        ...prev,
                        minEffectiveSamples: parseFiniteInput(
                          e.target.value,
                          prev.minEffectiveSamples,
                        ),
                      }))
                    }
                    className="w-full border border-hairline bg-surface px-2 py-1 font-mono text-xs text-text tabular-nums focus:outline-none focus:border-text"
                  />
                </label>
              )}
            </div>

            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                  <th className="py-1.5 pr-2 font-normal">Criterion</th>
                  <th className="py-1.5 px-2 text-right font-normal">Observed</th>
                  <th className="py-1.5 px-2 text-right font-normal">Your Limit</th>
                  <th className="py-1.5 pl-2 text-right font-normal">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline border-b border-hairline">
                {evalResult.checks.map((row) => (
                  <tr key={row.id}>
                    <td className="py-1.5 pr-2 text-text">{row.label}</td>
                    <td className="py-1.5 px-2 text-right font-mono text-[11px] text-text-2 tabular-nums">
                      {row.observedDisplay}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-[11px] text-text-2 tabular-nums">
                      {row.thresholdDisplay}
                    </td>
                    <td className="py-1.5 pl-2 text-right">
                      <StatusWord
                        tone={
                          row.passed === true
                            ? 'good'
                            : row.passed === false
                              ? 'bad'
                              : 'muted'
                        }
                      >
                        {row.passed === true
                          ? 'Pass'
                          : row.passed === false
                            ? 'Fail'
                            : 'Not evaluated'}
                      </StatusWord>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
                Combined Verdict
              </span>
              <StatusWord tone={combinedVerdict.tone}>
                {combinedVerdict.label}
              </StatusWord>
            </div>
          </div>
        </div>
      </EditorialExhibit>
    </div>
  );
}

export function PortfolioPassportV2Exhibit({
  bundle,
}: {
  bundle: EquityReportBundle;
}) {
  const snapshot = useMemo(() => extractStage2Snapshot(bundle), [bundle]);

  const kpis = [
    {
      label: 'Universe / Tickers',
      termKey: undefined as string | undefined,
      value:
        snapshot.nTickers != null
          ? `${snapshot.nTickers}`
          : snapshot.isMultiTicker
            ? 'Multi'
            : 'Single',
      sub: snapshot.universeId ?? (snapshot.isMultiTicker ? 'Pooled panel' : 'Single Ticker'),
    },
    {
      label: 'Effective N (n_eff)',
      termKey: 'n_eff',
      value: snapshot.nEff != null ? snapshot.nEff.toFixed(1) : '—',
      sub:
        snapshot.rhoSameDate != null
          ? `ρ same-date ${snapshot.rhoSameDate.toFixed(3)}`
          : 'Independent bets',
    },
    {
      label: 'Profit Factor ex-Top-5',
      termKey: 'pf_ex_top5',
      value: snapshot.pfExTop5 != null ? snapshot.pfExTop5.toFixed(2) : '—',
      sub: 'Durability sans outliers',
    },
    {
      label: 'Edge vs Random',
      termKey: 'dpf_vs_rand',
      value:
        snapshot.dpfVsRand != null
          ? `${snapshot.dpfVsRand >= 0 ? '+' : ''}${snapshot.dpfVsRand.toFixed(3)}`
          : '—',
      sub: 'vs rate-matched null',
    },
    {
      label: 'Half A / Half B',
      termKey: undefined as string | undefined,
      value:
        snapshot.halfAPf != null && snapshot.halfBPf != null
          ? `${snapshot.halfAPf.toFixed(2)} / ${snapshot.halfBPf.toFixed(2)}`
          : '—',
      sub: 'Cross-period Profit Factor',
    },
    {
      label: 'Ulcer Index',
      termKey: 'ulcer_index',
      value:
        snapshot.ulcerIndex != null ? snapshot.ulcerIndex.toFixed(2) : '—',
      sub: 'Depth × duration pain',
    },
  ];

  return (
    <div data-testid="ch4-portfolio-passport-v2">
      <EditorialExhibit
        id="ch4-portfolio-passport-v2"
        title="Portfolio Passport v2 & Multi-Ticker Integrity"
        subtitle="Cross-sectional breadth, concentration resilience, rate-matched entry skill, and cryptographic provenance exported by Stage 2."
      >
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-hairline border border-hairline">
            {kpis.map((item) => (
              <div key={item.label} className="bg-surface p-3.5 space-y-1 min-w-0">
                <div className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                  <span className="truncate">{item.label}</span>
                  {item.termKey && (
                    <GlossaryTerm
                      termKey={item.termKey}
                      iconOnly
                      liveValue={item.value}
                    />
                  )}
                </div>
                <div className="font-mono text-lg font-medium tabular-nums leading-tight text-text">
                  {item.value}
                </div>
                <div className="font-mono text-[10.5px] text-text-2 truncate tabular-nums">
                  {item.sub}
                </div>
              </div>
            ))}
          </div>

          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-hairline font-mono text-[10px] uppercase tracking-[0.05em] text-text-3">
                <th className="py-1.5 pr-3 font-normal">Provenance Field</th>
                <th className="py-1.5 pl-3 text-right font-normal">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline border-b border-hairline">
              <tr>
                <td className="py-2 pr-3 text-text-2">
                  Evaluation Profile SHA-256
                </td>
                <td
                  className="py-2 pl-3 text-right font-mono text-[11px] text-text tabular-nums"
                  title={snapshot.evaluationProfileSha256 ?? undefined}
                >
                  {shortenDigest(snapshot.evaluationProfileSha256, 12)}
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3 text-text-2">Gate Profile SHA-256</td>
                <td
                  className="py-2 pl-3 text-right font-mono text-[11px] text-text tabular-nums"
                  title={snapshot.gateProfileSha256 ?? undefined}
                >
                  {shortenDigest(snapshot.gateProfileSha256, 12)}
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3 text-text-2">
                  CPU FP64 Receipt SHA-256
                </td>
                <td
                  className="py-2 pl-3 text-right font-mono text-[11px] text-text tabular-nums"
                  title={snapshot.portfolioCpuFp64ReceiptSha256 ?? undefined}
                >
                  {shortenDigest(snapshot.portfolioCpuFp64ReceiptSha256, 12)}
                </td>
              </tr>
              <tr>
                <td className="py-2 pr-3 text-text-2">Entity-Split OOS</td>
                <td className="py-2 pl-3 text-right">
                  {snapshot.isPooledMl ||
                  snapshot.entitySplitOosPassed !== null ? (
                    <StatusWord
                      tone={
                        snapshot.entitySplitOosPassed === true
                          ? 'good'
                          : snapshot.entitySplitOosPassed === false
                            ? 'bad'
                            : 'warn'
                      }
                    >
                      {snapshot.entitySplitOosPassed === true
                        ? 'Pass'
                        : snapshot.entitySplitOosPassed === false
                          ? 'Fail'
                          : 'Pending'}
                    </StatusWord>
                  ) : (
                    <StatusWord tone="muted">Not applicable</StatusWord>
                  )}
                </td>
              </tr>
            </tbody>
          </table>

          {!snapshot.isMultiTicker && (
            <EditorialNote label="Single-ticker run:">
              Multi-ticker portfolio fields (effective sample size, same-date
              correlation, cross-sectional Half A / Half B Profit Factor, and
              CPU FP64 receipt digests) populate automatically on Stage 2
              portfolio backtest exports.
            </EditorialNote>
          )}
        </div>
      </EditorialExhibit>
    </div>
  );
}
