'use client';

/**
 * ReliabilityChapter — drill-down body for the "Is the edge real, or are
 * we just lucky?" chapter. Direct port of App B's SkillAttribution
 * (insights.jsx ~line 319), wired to real BacktestExportReport data.
 *
 * Composition:
 *   - Section head with eyebrow + italic display question
 *   - AI-style summary card (uses real report.executive_summary fields)
 *   - Skill grid: overall 6-axis radar (PSR / DSR / Path Cons. / Anti-Ofit /
 *     Reliability / Boot CI) + per-axis legend with mint/warn/alert
 *     thresholds
 *   - Per-regime mini-radars from real risk_rules_by_regime
 */

import { useMemo } from 'react';
import { SkillRadar, ScaleBar } from '@/components/v3/charts';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useBacktestExport,
  useBacktestTrades,
} from '@/hooks/useBacktestWorkflow';
import type { TradeRecord, Regime } from '@/types/api';

const REGIME_META: Record<
  string,
  { name: string; color: string; key: string }
> = {
  LOW_VOL: { name: 'Low Vol', color: 'oklch(0.78 0.10 220)', key: 'lowvol' },
  NORMAL: { name: 'Normal', color: 'var(--mint)', key: 'normal' },
  HIGH_VOL: { name: 'Elevated Vol', color: 'var(--warn)', key: 'elev' },
  CRISIS: { name: 'Crisis', color: 'var(--alert)', key: 'crisis' },
};

const REGIME_FROM_INT: Record<number, keyof typeof REGIME_META> = {
  0: 'LOW_VOL',
  1: 'NORMAL',
  2: 'HIGH_VOL',
  3: 'CRISIS',
};

function regimeKey(r: Regime | string | null | undefined): string {
  if (r == null) return 'NORMAL';
  if (typeof r === 'number') return REGIME_FROM_INT[r] ?? 'NORMAL';
  return r;
}

interface ReliabilityChapterProps {
  jobId: string | null;
}

export function ReliabilityChapter({ jobId }: ReliabilityChapterProps) {
  const { data: report, isLoading } = useBacktestExport(jobId, !!jobId);
  const { data: trades = [] } = useBacktestTrades(jobId, !!jobId);
  const s = report?.executive_summary;

  // Overall skill axes — derive 0-100 score for each from real metrics.
  // Each axis uses a sensible normalisation when the underlying metric
  // has a different natural range; "missing" → 50 default placeholder.
  const overallAxes = useMemo(() => {
    if (!s) {
      return [
        { label: 'PSR', v: 50 },
        { label: 'DSR', v: 50 },
        { label: 'PATH CONS.', v: 50 },
        { label: 'ANTI-OFIT', v: 50 },
        { label: 'RELIABILITY', v: 50 },
        { label: 'BOOT CI', v: 50 },
      ];
    }
    return [
      {
        label: 'PSR',
        v: s.reliability_score != null
          ? Math.round(s.reliability_score * 100)
          : 50,
      },
      {
        label: 'DSR',
        v: s.pbo_probability != null
          ? Math.round((1 - s.pbo_probability) * 100)
          : 50,
      },
      {
        label: 'PATH CONS.',
        v: s.path_consistency != null
          ? Math.round(s.path_consistency * 100)
          : 50,
      },
      {
        label: 'ANTI-OFIT',
        v: s.mc_overall_p_value != null
          ? Math.round((1 - s.mc_overall_p_value) * 100)
          : 50,
      },
      {
        label: 'RELIABILITY',
        v: s.reliability_score != null
          ? Math.round(s.reliability_score * 100)
          : 50,
      },
      {
        label: 'BOOT CI',
        v: report?.bootstrap_analysis != null &&
          report.bootstrap_analysis.ci_lower > 0
          ? Math.min(
              100,
              Math.round(report.bootstrap_analysis.ci_lower * 60),
            )
          : 50,
      },
    ];
  }, [s, report?.bootstrap_analysis]);

  // Per-regime stats from real trades grouped by entry_regime.
  const byRegime = useMemo(() => {
    const groups = new Map<string, TradeRecord[]>();
    for (const t of trades) {
      const key = regimeKey(t.entry_regime);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    }
    const out: Array<{
      key: string;
      name: string;
      color: string;
      regimeKey: string;
      n: number;
      winRate: number;
      avgReturn: number;
      maxMAE: number;
      qualified: boolean;
    }> = [];
    for (const [regimeName, meta] of Object.entries(REGIME_META)) {
      const rt = groups.get(regimeName) ?? [];
      const wins = rt.filter(
        (t) => t.realized_pnl_pct != null && t.realized_pnl_pct > 0,
      );
      const avgReturn =
        rt.length > 0
          ? rt.reduce((s, t) => s + (t.realized_pnl_pct ?? 0), 0) / rt.length
          : 0;
      const maxMAE =
        rt.length > 0 ? Math.min(...rt.map((t) => t.mae_pct ?? 0)) : 0;
      out.push({
        key: regimeName,
        name: meta.name,
        color: meta.color,
        regimeKey: meta.key,
        n: rt.length,
        winRate: rt.length > 0 ? wins.length / rt.length : 0,
        avgReturn,
        maxMAE,
        // "qualified" follows App B: crisis never qualified; others qualified if sample > 0
        qualified: regimeName !== 'CRISIS' && rt.length > 0,
      });
    }
    return out;
  }, [trades]);

  if (isLoading) {
    return (
      <section className="ir-section">
        <Skeleton className="h-[420px] w-full" />
      </section>
    );
  }

  return (
    <section className="ir-section">
      <div className="ir-section-head">
        <div>
          <div className="eyebrow">Skill vs Luck</div>
          <h2 className="ir-h2">Is this edge real, or are we just lucky?</h2>
        </div>
      </div>

      {/* AI-style summary */}
      <div className="v3-card" style={{ borderLeft: '2px solid var(--mint)' }}>
        <div className="v3-card-body">
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Reliability summary
          </div>
          <p
            style={{
              fontFamily: 'var(--f-display)',
              fontStyle: 'italic',
              fontSize: 16,
              lineHeight: 1.5,
              color: 'var(--text)',
              margin: 0,
            }}
          >
            {(() => {
              const passing = overallAxes.filter((a) => a.v >= 70).length;
              const weakest = overallAxes.reduce((min, a) =>
                a.v < min.v ? a : min,
              );
              return `${passing} of ${overallAxes.length} axes clear the 70-line. The weakest axis is ${weakest.label} at ${weakest.v} — review whether the edge holds under the conditions that axis measures.`;
            })()}
          </p>
        </div>
      </div>

      {/* Skill grid */}
      <div className="ir-skill-grid">
        <div className="ir-skill-overall">
          <SkillRadar axes={overallAxes} size={280} color="var(--mint)" />
          <div className="ir-skill-legend">
            {overallAxes.map((a) => (
              <div key={a.label} className="ir-skill-leg-row">
                <span>{a.label}</span>
                <span
                  className={`val ${
                    a.v >= 75 ? 'mint' : a.v >= 50 ? 'warn' : 'alert'
                  }`}
                >
                  {a.v}/100
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="ir-skill-regimes">
          <div className="eyebrow">Per regime · only qualified ones used live</div>
          <div className="ir-skill-regime-grid">
            {byRegime.map((r) => {
              const axes = [
                { label: 'WIN', v: Math.round(r.winRate * 100) },
                {
                  label: 'AVG RET',
                  v: Math.round(50 + 50 * Math.tanh(r.avgReturn / 2)),
                },
                {
                  label: 'ANTI-DD',
                  v: Math.max(
                    0,
                    Math.min(100, Math.round((1 + r.maxMAE / 10) * 100)),
                  ),
                },
                {
                  label: 'TRADES',
                  v: Math.min(100, Math.round(r.n * 2)),
                },
              ];
              return (
                <div
                  key={r.key}
                  className={`ir-mini-radar ${r.qualified ? '' : 'disqualified'}`}
                >
                  <div className="ir-mini-radar-head">
                    <span className={`vr-regime-badge r-${r.regimeKey}`}>
                      {r.name}
                    </span>
                    <span
                      style={{
                        fontFamily: 'var(--f-mono)',
                        fontSize: 10,
                        color: 'var(--text-3)',
                      }}
                    >
                      n={r.n}
                    </span>
                  </div>
                  <SkillRadar
                    axes={axes}
                    size={150}
                    color={r.color}
                    showLabels={false}
                  />
                  <div className="ir-mini-radar-foot">
                    {r.qualified ? (
                      <span
                        style={{
                          color: 'var(--mint)',
                          fontSize: 10,
                          fontFamily: 'var(--f-mono)',
                        }}
                      >
                        QUALIFIED
                      </span>
                    ) : (
                      <span
                        style={{
                          color: 'var(--alert)',
                          fontSize: 10,
                          fontFamily: 'var(--f-mono)',
                        }}
                      >
                        NOT QUALIFIED
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bootstrap Sharpe CI — moved here from the Distribution chapter
          because it answers "is the edge real?" not "what's the shape
          of the edge?". Pairs with the BOOT_CI axis on the overall
          radar above and gives the actual interval, not just a score. */}
      {report?.bootstrap_analysis && s?.sharpe_ratio != null && (
        <div className="ir-bootstrap-card">
          <div className="ir-card-head">
            <div>
              <div className="eyebrow">Bootstrap Sharpe confidence</div>
              <div className="ir-card-title">
                95% CI · stationary bootstrap ·{' '}
                {report.bootstrap_analysis.n_replicates.toLocaleString()}{' '}
                replicates
                <span
                  style={{
                    color: 'var(--text-3)',
                    fontSize: 12,
                    marginLeft: 8,
                  }}
                >
                  block length {report.bootstrap_analysis.optimal_block_length}{' '}
                  bars
                </span>
              </div>
            </div>
          </div>
          <ScaleBar
            value={report.bootstrap_analysis.observed_sharpe}
            min={Math.min(-0.5, report.bootstrap_analysis.ci_lower - 0.2)}
            max={Math.max(2.5, report.bootstrap_analysis.ci_upper + 0.2)}
            markers={['−0.5', '0', '1.0', '2.0', '2.5']}
            thresholds={[
              { at: 0, label: 'zero', color: 'var(--alert)' },
              {
                at: report.bootstrap_analysis.ci_lower,
                label: 'CI lo',
                color: 'var(--warn)',
              },
              {
                at: report.bootstrap_analysis.ci_upper,
                label: 'CI hi',
                color: 'var(--mint)',
              },
            ]}
            color="var(--mint)"
            label={report.bootstrap_analysis.observed_sharpe.toFixed(2)}
          />
          <div className="ir-bootstrap-stats">
            {[
              [
                'Observed Sharpe',
                report.bootstrap_analysis.observed_sharpe.toFixed(2),
                'mint',
              ],
              [
                'CI Lower (BCa)',
                report.bootstrap_analysis.ci_lower.toFixed(2),
                report.bootstrap_analysis.ci_lower > 0 ? 'mint' : 'warn',
              ],
              [
                'CI Upper (BCa)',
                report.bootstrap_analysis.ci_upper.toFixed(2),
                'mint',
              ],
              [
                'Excludes zero',
                report.bootstrap_analysis.ci_excludes_zero ? '✓ Yes' : '✕ No',
                report.bootstrap_analysis.ci_excludes_zero ? 'mint' : 'warn',
              ],
              [
                'Bootstrap mean',
                report.bootstrap_analysis.bootstrap_mean.toFixed(2),
                '',
              ],
              [
                'Bootstrap std',
                report.bootstrap_analysis.bootstrap_std.toFixed(2),
                '',
              ],
              [
                'CI width',
                report.bootstrap_analysis.ci_width.toFixed(2),
                '',
              ],
              [
                'Confidence',
                `${(report.bootstrap_analysis.confidence_level * 100).toFixed(0)}%`,
                '',
              ],
            ].map((c, i) => (
              <div key={i} className="ir-boot-cell">
                <div className="lbl">{c[0]}</div>
                <div className={`val ${c[2] || ''}`}>{c[1]}</div>
              </div>
            ))}
          </div>
          <p
            style={{
              fontFamily: 'var(--f-display)',
              fontStyle: 'italic',
              fontSize: 13,
              lineHeight: 1.5,
              color: 'var(--text)',
              margin: 0,
            }}
          >
            {report.bootstrap_analysis.ci_excludes_zero
              ? `The 95% CI for Sharpe excludes zero — at this sample size the edge is unlikely to be pure luck.`
              : `The 95% CI for Sharpe includes zero — at this sample size the edge could be explained by chance. Larger out-of-sample evidence needed before live deployment.`}
          </p>
        </div>
      )}
    </section>
  );
}
