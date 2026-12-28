'use client';

/**
 * RegimesChapter — drill-down body for "Where does the edge actually
 * live?" Direct port of App B's RegimePerformanceSection (insights.jsx
 * ~line 393), wired to real trades grouped by entry_regime.
 *
 * Composition:
 *   - AI summary describing where the edge lives
 *   - Per-regime stats table (Trades / Win% / Avg Ret / Sharpe / Avg bars / Status)
 *   - 4 distribution bar charts:
 *       Win rate by regime (vs 50% midpoint)
 *       Avg return per trade (diverging around zero)
 *       Trade duration (bars)
 *       Max intra-trade drawdown (MAE)
 */

import { useMemo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useBacktestTrades } from '@/hooks/useBacktestWorkflow';
import { useReferencePrice } from '@/hooks/useFleetJourney';
import { ReferencePriceChart } from '@/components/fleet-journey/ReferencePriceChart';
import type {
  BacktestJobSummary,
  TradeRecord,
  Regime,
} from '@/types/api';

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

interface RegimesChapterProps {
  jobId: string | null;
  backtest: BacktestJobSummary | null;
}

export function RegimesChapter({ jobId, backtest }: RegimesChapterProps) {
  const { data: trades = [], isLoading } = useBacktestTrades(jobId, !!jobId);

  // Window for the price chart spans the backtest's full date range,
  // clamped to a reasonable upper bound to keep the query responsive.
  const windowDays = useMemo(() => {
    if (!backtest) return 365;
    const start = new Date(backtest.start_date).getTime();
    const end = new Date(backtest.end_date).getTime();
    const days = Math.max(30, Math.floor((end - start) / (24 * 3600 * 1000)));
    return Math.min(days, 365 * 10);
  }, [backtest]);

  // Reference price + regime overlays for the backtest's own ticker.
  // ReferencePriceChart's internal TickerPicker lets the user swap to
  // SPY (always added) or any other ticker passed via fleetTickers.
  const refPrice = useReferencePrice(
    backtest?.ticker ?? null,
    windowDays,
    !!backtest?.ticker,
  );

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
      sharpe: number;
      avgBars: number;
      maxMAE: number;
      qualified: boolean;
    }> = [];
    for (const [regimeName, meta] of Object.entries(REGIME_META)) {
      const rt = groups.get(regimeName) ?? [];
      const wins = rt.filter(
        (t) => t.realized_pnl_pct != null && t.realized_pnl_pct > 0,
      );
      const returns = rt
        .map((t) => t.realized_pnl_pct)
        .filter((v): v is number => v != null);
      const avgReturn =
        returns.length > 0
          ? returns.reduce((s, r) => s + r, 0) / returns.length
          : 0;
      // Annualised Sharpe proxy = mean / std × sqrt(252) — but per-trade
      // here. Crude: meanRet / stdRet (per-trade Sharpe).
      const mean = avgReturn;
      const variance =
        returns.length > 1
          ? returns.reduce((s, r) => s + (r - mean) ** 2, 0) /
            (returns.length - 1)
          : 1;
      const std = Math.sqrt(variance) || 1;
      const sharpe = mean / std;
      const bars = rt
        .map((t) => t.holding_bars)
        .filter((v): v is number => v != null);
      const avgBars =
        bars.length > 0 ? bars.reduce((s, b) => s + b, 0) / bars.length : 0;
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
        sharpe,
        avgBars,
        maxMAE,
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

  const totalTrades = byRegime.reduce((s, r) => s + r.n, 0);
  const dominantRegime = byRegime.reduce(
    (max, r) => (r.n > max.n ? r : max),
    byRegime[0],
  );

  return (
    <section className="ir-section">
      <div className="ir-section-head">
        <div>
          <div className="eyebrow">Regime performance</div>
          <h2 className="ir-h2">Where the edge actually lives</h2>
        </div>
      </div>

      {/* Market-context chart — price colored by THIS TICKER'S OWN regime,
          with macro/sector regime ribbons stacked above. Picker switches
          among the backtest's ticker and SPY (and any future fleet
          tickers). Same component the Fleet Journey page uses, so the
          regime story reads consistently across surfaces. */}
      {backtest?.ticker ? (
        <ReferencePriceChart
          data={refPrice.data ?? null}
          fleetTickers={[backtest.ticker]}
          windowDays={windowDays}
        />
      ) : null}

      <div
        className="v3-card"
        style={{ borderLeft: '2px solid var(--warn)' }}
      >
        <div className="v3-card-body">
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Regime breakdown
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
            {dominantRegime != null
              ? `${((dominantRegime.n / Math.max(1, totalTrades)) * 100).toFixed(0)}% of all trades happened in ${dominantRegime.name}. If that regime is rare in the next 6 months, performance will degrade proportionally. ${byRegime.find((r) => r.key === 'CRISIS')?.n ?? 0 > 0 ? 'Crisis regime is disqualified — live trading auto-abstains.' : ''}`
              : 'Insufficient trade sample to characterize regime performance.'}
          </p>
        </div>
      </div>

      <div className="ir-regime-perf">
        <table className="ir-table">
          <thead>
            <tr>
              <th>Regime</th>
              <th>Trades</th>
              <th>Win %</th>
              <th>Avg ret</th>
              <th>Sharpe</th>
              <th>Avg bars</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {byRegime.map((r) => (
              <tr key={r.key}>
                <td>
                  <span className={`vr-regime-badge r-${r.regimeKey}`}>{r.name}</span>
                </td>
                <td className="mono">{r.n}</td>
                <td className={`mono ${r.winRate > 0.5 ? 'pos' : 'neg'}`}>
                  {(r.winRate * 100).toFixed(1)}%
                </td>
                <td className={`mono ${r.avgReturn >= 0 ? 'pos' : 'neg'}`}>
                  {r.avgReturn >= 0 ? '+' : ''}
                  {r.avgReturn.toFixed(2)}%
                </td>
                <td className="mono">{r.sharpe.toFixed(2)}</td>
                <td className="mono">{r.avgBars.toFixed(0)}</td>
                <td>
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
                      ABSTAIN
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="ir-distrib-grid">
          {/* Win rate by regime — vs 50% midpoint */}
          <div className="ir-distrib-tile">
            <div className="eyebrow">Win rate by regime</div>
            <div className="ir-bar-distrib">
              {byRegime.map((r) => (
                <div key={r.key} className="ir-distrib-row">
                  <span className="lbl">{r.name}</span>
                  <div className="ir-bar-rail">
                    <div
                      className="ir-bar-fill"
                      style={{ width: `${r.winRate * 100}%`, background: r.color }}
                    />
                    <span className="ir-bar-target" style={{ left: '50%' }} />
                  </div>
                  <span className={`val ${r.winRate > 0.5 ? 'pos' : 'neg'}`}>
                    {(r.winRate * 100).toFixed(0)}%
                  </span>
                </div>
              ))}
            </div>
            <div className="micro">Vertical line at 50% (random baseline)</div>
          </div>

          {/* Avg return — diverging around zero */}
          <div className="ir-distrib-tile">
            <div className="eyebrow">Avg return per trade · by regime</div>
            <div className="ir-bar-distrib">
              {byRegime.map((r) => {
                const max = 3;
                const pct = (Math.abs(r.avgReturn) / max) * 50;
                return (
                  <div key={r.key} className="ir-distrib-row">
                    <span className="lbl">{r.name}</span>
                    <div
                      className="ir-bar-rail"
                      style={{
                        background:
                          'linear-gradient(to right, color-mix(in oklch, var(--alert) 8%, transparent) 0%, var(--surface-3) 50%, color-mix(in oklch, var(--mint) 8%, transparent) 100%)',
                      }}
                    >
                      <div className="ir-bar-zero" />
                      <div
                        className="ir-bar-fill-c"
                        style={{
                          [r.avgReturn >= 0 ? 'left' : 'right']: '50%',
                          width: `${pct}%`,
                          background:
                            r.avgReturn >= 0 ? 'var(--mint)' : 'var(--alert)',
                        }}
                      />
                    </div>
                    <span className={`val ${r.avgReturn >= 0 ? 'pos' : 'neg'}`}>
                      {r.avgReturn >= 0 ? '+' : ''}
                      {r.avgReturn.toFixed(2)}%
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="micro">Diverging bars around zero</div>
          </div>

          {/* Trade duration */}
          <div className="ir-distrib-tile">
            <div className="eyebrow">Trade duration · by regime</div>
            <div className="ir-bar-distrib">
              {byRegime.map((r) => {
                const max = Math.max(
                  14,
                  ...byRegime.map((rr) => rr.avgBars),
                );
                return (
                  <div key={r.key} className="ir-distrib-row">
                    <span className="lbl">{r.name}</span>
                    <div className="ir-bar-rail">
                      <div
                        className="ir-bar-fill"
                        style={{
                          width: `${Math.min(100, (r.avgBars / max) * 100)}%`,
                          background: r.color,
                        }}
                      />
                    </div>
                    <span className="val">{r.avgBars.toFixed(0)} bars</span>
                  </div>
                );
              })}
            </div>
            <div className="micro">Higher = longer holds in that regime</div>
          </div>

          {/* MAE — max intra-trade drawdown */}
          <div className="ir-distrib-tile">
            <div className="eyebrow">Max intra-trade drawdown · by regime</div>
            <div className="ir-bar-distrib">
              {byRegime.map((r) => {
                const max = Math.max(
                  5,
                  ...byRegime.map((rr) => Math.abs(rr.maxMAE)),
                );
                return (
                  <div key={r.key} className="ir-distrib-row">
                    <span className="lbl">{r.name}</span>
                    <div className="ir-bar-rail">
                      <div
                        className="ir-bar-fill"
                        style={{
                          width: `${Math.min(100, (Math.abs(r.maxMAE) / max) * 100)}%`,
                          background: `color-mix(in oklch, var(--alert) 60%, ${r.color})`,
                        }}
                      />
                    </div>
                    <span className="val neg">{r.maxMAE.toFixed(2)}%</span>
                  </div>
                );
              })}
            </div>
            <div className="micro">
              MAE: worst mid-trade loss. Comfort with this = comfort with the
              stop.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
