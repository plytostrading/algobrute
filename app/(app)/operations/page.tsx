'use client';

/**
 * Operations — v3 rebuild mirroring App B's Operations() composition.
 *
 * Page structure:
 *   • Section header (eyebrow "03 — Operations" + italic title)
 *   • Tab strip: Fleet / Risk Dashboard / Monitoring (v3 underline tabs)
 *   • Fleet tab: bots sorted by urgency, grouped (circuit-breaker /
 *                paused / running) with BotRow detail per bot;
 *                empty state when 0 bots with v3 fault panel + CTA
 *   • Risk Dashboard tab: placeholder for next wave
 *   • Monitoring tab: placeholder for next wave
 *
 * Real-data hooks: useFleetState (bots), useFleetWeather (regime), all
 * with graceful empty/loading/error handling.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bullet, RadialBars } from '@/components/v3/charts';
import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useFleetState } from '@/hooks/useFleetState';
import { useFleetWeather } from '@/hooks/useFleetWeather';
import { useFleetAnalytics } from '@/hooks/useFleetAnalytics';
import { useFleetVar } from '@/hooks/useFleetVar';
import {
  formatCurrencyCompact,
  formatRelativeTimeFromISOString,
} from '@/utils/formatters';
import type { BotSnapshot, FleetWeatherReport, Regime } from '@/types/api';
import BotDetailDrawer from '@/components/operations/BotDetailDrawer';

// ---------------------------------------------------------------------------
// Regime label helper (Regime IntEnum → human-readable string)
// ---------------------------------------------------------------------------

const REGIME_LABELS: Record<Regime, string> = {
  0: 'LOW VOL',
  1: 'NORMAL',
  2: 'ELEVATED VOL',
  3: 'CRISIS',
};

function regimeLabel(r: Regime | undefined): string {
  if (r === undefined) return 'UNKNOWN';
  return REGIME_LABELS[r] ?? 'UNKNOWN';
}

// ---------------------------------------------------------------------------
// Atoms
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Bot grouping
// ---------------------------------------------------------------------------

type GroupKey = 'breaker' | 'paused' | 'running' | 'other';

// BotState values are lowercase per types/api.ts: 'active' | 'paused_*' |
// 'circuit_breaker' | 'ramping' | 'stopped'.
const URGENCY: Record<string, GroupKey> = {
  circuit_breaker: 'breaker',
  paused_user: 'paused',
  paused_regime: 'paused',
  paused_monitoring: 'paused',
  active: 'running',
  ramping: 'running',
  stopped: 'other',
};

function groupBots(bots: BotSnapshot[]): Record<GroupKey, BotSnapshot[]> {
  const out: Record<GroupKey, BotSnapshot[]> = {
    breaker: [],
    paused: [],
    running: [],
    other: [],
  };
  for (const b of bots) {
    const key = URGENCY[b.state] ?? 'other';
    out[key].push(b);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bot row (v3) + Bot group accordion
// ---------------------------------------------------------------------------

function BotRow({
  bot,
  onClick,
}: {
  bot: BotSnapshot;
  onClick: () => void;
}) {
  const state = bot.state.replace(/_/g, ' ').toLowerCase();
  const pnl = Math.round(bot.unrealized_pnl);
  const name = bot.strategy_id || bot.bot_id;
  const sharpe = bot.sharpe_realized ?? 0;
  const sizing = bot.state === 'active' ? 100 : bot.state === 'ramping' ? 50 : 0;
  return (
    <div
      className="bot-row"
      onClick={onClick}
      style={{ cursor: 'pointer' }}
    >
      <span className="dot">●</span>
      <div className="name">
        <span>{name}</span>
        <span className="state">{state}</span>
      </div>
      <div className="metric">
        <span className="lbl">capital</span>
        <b>${formatCurrencyCompact(bot.current_capital).replace('$', '')}</b>
      </div>
      <div className="metric">
        <span className="lbl">unreal P&amp;L</span>
        <b className={pnl >= 0 ? 'pos' : 'neg'}>
          {pnl >= 0 ? '+' : '−'}${Math.abs(pnl)}
        </b>
      </div>
      <div className="metric">
        <span className="lbl">Sharpe</span>
        <b>{sharpe.toFixed(2)}</b>
      </div>
      <div className="metric wide">
        <span className="lbl">Sizing</span>
        <Bullet value={sizing} max={100} q1={40} q2={80} />
      </div>
      {bot.drift_detected && <Pill tone="warn">drift</Pill>}
      {bot.n_open_trades > 0 && <Pill tone="mint">{bot.n_open_trades} open</Pill>}
      <span className="chevron">›</span>
    </div>
  );
}

function BotGroup({
  title,
  tone,
  count,
  forceOpen = false,
  lockedOpen = false,
  children,
}: {
  title: string;
  tone: Tone;
  count: number;
  forceOpen?: boolean;
  lockedOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(forceOpen);
  return (
    <div className="bot-group">
      <button
        className="bot-group-head"
        onClick={() => !lockedOpen && setOpen(!open)}
        disabled={lockedOpen}
      >
        <span className={`caret ${open ? 'open' : ''}`}>▸</span>
        <Pill tone={tone}>{title}</Pill>
        <span className="count">
          {count} bot{count !== 1 ? 's' : ''}
        </span>
        {lockedOpen && <span className="locked">always visible</span>}
      </button>
      {open && <div className="bot-group-body">{children}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fleet tab content
// ---------------------------------------------------------------------------

function FleetTabContent({
  bots,
  loading,
  onBotClick,
}: {
  bots: BotSnapshot[];
  loading: boolean;
  onBotClick: (botId: string) => void;
}) {
  const grouped = groupBots(bots);
  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  if (bots.length === 0) {
    return (
      <V3FaultPanel
        eyebrow="No fleet deployed"
        title="Operations is your fleet lifecycle dashboard"
        sub="Once you deploy a paper bot, this page shows it sorted by urgency — circuit breakers first, then paused bots, then running ones. Click any row for the full lifecycle drilldown."
        action={
          <div className="flex gap-3">
            <Link
              href="/workbench"
              className="v3-btn-primary"
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              Open Workbench →
            </Link>
            <Link
              href="/home"
              className="v3-btn-ghost"
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              Back to Home
            </Link>
          </div>
        }
      />
    );
  }
  return (
    <section className="v3-card">
      <div className="v3-card-head">
        <div>
          <div className="eyebrow">Your bots</div>
          <div className="card-title">
            {bots.length} {bots.length === 1 ? 'bot' : 'bots'} · grouped by urgency
          </div>
        </div>
      </div>
      <div className="v3-card-body">
        <BotGroup
          title="Risk Controls Active"
          tone="alert"
          count={grouped.breaker.length}
          forceOpen
          lockedOpen
        >
          {grouped.breaker.length === 0 ? (
            <div className="empty-row">
              No circuit breakers active. We&apos;re showing this row anyway because
              if it ever fires, you&apos;d want to know.
            </div>
          ) : (
            grouped.breaker.map((b) => (
              <BotRow key={b.bot_id} bot={b} onClick={() => onBotClick(b.bot_id)} />
            ))
          )}
        </BotGroup>

        {grouped.paused.length > 0 && (
          <BotGroup
            title="Paused / Standing Down"
            tone="warn"
            count={grouped.paused.length}
            forceOpen
          >
            {grouped.paused.map((b) => (
              <BotRow key={b.bot_id} bot={b} onClick={() => onBotClick(b.bot_id)} />
            ))}
          </BotGroup>
        )}

        {grouped.running.length > 0 && (
          <BotGroup
            title="In Operation"
            tone="mint"
            count={grouped.running.length}
            forceOpen
          >
            {grouped.running.map((b) => (
              <BotRow key={b.bot_id} bot={b} onClick={() => onBotClick(b.bot_id)} />
            ))}
          </BotGroup>
        )}

        {grouped.other.length > 0 && (
          <BotGroup title="Stopped" tone="neutral" count={grouped.other.length}>
            {grouped.other.map((b) => (
              <BotRow key={b.bot_id} bot={b} onClick={() => onBotClick(b.bot_id)} />
            ))}
          </BotGroup>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Risk Dashboard tab
// ---------------------------------------------------------------------------

function RiskCardSkeleton({ height = 120 }: { height?: number }) {
  return (
    <section className="v3-card">
      <div className="v3-card-body">
        <Skeleton style={{ height, width: '100%' }} />
      </div>
    </section>
  );
}

/**
 * Compute a 0–100 composite risk score from weather signals.
 *
 * Heuristic blend — VaR/CVaR/Beta normalized against rough headroom bands so
 * the radial composite stays readable. Lower score = lower aggregate risk.
 */
function composeRiskScores(
  weather: FleetWeatherReport,
): { composite: number; var95: number; cvar95: number; diversification: number } {
  const cap = weather.fleet_capital || 1;
  // VaR/CVaR are dollar amounts; express as % of fleet capital, capped.
  const varPct = Math.min(100, (Math.abs(weather.fleet_var_95_dollar) / cap) * 100 * 4);
  const cvarPct = Math.min(100, (Math.abs(weather.fleet_cvar_95_dollar) / cap) * 100 * 4);
  // diversification_cliff_magnitude is roughly 0..1; higher = more cliff risk
  const divPct = Math.min(100, weather.diversification_cliff_magnitude * 100);
  // Beta exposure — |β| of 1 = full market, scale to 0..100
  const betaPct = Math.min(100, Math.abs(weather.net_market_beta) * 60);
  const composite = Math.min(
    100,
    Math.round(varPct * 0.3 + cvarPct * 0.3 + divPct * 0.2 + betaPct * 0.2),
  );
  return {
    composite,
    var95: Math.round(varPct),
    cvar95: Math.round(cvarPct),
    diversification: Math.round(divPct),
  };
}

function RiskTabContent({
  bots,
  weather,
  weatherLoading,
  totalCapital,
}: {
  bots: BotSnapshot[];
  weather: FleetWeatherReport | undefined;
  weatherLoading: boolean;
  totalCapital: number;
}) {
  const { data: analytics } = useFleetAnalytics();
  const { data: varDetail } = useFleetVar();

  if (bots.length === 0 && !weatherLoading) {
    return (
      <V3FaultPanel
        eyebrow="No fleet deployed"
        title="Risk Dashboard appears once you deploy bots"
        sub="VaR, CVaR, beta, concentration, and per-bot risk attribution all need at least one live bot to compute. Deploy a paper bot in the Workbench to populate this surface."
        action={
          <div className="flex gap-3">
            <Link
              href="/workbench"
              className="v3-btn-primary"
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              Open Workbench →
            </Link>
          </div>
        }
      />
    );
  }

  if (weatherLoading || !weather) {
    return (
      <div className="flex flex-col gap-4">
        <RiskCardSkeleton height={240} />
        <div className="v3-grid-3 v3-gap-lg">
          <RiskCardSkeleton />
          <RiskCardSkeleton />
          <RiskCardSkeleton />
        </div>
        <RiskCardSkeleton height={140} />
        <RiskCardSkeleton height={180} />
      </div>
    );
  }

  const scores = composeRiskScores(weather);
  const deployedPct = Math.max(0, Math.min(100, (1 - weather.cash_pct) * 100));
  const cashPct = Math.max(0, Math.min(100, weather.cash_pct * 100));
  const enibPct = totalCapital > 0
    ? Math.max(0, Math.min(100, (weather.enib / totalCapital) * 100))
    : 0;

  // Per-bot risk-contribution proxy: capital share unless FleetRiskAttribution
  // gave us a better measure.
  const contributionMap = new Map<string, number>();
  if (analytics?.bot_contributions) {
    for (const b of analytics.bot_contributions) {
      contributionMap.set(b.bot_id, b.risk_contribution_pct);
    }
  }
  const totalBotCapital = bots.reduce((s, b) => s + b.current_capital, 0) || 1;
  const botsRanked = [...bots]
    .map((b) => {
      const fromAnalytics = contributionMap.get(b.bot_id);
      const proxy = (b.current_capital / totalBotCapital) * 100;
      return { bot: b, contribution: fromAnalytics ?? proxy };
    })
    .sort((a, b) => b.contribution - a.contribution);

  const radialRows = [
    { value: scores.composite, color: 'var(--mint)' },
    { value: scores.var95, color: 'var(--warn)' },
    { value: scores.cvar95, color: 'var(--alert)' },
    { value: scores.diversification, color: 'var(--pink)' },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Composite risk card */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Composite risk · weather</div>
            <div className="card-title">Fleet risk shape</div>
            <div className="card-sub">
              Radial bars rank composite, VaR-95, CVaR-95, and diversification
              cliff against headroom bands.
            </div>
          </div>
          <Pill tone={scores.composite < 50 ? 'mint' : scores.composite < 75 ? 'warn' : 'alert'}>
            score {scores.composite}
          </Pill>
        </div>
        <div className="v3-card-body">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '220px 1fr',
              gap: 24,
              alignItems: 'center',
            }}
          >
            <RadialBars rows={radialRows} size={200} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <RiskLegendRow
                color="var(--mint)"
                label="Composite"
                value={`${scores.composite}/100`}
              />
              <RiskLegendRow
                color="var(--warn)"
                label="VaR-95"
                value={`$${formatCurrencyCompact(weather.fleet_var_95_dollar).replace('$', '')}`}
              />
              <RiskLegendRow
                color="var(--alert)"
                label="CVaR-95"
                value={`$${formatCurrencyCompact(weather.fleet_cvar_95_dollar).replace('$', '')}`}
              />
              <RiskLegendRow
                color="var(--pink)"
                label="Diversification cliff"
                value={`${(weather.diversification_cliff_magnitude * 100).toFixed(1)}%`}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3-up KPI row */}
      <div className="v3-grid-3 v3-gap-lg">
        <section className="v3-card">
          <div className="v3-card-body">
            <div className="v3-stat-label">Fleet VaR-95 · 1d</div>
            <div className="v3-value warn">
              ${formatCurrencyCompact(weather.fleet_var_95_dollar).replace('$', '')}
            </div>
            <div className="micro" style={{ marginTop: 4 }}>
              {varDetail
                ? `${(varDetail.var_95_pct * 100).toFixed(2)}% · n_sim ${varDetail.n_simulations}`
                : `Monte Carlo · horizon 1d`}
            </div>
          </div>
        </section>
        <section className="v3-card">
          <div className="v3-card-body">
            <div className="v3-stat-label">CVaR-95 · tail loss</div>
            <div className="v3-value alert">
              ${formatCurrencyCompact(weather.fleet_cvar_95_dollar).replace('$', '')}
            </div>
            <div className="micro" style={{ marginTop: 4 }}>
              {varDetail
                ? `${(varDetail.cvar_95_pct * 100).toFixed(2)}% · expected shortfall`
                : 'Expected shortfall beyond VaR'}
            </div>
          </div>
        </section>
        <section className="v3-card">
          <div className="v3-card-body">
            <div className="v3-stat-label">Net market β</div>
            <div
              className={`v3-value ${Math.abs(weather.net_market_beta) > 1 ? 'warn' : 'mint'}`}
            >
              {weather.net_market_beta >= 0 ? '+' : '−'}
              {Math.abs(weather.net_market_beta).toFixed(2)}
            </div>
            <div className="micro" style={{ marginTop: 4 }}>
              {Math.abs(weather.net_market_beta) < 0.3
                ? 'market-neutral'
                : Math.abs(weather.net_market_beta) > 1
                  ? 'directional · monitor'
                  : 'moderate exposure'}
            </div>
          </div>
        </section>
      </div>

      {/* Fleet exposure card */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Capital deployment</div>
            <div className="card-title">Fleet exposure</div>
          </div>
        </div>
        <div className="v3-card-body">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: 24,
            }}
          >
            <ExposureStat
              label="Deployed"
              value={`${deployedPct.toFixed(0)}%`}
              pct={deployedPct}
              tone="mint"
            />
            <ExposureStat
              label="Cash"
              value={`${cashPct.toFixed(0)}%`}
              pct={cashPct}
              tone="warn"
            />
            <ExposureStat
              label="ENIB · idle equity"
              value={`$${formatCurrencyCompact(weather.enib).replace('$', '')}`}
              pct={enibPct}
              tone="warn"
            />
          </div>
        </div>
      </section>

      {/* Per-bot risk attribution */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Risk attribution</div>
            <div className="card-title">
              Per-bot contribution · {bots.length} {bots.length === 1 ? 'bot' : 'bots'}
            </div>
            <div className="card-sub">
              {analytics?.bot_contributions
                ? 'Live risk contribution % from /api/fleet/risk.'
                : 'Capital-weight proxy until fleet risk analytics finish loading.'}
            </div>
          </div>
          {analytics?.concentration_alert && (
            <Pill tone="alert">concentration alert</Pill>
          )}
        </div>
        <div className="v3-card-body">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {botsRanked.map(({ bot, contribution }) => {
              const pnl = Math.round(bot.unrealized_pnl);
              return (
                <div
                  key={bot.bot_id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.3fr 80px 1fr 70px',
                    gap: 16,
                    alignItems: 'center',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 12 }}>
                      {bot.strategy_id || bot.bot_id}
                    </div>
                    <div className="micro" style={{ marginTop: 2 }}>
                      {bot.state.replace(/_/g, ' ')} · {bot.ticker || '—'}
                    </div>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-2)' }}>
                    {contribution.toFixed(1)}%
                  </div>
                  <Bullet value={contribution} max={100} q1={20} q2={50} />
                  <span
                    className={`mono ${pnl >= 0 ? 'pos' : 'neg'}`}
                    style={{ fontSize: 11, textAlign: 'right' }}
                  >
                    {pnl >= 0 ? '+' : '−'}${Math.abs(pnl).toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

function RiskLegendRow({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '14px 1fr auto',
        gap: 10,
        alignItems: 'center',
      }}
    >
      <span
        style={{
          width: 10,
          height: 10,
          borderRadius: 999,
          background: color,
          display: 'inline-block',
        }}
      />
      <div className="v3-stat-label">{label}</div>
      <div className="mono" style={{ fontSize: 12, color: 'var(--text)' }}>
        {value}
      </div>
    </div>
  );
}

function ExposureStat({
  label,
  value,
  pct,
  tone,
}: {
  label: string;
  value: string;
  pct: number;
  tone: 'mint' | 'warn' | 'alert';
}) {
  const color =
    tone === 'mint' ? 'var(--mint)' : tone === 'warn' ? 'var(--warn)' : 'var(--alert)';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="v3-stat-label">{label}</div>
      <div className={`v3-value ${tone}`} style={{ fontSize: 28 }}>
        {value}
      </div>
      <Bullet value={pct} max={100} q1={33} q2={66} color={color} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Monitoring tab
// ---------------------------------------------------------------------------

function MonitoringTabContent({
  bots,
  weather,
  loading,
}: {
  bots: BotSnapshot[];
  weather: FleetWeatherReport | undefined;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <RiskCardSkeleton height={48} />
        <RiskCardSkeleton height={200} />
        <RiskCardSkeleton height={120} />
      </div>
    );
  }
  if (bots.length === 0) {
    return (
      <V3FaultPanel
        eyebrow="No fleet deployed"
        title="Monitoring appears once you deploy bots"
        sub="Per-bot heartbeats, alert stream, and shadow-sizer telemetry require at least one live bot. Deploy a paper bot in the Workbench to populate this surface."
        action={
          <div className="flex gap-3">
            <Link
              href="/workbench"
              className="v3-btn-primary"
              style={{ display: 'inline-block', textDecoration: 'none' }}
            >
              Open Workbench →
            </Link>
          </div>
        }
      />
    );
  }

  const nActive = bots.filter((b) => b.state === 'active' || b.state === 'ramping').length;
  const nAlerts = bots.filter(
    (b) => b.state === 'circuit_breaker' || b.drift_detected,
  ).length;
  const marketOpen = weather ? true : false; // weather only fetches during market windows
  const alerts = bots.filter(
    (b) => b.drift_detected || b.state === 'circuit_breaker',
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Live status strip */}
      <section className="v3-card">
        <div className="v3-card-body" style={{ paddingTop: 14, paddingBottom: 14 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'center',
            }}
          >
            <Pill tone={marketOpen ? 'mint' : 'neutral'}>
              {marketOpen ? 'market open' : 'market closed'}
            </Pill>
            <Pill tone="mint">{nActive} active</Pill>
            <Pill tone={nAlerts > 0 ? 'alert' : 'neutral'}>
              {nAlerts} {nAlerts === 1 ? 'alert' : 'alerts'}
            </Pill>
            {weather && (
              <Pill tone={weather.regime_conviction === 'high' ? 'mint' : 'warn'}>
                regime · {regimeLabel(weather.current_regime).toLowerCase()}
              </Pill>
            )}
            {weather && (
              <span className="v3-time" style={{ marginLeft: 'auto' }}>
                updated{' '}
                {new Date(weather.timestamp).toLocaleTimeString('en-US', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })}{' '}
                ET
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Per-bot heartbeat grid */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Per-bot heartbeat</div>
            <div className="card-title">Live state · {bots.length} bots</div>
            <div className="card-sub">
              Mint pulse = RUNNING heartbeat. Red dot = circuit breaker. Click any
              card to open the lifecycle drilldown.
            </div>
          </div>
        </div>
        <div className="v3-card-body">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: 12,
            }}
          >
            {bots.map((bot) => {
              const isRunning = bot.state === 'active' || bot.state === 'ramping';
              const isAlert = bot.state === 'circuit_breaker';
              const tone: Tone = isAlert ? 'alert' : isRunning ? 'mint' : 'warn';
              return (
                <div
                  key={bot.bot_id}
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid var(--hairline)',
                    borderRadius: 6,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 999,
                        background: isAlert
                          ? 'var(--alert)'
                          : isRunning
                            ? 'var(--mint)'
                            : 'var(--surface-3)',
                        flexShrink: 0,
                        boxShadow: isRunning
                          ? '0 0 0 3px color-mix(in oklch, var(--mint) 22%, transparent)'
                          : 'none',
                      }}
                    />
                    <div
                      className="mono"
                      style={{
                        fontSize: 11,
                        color: 'var(--text)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {bot.strategy_id || bot.bot_id}
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Pill tone={tone}>{bot.state.replace(/_/g, ' ')}</Pill>
                    <span className="micro">
                      {formatRelativeTimeFromISOString(bot.timestamp)}
                    </span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      gap: 8,
                      fontSize: 10,
                      color: 'var(--text-3)',
                      fontFamily: 'var(--f-mono)',
                    }}
                  >
                    <span>{bot.n_open_trades} open</span>
                    <span>·</span>
                    <span>{bot.n_closed_trades} closed</span>
                    {bot.drift_detected && (
                      <>
                        <span>·</span>
                        <span style={{ color: 'var(--warn)' }}>drift</span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Recent alerts */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Recent alerts</div>
            <div className="card-title">
              {alerts.length === 0
                ? 'All clear'
                : `${alerts.length} ${alerts.length === 1 ? 'bot' : 'bots'} flagged`}
            </div>
          </div>
        </div>
        <div className="v3-card-body">
          {alerts.length === 0 ? (
            <div className="micro">
              No drift signals and no circuit breakers active. Heartbeats above
              are nominal.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {alerts.map((bot) => {
                const reason =
                  bot.state === 'circuit_breaker'
                    ? 'Circuit breaker tripped · manual review required'
                    : 'Drift detected · live behavior diverging from backtest';
                return (
                  <div
                    key={bot.bot_id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'auto 1fr auto',
                      gap: 12,
                      alignItems: 'center',
                      padding: '8px 10px',
                      background: 'var(--surface-2)',
                      borderRadius: 6,
                      borderLeft: `2px solid ${
                        bot.state === 'circuit_breaker' ? 'var(--alert)' : 'var(--warn)'
                      }`,
                    }}
                  >
                    <Pill tone={bot.state === 'circuit_breaker' ? 'alert' : 'warn'}>
                      {bot.state === 'circuit_breaker' ? 'breaker' : 'drift'}
                    </Pill>
                    <div>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {bot.strategy_id || bot.bot_id}
                      </div>
                      <div className="micro" style={{ marginTop: 2 }}>
                        {reason}
                      </div>
                    </div>
                    <span className="micro">
                      {formatRelativeTimeFromISOString(bot.timestamp)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Shadow sizer placeholder */}
      <section className="v3-card">
        <div className="v3-card-head">
          <div>
            <div className="eyebrow">Shadow sizer · canary mode</div>
            <div className="card-title">Telemetry coming in Slice 2.5</div>
            <div className="card-sub">
              Alignment % between Shadow Sizer&apos;s hypothetical position sizes and
              live sizing will surface here once the canary stream is wired.
            </div>
          </div>
        </div>
        <div className="v3-card-body">
          <div className="micro">
            Queued — ShadowSizer telemetry pipeline lands in the next
            monitoring slice.
          </div>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function OperationsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const { data: fleetState, isLoading: stateLoading } = useFleetState();
  const { data: weather } = useFleetWeather();
  const bots = fleetState?.bot_snapshots ?? [];

  // Active tab — synced to ?tab= query param for shareable URLs
  const tabParam = searchParams.get('tab') ?? 'fleet';
  const [tab, setTab] = useState<'fleet' | 'risk' | 'monitoring'>(
    (['fleet', 'risk', 'monitoring'] as const).includes(tabParam as never)
      ? (tabParam as 'fleet' | 'risk' | 'monitoring')
      : 'fleet',
  );

  // Detail drawer state
  const [drawerBotId, setDrawerBotId] = useState<string | null>(null);
  useEffect(() => {
    const botParam = searchParams.get('bot');
    if (botParam) setDrawerBotId(botParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function handleOpenDrawer(botId: string) {
    setDrawerBotId(botId);
    router.replace(`/operations?tab=${tab}&bot=${botId}`, { scroll: false });
  }
  function handleCloseDrawer() {
    setDrawerBotId(null);
    router.replace(`/operations?tab=${tab}`, { scroll: false });
  }

  const heroSub = !stateLoading && bots.length === 0
    ? 'No active fleet yet — deploy a paper bot in the Workbench to see lifecycle data here.'
    : 'Click any bot for the full lifecycle drilldown';

  return (
    <div className="flex flex-col gap-6">
      <V3SectionHeader
        eyebrow="03 — Operations"
        title={
          !stateLoading && bots.length === 0
            ? 'No fleet to operate yet'
            : 'Bot lifecycle, sorted by urgency.'
        }
        sub={heroSub}
        right={
          <div className="v3-toolbar">
            {weather && <Pill tone="mint">LIVE</Pill>}
            <Pill>
              {bots.length} {bots.length === 1 ? 'bot' : 'bots'}
            </Pill>
            {weather && (
              <span className="v3-time">
                {new Date(weather.timestamp).toLocaleTimeString('en-US', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })}{' '}
                ET
              </span>
            )}
          </div>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as 'fleet' | 'risk' | 'monitoring');
          router.replace(`/operations?tab=${v}`, { scroll: false });
        }}
      >
        <TabsList>
          <TabsTrigger value="fleet">Fleet</TabsTrigger>
          <TabsTrigger value="risk">Risk Dashboard</TabsTrigger>
          <TabsTrigger value="monitoring">Monitoring</TabsTrigger>
        </TabsList>
        <TabsContent value="fleet" className="mt-6">
          <FleetTabContent
            bots={bots}
            loading={stateLoading}
            onBotClick={handleOpenDrawer}
          />
        </TabsContent>
        <TabsContent value="risk" className="mt-6">
          <RiskTabContent
            bots={bots}
            weather={weather}
            weatherLoading={stateLoading}
            totalCapital={fleetState?.total_capital ?? 0}
          />
        </TabsContent>
        <TabsContent value="monitoring" className="mt-6">
          <MonitoringTabContent
            bots={bots}
            weather={weather}
            loading={stateLoading}
          />
        </TabsContent>
      </Tabs>

      {drawerBotId && (
        <BotDetailDrawer
          botId={drawerBotId}
          bots={bots}
          onClose={handleCloseDrawer}
        />
      )}
    </div>
  );
}
