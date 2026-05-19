'use client';

/**
 * TradesChapter — drill-down body for "Every trade, fully attributed."
 *
 * Closes out the last legacy-routed chapter on the Insights page
 * (previously rendered `JournalTab`). Direct port of App B's
 * `JournalSection` (insights.jsx ~659) onto the project's real
 * `TradeRecord[]` shape from `useBacktestTrades`, preserving the
 * narrative-led, magazine-style layout used by Performance / Regimes /
 * Distribution.
 *
 * Sections, top → bottom:
 *
 *   00 Section head ─ eyebrow "Journal" + ir-h2.
 *
 *   01 Narrative callout (v3-card) ─ plain-English summary of the
 *      closed-trade book: how many trades, win rate, net realized %,
 *      payoff asymmetry, and where the P&L came from.
 *
 *   02 5-cell KPI ribbon (ir-kpi-cell) ─ Total / Win rate / Net %
 *      / Avg win % / Avg loss %, recomputed against the active filter.
 *
 *   03 Filter row (regime + side) ─ ir-filter selects.
 *
 *   04 Journal table ─ ticker / side / entry-exit / qty / P&L /
 *      ret% / MFE / MAE / regime badge / exit reason. Paginated;
 *      first 28 visible by default with "show all" / "show fewer".
 *
 * Notes
 * -----
 * * TradeRecord.entry_regime is the 4-state Regime IntEnum (0=LOW_VOL,
 *   1=NORMAL, 2=HIGH_VOL/Elevated, 3=CRISIS). Mapping is identical to
 *   PerformanceChapter so badge colours stay coherent across chapters.
 * * P&L narrative is computed against realized_pnl_pct (per-trade
 *   return %), matching how DistributionChapter / PerformanceChapter
 *   summarise the book. We do not show $-denominated totals because
 *   the trade endpoint does not consistently carry notional sizing
 *   across all bot variants — realized_pnl_pct is the safe canonical.
 */

import { useMemo, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useBacktestTrades } from '@/hooks/useBacktestWorkflow';
import type { TradeRecord, Regime } from '@/types/api';

interface TradesChapterProps {
  jobId: string | null;
}

// ---------------------------------------------------------------------------
// Regime palette — keep in lock-step with PerformanceChapter / RegimesChapter
// ---------------------------------------------------------------------------

const REGIME_META: Record<
  string,
  { name: string; badge: 'lowvol' | 'normal' | 'elev' | 'crisis' }
> = {
  LOW_VOL: { name: 'Low Vol', badge: 'lowvol' },
  NORMAL: { name: 'Normal', badge: 'normal' },
  HIGH_VOL: { name: 'Elevated Vol', badge: 'elev' },
  CRISIS: { name: 'Crisis', badge: 'crisis' },
};

const REGIME_FROM_INT: Record<number, keyof typeof REGIME_META> = {
  0: 'LOW_VOL',
  1: 'NORMAL',
  2: 'HIGH_VOL',
  3: 'CRISIS',
};

function regimeKey(r: Regime | null | undefined): keyof typeof REGIME_META {
  if (r == null) return 'NORMAL';
  return REGIME_FROM_INT[r] ?? 'NORMAL';
}

// ---------------------------------------------------------------------------
// Filter options
// ---------------------------------------------------------------------------

type RegimeFilter = 'all' | keyof typeof REGIME_META;
type SideFilter = 'all' | 'long' | 'short';

const REGIME_OPTIONS: { key: RegimeFilter; label: string }[] = [
  { key: 'all', label: 'All regimes' },
  { key: 'LOW_VOL', label: 'Low Vol' },
  { key: 'NORMAL', label: 'Normal' },
  { key: 'HIGH_VOL', label: 'Elevated Vol' },
  { key: 'CRISIS', label: 'Crisis' },
];

const SIDE_OPTIONS: { key: SideFilter; label: string }[] = [
  { key: 'all', label: 'All sides' },
  { key: 'long', label: 'Long only' },
  { key: 'short', label: 'Short only' },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PREVIEW_ROWS = 28;

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}

function fmtPct(v: number | null | undefined, signed = true, decimals = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const sign = signed && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(decimals)}%`;
}

function fmtPrice(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `$${v.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function TradesChapter({ jobId }: TradesChapterProps) {
  const { data: trades = [], isLoading } = useBacktestTrades(jobId, !!jobId);

  const [regimeFilter, setRegimeFilter] = useState<RegimeFilter>('all');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [showAll, setShowAll] = useState(false);

  // Filtered + sorted view ──────────────────────────────────────────────────
  const filtered = useMemo<TradeRecord[]>(() => {
    const closed = trades.filter((t) => t.exit_date != null);
    const passing = closed.filter((t) => {
      if (regimeFilter !== 'all' && regimeKey(t.entry_regime) !== regimeFilter) {
        return false;
      }
      if (sideFilter !== 'all' && t.side !== sideFilter) return false;
      return true;
    });
    return [...passing].sort((a, b) => {
      const ax = a.exit_date ?? a.entry_date;
      const bx = b.exit_date ?? b.entry_date;
      return bx.localeCompare(ax);
    });
  }, [trades, regimeFilter, sideFilter]);

  // Stats over the active filter ────────────────────────────────────────────
  const stats = useMemo(() => {
    const pnls = filtered
      .map((t) => t.realized_pnl_pct)
      .filter((v): v is number => v != null);
    const wins = pnls.filter((v) => v > 0);
    const losses = pnls.filter((v) => v < 0);
    const total = filtered.length;
    const winRate = pnls.length ? wins.length / pnls.length : null;
    const netPct = pnls.reduce((s, v) => s + v, 0);
    const avgWin = wins.length ? wins.reduce((s, v) => s + v, 0) / wins.length : null;
    const avgLoss = losses.length ? losses.reduce((s, v) => s + v, 0) / losses.length : null;
    const payoff = avgWin != null && avgLoss != null && avgLoss !== 0
      ? avgWin / Math.abs(avgLoss)
      : null;
    return { total, pnls, wins, losses, winRate, netPct, avgWin, avgLoss, payoff };
  }, [filtered]);

  // Loading skeleton ────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <section className="ir-section">
        <Skeleton className="h-[600px] w-full" />
      </section>
    );
  }

  // Empty state ─────────────────────────────────────────────────────────────
  if (trades.length === 0) {
    return (
      <section className="ir-section">
        <div className="ir-section-head">
          <div>
            <div className="eyebrow">Journal</div>
            <h2 className="ir-h2">Every trade, fully attributed</h2>
          </div>
        </div>
        <div className="v3-card">
          <div className="v3-card-body">
            <p style={{ color: 'var(--text-3)', margin: 0 }}>
              No closed trades have been recorded for this backtest yet.
            </p>
          </div>
        </div>
      </section>
    );
  }

  // Narrative ───────────────────────────────────────────────────────────────
  const narrative = (() => {
    if (stats.pnls.length === 0) {
      return 'No closed trades match the current filter. Loosen the regime or side selector to see entries.';
    }
    const wrPart =
      stats.winRate != null
        ? `${(stats.winRate * 100).toFixed(1)}% of the ${stats.total} closed trades were winners`
        : `${stats.total} closed trades recorded`;
    const netPart =
      stats.netPct >= 0
        ? `summing to a gross +${stats.netPct.toFixed(1)}% across the book`
        : `summing to a gross ${stats.netPct.toFixed(1)}% across the book`;
    const payoffPart =
      stats.payoff != null
        ? stats.payoff >= 1.2
          ? `Winners are meaningfully bigger than losers (${stats.payoff.toFixed(2)}× payoff) — the strategy is being paid for the trades it gets right.`
          : stats.payoff >= 0.8
            ? `Winners and losers are roughly the same size (${stats.payoff.toFixed(2)}× payoff) — the edge is in frequency, not magnitude.`
            : `Losers are larger than winners (${stats.payoff.toFixed(2)}× payoff) — win-rate is doing the work; tighten exits before scaling.`
        : '';
    return `${wrPart}, ${netPart}. ${payoffPart}`.trim();
  })();

  const visibleTrades = showAll ? filtered : filtered.slice(0, PREVIEW_ROWS);

  return (
    <section className="ir-section">
      <div className="ir-section-head">
        <div>
          <div className="eyebrow">Journal</div>
          <h2 className="ir-h2">Every trade, fully attributed</h2>
        </div>
      </div>

      {/* ── 01 Narrative callout ───────────────────────────────────────── */}
      <div
        className="v3-card"
        style={{ borderLeft: '2px solid var(--mint)' }}
      >
        <div className="v3-card-body">
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Journal narrative
          </div>
          <p
            style={{
              fontFamily: 'var(--f-display)',
              fontStyle: 'italic',
              fontSize: 15,
              lineHeight: 1.55,
              color: 'var(--text)',
              margin: 0,
            }}
          >
            {narrative}
          </p>
          <div className="ir-refs">
            <span>{stats.total} closed trades</span>
            <span>
              {stats.wins.length} wins · {stats.losses.length} losses
            </span>
            <span>
              {stats.winRate != null
                ? `${(stats.winRate * 100).toFixed(1)}% win-rate`
                : 'win-rate —'}
            </span>
            <span>
              {stats.netPct >= 0 ? '+' : ''}
              {stats.netPct.toFixed(1)}% gross realized
            </span>
          </div>
        </div>
      </div>

      {/* ── 02 KPI ribbon ──────────────────────────────────────────────── */}
      <div
        className="ir-trades-kpis"
        role="list"
        aria-label="Journal summary"
      >
        <div className="ir-kpi-cell" role="listitem">
          <div className="ir-kpi-lbl">Total trades</div>
          <div className="ir-kpi-val">{stats.total}</div>
        </div>
        <div className="ir-kpi-cell" role="listitem">
          <div className="ir-kpi-lbl">Win rate</div>
          <div
            className={`ir-kpi-val ${
              stats.winRate != null && stats.winRate >= 0.5 ? 'mint' : ''
            }`}
          >
            {stats.winRate != null
              ? `${(stats.winRate * 100).toFixed(1)}%`
              : '—'}
          </div>
        </div>
        <div className="ir-kpi-cell" role="listitem">
          <div className="ir-kpi-lbl">Net realized</div>
          <div
            className={`ir-kpi-val ${
              stats.netPct >= 0 ? 'mint' : 'alert'
            }`}
          >
            {stats.netPct >= 0 ? '+' : ''}
            {stats.netPct.toFixed(1)}%
          </div>
        </div>
        <div className="ir-kpi-cell" role="listitem">
          <div className="ir-kpi-lbl">Avg win</div>
          <div className="ir-kpi-val mint">
            {stats.avgWin != null ? `+${stats.avgWin.toFixed(2)}%` : '—'}
          </div>
        </div>
        <div className="ir-kpi-cell" role="listitem">
          <div className="ir-kpi-lbl">Avg loss</div>
          <div className="ir-kpi-val alert">
            {stats.avgLoss != null ? `${stats.avgLoss.toFixed(2)}%` : '—'}
          </div>
        </div>
      </div>

      {/* ── 03 Filter row ──────────────────────────────────────────────── */}
      <div className="ir-trades-filters">
        <label className="ir-trades-filter">
          <span className="eyebrow">Regime</span>
          <select
            className="ir-trades-select"
            value={regimeFilter}
            onChange={(e) => {
              setRegimeFilter(e.target.value as RegimeFilter);
              setShowAll(false);
            }}
          >
            {REGIME_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="ir-trades-filter">
          <span className="eyebrow">Side</span>
          <select
            className="ir-trades-select"
            value={sideFilter}
            onChange={(e) => {
              setSideFilter(e.target.value as SideFilter);
              setShowAll(false);
            }}
          >
            {SIDE_OPTIONS.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <span className="ir-trades-count">
          {filtered.length === trades.length
            ? `${filtered.length} trades`
            : `${filtered.length} of ${trades.filter((t) => t.exit_date != null).length} trades`}
        </span>
      </div>

      {/* ── 04 Journal table ───────────────────────────────────────────── */}
      <div className="ir-trades-wrap">
        {filtered.length === 0 ? (
          <div className="ir-trades-empty">
            No trades match the current filter.
          </div>
        ) : (
          <table className="ir-table">
            <thead>
              <tr>
                <th>Ticker</th>
                <th>Side</th>
                <th style={{ textAlign: 'right' }}>Qty</th>
                <th>Entry</th>
                <th>Exit</th>
                <th style={{ textAlign: 'right' }}>Entry $</th>
                <th style={{ textAlign: 'right' }}>Exit $</th>
                <th style={{ textAlign: 'right' }}>Bars</th>
                <th style={{ textAlign: 'right' }}>Return</th>
                <th style={{ textAlign: 'right' }} title="Maximum Favorable Excursion">
                  MFE
                </th>
                <th style={{ textAlign: 'right' }} title="Maximum Adverse Excursion">
                  MAE
                </th>
                <th>Regime</th>
                <th>Exit reason</th>
              </tr>
            </thead>
            <tbody>
              {visibleTrades.map((t) => {
                const rk = regimeKey(t.entry_regime);
                const meta = REGIME_META[rk];
                const ret = t.realized_pnl_pct;
                const retClass = ret == null ? '' : ret >= 0 ? 'pos' : 'neg';
                return (
                  <tr key={t.trade_id}>
                    <td
                      className="mono"
                      style={{ color: 'var(--text)', fontWeight: 600 }}
                    >
                      {t.ticker}
                    </td>
                    <td>
                      <span
                        className={`ir-side ${t.side === 'long' ? 'long' : 'short'}`}
                      >
                        {t.side === 'long' ? 'LONG' : 'SHORT'}
                      </span>
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {t.quantity}
                    </td>
                    <td className="mono">{fmtDate(t.entry_date)}</td>
                    <td className="mono">{fmtDate(t.exit_date)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {fmtPrice(t.entry_price)}
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {fmtPrice(t.exit_price)}
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {t.holding_bars ?? '—'}
                    </td>
                    <td
                      className={`mono ${retClass}`}
                      style={{ textAlign: 'right' }}
                    >
                      {fmtPct(ret)}
                    </td>
                    <td className="mono pos" style={{ textAlign: 'right' }}>
                      {fmtPct(t.mfe_pct, false)}
                    </td>
                    <td className="mono neg" style={{ textAlign: 'right' }}>
                      {fmtPct(t.mae_pct, false)}
                    </td>
                    <td>
                      <span className={`vr-regime-badge r-${meta.badge}`}>
                        {meta.name}
                      </span>
                    </td>
                    <td
                      style={{
                        fontSize: 11,
                        color: 'var(--text-3)',
                        maxWidth: 180,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={t.exit_reason ?? undefined}
                    >
                      {t.exit_reason ?? '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {filtered.length > PREVIEW_ROWS && (
          <div className="ir-trades-foot">
            {showAll ? (
              <>
                Showing all {filtered.length} matching trades ·{' '}
                <button
                  className="v3-link"
                  type="button"
                  onClick={() => setShowAll(false)}
                >
                  show fewer
                </button>
              </>
            ) : (
              <>
                Showing {PREVIEW_ROWS} of {filtered.length} matching trades ·{' '}
                <button
                  className="v3-link"
                  type="button"
                  onClick={() => setShowAll(true)}
                >
                  show all
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
