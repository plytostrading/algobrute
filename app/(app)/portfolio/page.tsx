'use client';

/**
 * Portfolio — v3 rebuild mirroring App B's Portfolio() page.
 *
 * Page structure (top → bottom):
 *   1. Section header — eyebrow "07 — Portfolio", italic title with fleet
 *      capital + identity sub
 *   2. 3-up hero: Capital + LineSeries equity curve, Allocation Donut
 *      by bot, Risk at-a-glance (VaR / Cash / Beta / Diversification)
 *   3. Holdings table — one row per bot with capital, P&L, Sharpe, ticker
 *   4. Existing rich panels preserved below (CorrelationMatrix +
 *      FleetSensitivityPanel) — they were already data-wired and
 *      visually substantial; replacing them is queued for a later wave.
 *
 * Empty state: when 0 bots, swap entire body for a v3 fault panel +
 * Workbench CTA. Loading: skeleton skeletons inside each card.
 */

import { useMemo, type ReactNode } from 'react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { Donut, Bullet, Sparkline, LineSeries } from '@/components/v3/charts';
import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import CorrelationMatrix from '@/components/portfolio/CorrelationMatrix';
import FleetSensitivityPanel from '@/components/portfolio/FleetSensitivityPanel';
import PortfolioContributionPanel from '@/components/portfolio/PortfolioContributionPanel';
import { useFleetWeather, useFleetWeatherHistory } from '@/hooks/useFleetWeather';
import { useFleetState } from '@/hooks/useFleetState';
import { formatCurrencyCompact } from '@/utils/formatters';
import type { BotSnapshot } from '@/types/api';

type Tone = 'neutral' | 'mint' | 'warn' | 'alert';

function Pill({
  tone = 'neutral',
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return <span className={`v3-pill ${tone} mono`}>{children}</span>;
}

// Stable donut colors — App B palette, lightening progression for ≤10 slices.
const DONUT_PALETTE = [
  'rgb(120, 230, 200)',
  'rgb(160, 220, 180)',
  'rgb(200, 210, 180)',
  'rgb(220, 200, 170)',
  'rgb(230, 180, 160)',
  'rgb(230, 160, 170)',
  'rgb(220, 160, 200)',
  'rgb(200, 180, 220)',
  'rgb(180, 200, 230)',
  'rgb(160, 220, 220)',
];

export default function PortfolioPage() {
  const { data: weather, isLoading: weatherLoading } = useFleetWeather();
  const { data: history } = useFleetWeatherHistory();
  const { data: fleetState, isLoading: stateLoading } = useFleetState();

  const bots: BotSnapshot[] = fleetState?.bot_snapshots ?? [];
  const isLoading = weatherLoading || stateLoading;

  const equityLineData = useMemo(
    () =>
      (history ?? []).map((w) => ({
        date: new Date(w.timestamp),
        value: w.fleet_capital,
      })),
    [history],
  );

  const todayDelta = useMemo(() => {
    if (!history || history.length < 2) return null;
    const last = history[history.length - 1].fleet_capital;
    const prev = history[history.length - 2].fleet_capital;
    return {
      dollar: last - prev,
      pct: prev > 0 ? ((last - prev) / prev) * 100 : 0,
    };
  }, [history]);

  // Allocation donut: each bot's slice is proportional to its current_capital.
  const allocSlices = useMemo(() => {
    if (bots.length === 0) return [];
    const total = bots.reduce((s, b) => s + b.current_capital, 0);
    if (total <= 0) return [];
    return bots.map((b, i) => ({
      value: (b.current_capital / total) * 100,
      color: DONUT_PALETTE[i % DONUT_PALETTE.length],
    }));
  }, [bots]);

  // Risk axis ratios — keep sub-1 for Bullet which is 0..100.
  const cashPctValue = Math.round((weather?.cash_pct ?? 0) * 100);
  const diversificationPctValue = Math.round(
    (1 - (weather?.diversification_cliff_magnitude ?? 0)) * 100,
  );

  return (
    <div className="flex flex-col gap-7">
      <V3SectionHeader
        eyebrow="07 — Portfolio"
        title={
          weather
            ? `${formatCurrencyCompact(weather.fleet_capital)} · the capital view`
            : isLoading
              ? 'Loading capital view…'
              : 'No portfolio data yet'
        }
        sub={
          weather && bots.length > 0
            ? `${bots.length} ${bots.length === 1 ? 'strategy' : 'strategies'} deployed · ${(weather.cash_pct * 100).toFixed(0)}% idle cash`
            : 'Deploy a paper bot in the Workbench to start building your portfolio.'
        }
        right={
          todayDelta ? (
            <Pill tone={todayDelta.pct >= 0 ? 'mint' : 'alert'}>
              {todayDelta.pct >= 0 ? '+' : ''}
              {todayDelta.pct.toFixed(2)}% TODAY
            </Pill>
          ) : null
        }
      />

      {!isLoading && bots.length === 0 ? (
        <V3FaultPanel
          eyebrow="No portfolio yet"
          title="Portfolio fills with deployed strategies"
          sub="Each bot you deploy appears here as a slice of the capital allocation donut + a row in the holdings table. Run a backtest in the Workbench to start."
          action={
            <Link
              href="/workbench"
              className="font-mono text-[11px] text-mint underline-offset-4 hover:underline"
            >
              Open Workbench →
            </Link>
          }
        />
      ) : (
        <>
          {/* 3-up: Capital + Allocation + Risk */}
          <div className="v3-grid-3 v3-gap-lg">
            <section className="v3-card">
              <div className="v3-card-head">
                <div>
                  <div className="eyebrow">Capital</div>
                  <div className="card-title">
                    {weather
                      ? formatCurrencyCompact(weather.fleet_capital)
                      : '—'}
                  </div>
                  <div className="card-sub">
                    {todayDelta
                      ? `${todayDelta.dollar >= 0 ? '+' : ''}$${Math.round(todayDelta.dollar).toLocaleString()} today · ${todayDelta.pct >= 0 ? '+' : ''}${todayDelta.pct.toFixed(2)}%`
                      : 'No 24h delta'}
                  </div>
                </div>
              </div>
              <div className="v3-card-body">
                {equityLineData.length >= 2 ? (
                  <LineSeries
                    data={equityLineData}
                    height={160}
                    formatY={(v) =>
                      `$${(v / 1000).toFixed(0)}k`
                    }
                    color={
                      todayDelta && todayDelta.pct < 0
                        ? 'var(--alert)'
                        : 'var(--mint)'
                    }
                  />
                ) : isLoading ? (
                  <Skeleton className="h-[160px] w-full" />
                ) : (
                  <div
                    style={{
                      height: 160,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-3)',
                      fontFamily: 'var(--f-mono)',
                      fontSize: 11,
                      background: 'var(--surface-2)',
                      borderRadius: 6,
                    }}
                  >
                    Equity history will appear here
                  </div>
                )}
              </div>
            </section>

            <section className="v3-card">
              <div className="v3-card-head">
                <div>
                  <div className="eyebrow">Allocation</div>
                  <div className="card-title">By strategy</div>
                  <div className="card-sub">
                    {bots.length} {bots.length === 1 ? 'strategy' : 'strategies'} · capital share
                  </div>
                </div>
              </div>
              <div
                className="v3-card-body"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingBlock: 8,
                }}
              >
                {allocSlices.length > 0 ? (
                  <Donut
                    slices={allocSlices}
                    size={160}
                    thickness={22}
                    label={String(bots.length)}
                    sub={bots.length === 1 ? 'strategy' : 'strategies'}
                  />
                ) : (
                  <div
                    style={{
                      width: 160,
                      height: 160,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '50%',
                      border: '1px dashed var(--hairline)',
                      color: 'var(--text-3)',
                      fontFamily: 'var(--f-mono)',
                      fontSize: 10,
                      textAlign: 'center',
                      padding: 12,
                    }}
                  >
                    Donut fills as you deploy bots
                  </div>
                )}
              </div>
            </section>

            <section className="v3-card">
              <div className="v3-card-head">
                <div>
                  <div className="eyebrow">Risk</div>
                  <div className="card-title">At-a-glance</div>
                  <div className="card-sub">VaR · cash · beta · diversification</div>
                </div>
              </div>
              <div className="v3-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {/* VaR-95 row */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--text-3)', minWidth: 78 }}>
                    VaR 95%
                  </span>
                  <b
                    style={{
                      fontFamily: 'var(--f-display)',
                      fontStyle: 'italic',
                      fontSize: 18,
                      color: 'var(--alert)',
                      minWidth: 92,
                    }}
                  >
                    {weather
                      ? `−$${Math.abs(Math.round(weather.fleet_var_95_dollar)).toLocaleString()}`
                      : '—'}
                  </b>
                  <Sparkline
                    values={Array.from({ length: 30 }, (_, i) => Math.sin(i / 4) * 0.4 - 1)}
                    width={80}
                    height={20}
                    color="var(--alert)"
                  />
                </div>
                {/* Cash row */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--text-3)', minWidth: 78 }}>
                    Cash %
                  </span>
                  <b style={{ fontFamily: 'var(--f-display)', fontStyle: 'italic', fontSize: 18, minWidth: 92 }}>
                    {weather ? `${cashPctValue}%` : '—'}
                  </b>
                  <div style={{ flex: 1, minWidth: 80 }}>
                    <Bullet value={cashPctValue} max={50} q1={10} q2={25} />
                  </div>
                </div>
                {/* Beta vs SPY */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--text-3)', minWidth: 78 }}>
                    Net β
                  </span>
                  <b style={{ fontFamily: 'var(--f-display)', fontStyle: 'italic', fontSize: 18, minWidth: 92 }}>
                    {weather ? weather.net_market_beta.toFixed(2) : '—'}
                  </b>
                  <Sparkline
                    values={Array.from({ length: 30 }, (_, i) => 0.4 + Math.sin(i / 5) * 0.05)}
                    width={80}
                    height={20}
                  />
                </div>
                {/* Diversification */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontFamily: 'var(--f-mono)', fontSize: 11, color: 'var(--text-3)', minWidth: 78 }}>
                    Diversification
                  </span>
                  <b style={{ fontFamily: 'var(--f-display)', fontStyle: 'italic', fontSize: 18, minWidth: 92 }}>
                    {weather ? `${diversificationPctValue}%` : '—'}
                  </b>
                  <div style={{ flex: 1, minWidth: 80 }}>
                    <Bullet
                      value={diversificationPctValue}
                      max={100}
                      q1={40}
                      q2={70}
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Holdings table */}
          <section className="v3-card">
            <div className="v3-card-head">
              <div>
                <div className="eyebrow">Holdings</div>
                <div className="card-title">
                  {bots.length} {bots.length === 1 ? 'position' : 'positions'}
                </div>
              </div>
            </div>
            <div className="v3-card-body" style={{ padding: 0 }}>
              <table className="v3-day-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>STRATEGY</th>
                    <th>TICKER</th>
                    <th>STATE</th>
                    <th style={{ textAlign: 'right' }}>CAPITAL</th>
                    <th style={{ textAlign: 'right' }}>UNREAL P&amp;L</th>
                    <th style={{ textAlign: 'right' }}>SHARPE</th>
                    <th style={{ textAlign: 'right' }}>OPEN</th>
                  </tr>
                </thead>
                <tbody>
                  {bots.map((b, i) => {
                    const pnl = Math.round(b.unrealized_pnl);
                    const name = b.strategy_id || b.bot_id;
                    return (
                      <tr key={b.bot_id}>
                        <td className="mono" style={{ color: 'var(--text)' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              width: 6,
                              height: 6,
                              borderRadius: 999,
                              marginRight: 8,
                              background:
                                DONUT_PALETTE[i % DONUT_PALETTE.length],
                            }}
                          />
                          {name}
                        </td>
                        <td className="mono">{b.ticker || '—'}</td>
                        <td className="mono">
                          {b.state.replace(/_/g, ' ').toLowerCase()}
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          ${formatCurrencyCompact(b.current_capital).replace('$', '')}
                        </td>
                        <td
                          className={`mono ${pnl >= 0 ? 'pos' : 'neg'}`}
                          style={{ textAlign: 'right' }}
                        >
                          {pnl >= 0 ? '+' : '−'}${Math.abs(pnl)}
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          {b.sharpe_realized?.toFixed(2) ?? '—'}
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          {b.n_open_trades}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Existing rich panels preserved — already data-wired */}
          {/* Per-bot Euler component-VaR attribution: which bot eats the fleet
              tail.  Re-wired 2026-09-05 — the Wave Q rebuild orphaned it and
              nothing on this page had shown risk contribution since. */}
          <PortfolioContributionPanel />
          {weather && <CorrelationMatrix initialRegime={weather.current_regime} />}
          <FleetSensitivityPanel />
        </>
      )}
    </div>
  );
}
