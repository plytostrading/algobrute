'use client';

/**
 * Command Center — v3 design wired to REAL fleet data.
 *
 * Renders the App B-style Command page composition (hero 3-up,
 * narrative + reco 2-up, bot accordion, diff feed) but hydrated from
 * actual API hooks (useFleetWeather, useFleetState, useFleetNarrative,
 * useFleetRecommendations, useFleetWeatherHistory).
 *
 * Empty state — user has no bots (the current case): page still renders
 * the v3 chrome with zero-state messaging and CTAs to /home (onboarding)
 * or /originate (start a new strategy). The Capital card shows real
 * cash position from FleetWeather if available.
 *
 * Loading state — v3 skeleton placeholders inside each card.
 *
 * Error state — V3FaultPanel when the weather endpoint fails.
 */

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { RadialBars, Bullet, Sparkline } from '@/components/v3/charts';
import { useFleetWeather, useFleetWeatherHistory } from '@/hooks/useFleetWeather';
import { useFleetState } from '@/hooks/useFleetState';
import { useFleetNarrative } from '@/hooks/useFleetNarrative';
import { useFleetRecommendations } from '@/hooks/useFleetRecommendations';
import CircuitBreakerMeters from '@/components/command-center/CircuitBreakerMeters';
import PortfolioImpact from '@/components/command-center/PortfolioImpact';
import { formatCurrencyCompact } from '@/utils/formatters';
import type { BotSnapshot, FleetWeatherReport, Recommendation, Regime } from '@/types/api';

// ---------------------------------------------------------------------------
// Atoms — Pill, KPI, Hairline, Card (App B vocabulary)
// ---------------------------------------------------------------------------

type Tone = 'neutral' | 'mint' | 'warn' | 'alert';

function Pill({
  tone = 'neutral',
  children,
  mono = true,
}: {
  tone?: Tone;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <span className={`v3-pill ${tone}${mono ? ' mono' : ''}`}>{children}</span>
  );
}

function KPI({
  label,
  value,
  sub,
  tone = '',
  big = false,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'mint' | 'alert' | 'warn' | '';
  big?: boolean;
}) {
  return (
    <div className="v3-kpi">
      <div className="lbl">{label}</div>
      <div className={`val ${tone}${big ? ' big' : ''}`}>{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function Hairline({ vertical = false }: { vertical?: boolean }) {
  return <div className={`v3-hair ${vertical ? 'v' : 'h'}`} />;
}

function Card({
  title,
  eyebrow,
  sub,
  action,
  children,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="v3-card">
      {(title || eyebrow || action) && (
        <header className="v3-card-head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            {title && <div className="card-title">{title}</div>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {action}
        </header>
      )}
      <div className="v3-card-body">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Regime mapping helpers
// ---------------------------------------------------------------------------

const REGIME_LABELS: Record<string, { headline: string; tone: Tone }> = {
  LOW_VOL: { headline: 'Risk-On · Low stress', tone: 'mint' },
  NORMAL: { headline: 'Steady · Normal vol', tone: 'mint' },
  HIGH_VOL: { headline: 'Cautious · Elevated vol', tone: 'warn' },
  CRISIS: { headline: 'Defensive · Crisis regime', tone: 'alert' },
};

/**
 * Maps Regime IntEnum (0=LOW_VOL, 1=NORMAL, 2=ELEVATED_VOL/HIGH_VOL, 3=CRISIS)
 * to the string keys used by REGIME_LABELS. Mirrors the REGIME_FROM_INT helper
 * in PerformanceChapter / RegimesChapter / TradesChapter.
 */
const REGIME_FROM_INT: Record<number, string> = {
  0: 'LOW_VOL',
  1: 'NORMAL',
  2: 'HIGH_VOL',
  3: 'CRISIS',
};

function regimeKey(r: Regime | null | undefined): string | null {
  if (r == null) return null;
  return REGIME_FROM_INT[r] ?? null;
}

function regimeHeadline(regime: Regime | null | undefined): {
  headline: string;
  tone: Tone;
} {
  const key = regimeKey(regime);
  if (!key) return { headline: 'Regime unknown', tone: 'neutral' };
  return REGIME_LABELS[key] ?? { headline: key, tone: 'neutral' };
}

function regimeSignalGridFor(weather: FleetWeatherReport | undefined) {
  // Until we have a real regime-signal-breakdown endpoint, derive a 4-axis
  // composite from what FleetWeather exposes. Each axis confirms when its
  // condition is met; mint when confirmed, warn when borderline.
  if (!weather) return null;
  const signals = [
    {
      label: 'REGIME',
      verdict: regimeHeadline(weather.current_regime).headline,
      tone: regimeHeadline(weather.current_regime).tone,
      confirms: regimeKey(weather.current_regime) === 'CRISIS' ? 0 : regimeKey(weather.current_regime) === 'HIGH_VOL' ? 2 : 4,
    },
    {
      label: 'CASH',
      verdict: `${(weather.cash_pct * 100).toFixed(0)}% idle`,
      tone: weather.cash_pct < 0.3 ? 'mint' : weather.cash_pct < 0.6 ? 'warn' : 'alert',
      confirms: weather.cash_pct < 0.3 ? 4 : weather.cash_pct < 0.6 ? 2 : 0,
    },
    {
      label: 'ALERTS',
      verdict: weather.n_bots_with_alerts === 0 ? 'None' : `${weather.n_bots_with_alerts} flagged`,
      tone: weather.n_bots_with_alerts === 0 ? 'mint' : 'warn',
      confirms: weather.n_bots_with_alerts === 0 ? 4 : 2,
    },
    {
      label: 'TRANSITION',
      verdict:
        weather.top_transition_probability > 0.6
          ? `→ ${weather.top_transition_target}`
          : 'Stable',
      tone: weather.top_transition_probability > 0.6 ? 'warn' : 'mint',
      confirms: weather.top_transition_probability > 0.6 ? 2 : 4,
    },
  ] as const;

  const total = signals.reduce((a, s) => a + s.confirms, 0);
  const max = signals.length * 4;
  return { signals, total, max };
}

const TONE_COLOR: Record<Tone, string> = {
  neutral: 'var(--text-3)',
  mint: 'var(--mint)',
  warn: 'var(--warn)',
  alert: 'var(--alert)',
};

function RegimeSignalGrid({ weather }: { weather: FleetWeatherReport | undefined }) {
  const grid = regimeSignalGridFor(weather);
  if (!grid) {
    return <Skeleton className="h-[180px] w-full" />;
  }
  const dominantTone = grid.signals[0].tone;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 10px',
          background: 'var(--surface-2)',
          borderRadius: 6,
        }}
      >
        <span
          style={{
            fontFamily: 'var(--f-display)',
            fontStyle: 'italic',
            fontSize: 17,
            color: TONE_COLOR[dominantTone],
          }}
        >
          {regimeHeadline(weather?.current_regime).headline}
        </span>
        <span
          style={{
            fontFamily: 'var(--f-mono)',
            fontSize: 13,
            color: TONE_COLOR[dominantTone],
            fontWeight: 600,
          }}
        >
          {grid.total}/{grid.max} confirm
        </span>
      </div>
      {grid.signals.map((sig) => {
        const color = TONE_COLOR[sig.tone];
        return (
          <div
            key={sig.label}
            style={{
              display: 'grid',
              gridTemplateColumns: '64px 1fr auto auto',
              gap: 10,
              alignItems: 'center',
            }}
          >
            <span
              style={{
                fontFamily: 'var(--f-mono)',
                fontSize: 9.5,
                color: 'var(--text-3)',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
              }}
            >
              {sig.label}
            </span>
            <span style={{ fontFamily: 'var(--f-mono)', fontSize: 12, color }}>
              {sig.verdict}
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              {Array.from({ length: 4 }, (_, i) => (
                <div
                  key={i}
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: i < sig.confirms ? color : 'var(--surface-3)',
                    opacity: i < sig.confirms ? 0.9 : 0.4,
                  }}
                />
              ))}
            </div>
            <span
              style={{
                fontFamily: 'var(--f-mono)',
                fontSize: 10,
                color: 'var(--text-3)',
                minWidth: 28,
                textAlign: 'right',
              }}
            >
              {sig.confirms}/4
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// BotGroup + BotRow
// ---------------------------------------------------------------------------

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

function BotRow({ bot }: { bot: BotSnapshot }) {
  // Pretty-print the bot state, derive sizing proxy from capital share.
  const state = bot.state.replace(/_/g, ' ').toLowerCase();
  const pnl = Math.round(bot.unrealized_pnl);
  const name = bot.strategy_id || bot.bot_id;
  // No `sharpe_realized` for new bots; default to 0.
  const sharpe = bot.sharpe_realized ?? 0;
  // Sizing: use current_capital as % of starting (we don't track starting here,
  // so default to 100% for active bots, 0% for paused/stopped).
  const sizing = bot.state === 'active' ? 100 : bot.state === 'ramping' ? 50 : 0;
  return (
    <div className="bot-row">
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

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function CommandCenterPage() {
  const { data: weather, isLoading: weatherLoading, isError: weatherError } = useFleetWeather();
  const { data: history } = useFleetWeatherHistory();
  const { data: fleetState } = useFleetState();
  const { data: narrative } = useFleetNarrative();
  const { data: recommendations = [] } = useFleetRecommendations();

  const isLoading = weatherLoading;

  // ─── Compute derived values ────────────────────────────────────────────────

  const equitySeries = useMemo(
    () => (history ?? []).map((w) => w.fleet_capital),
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

  const bots = fleetState?.bot_snapshots ?? [];
  const grouped = useMemo(() => {
    const byState = {
      breaker: [] as BotSnapshot[],
      running: [] as BotSnapshot[],
      paused: [] as BotSnapshot[],
    };
    for (const b of bots) {
      if (b.state === 'circuit_breaker') {
        byState.breaker.push(b);
      } else if (b.state === 'active' || b.state === 'ramping') {
        byState.running.push(b);
      } else {
        byState.paused.push(b);
      }
    }
    return byState;
  }, [bots]);

  const topReco: Recommendation | undefined = recommendations[0];

  // ─── No early-return on error ─────────────────────────────────────────────
  //
  // Weather may legitimately 404 when the user has no fleet (no bots → no
  // weather report). Treating that as a fault would hide the v3 empty state.
  // Instead the page renders in degraded mode: each card handles `weather ===
  // undefined` gracefully with em-dash placeholders or empty-state copy.
  // True backend outages are visible via the network-pulse indicator in
  // AppHeader and the global toast notifier.
  void weatherError;

  // ─── Section header (always renders) ──────────────────────────────────────

  const heroTitle = !isLoading && bots.length === 0
    ? 'No fleet deployed yet — your Command Center is waiting.'
    : narrative?.headline ?? 'Your fleet, at a glance.';
  const heroSub = !isLoading && bots.length === 0
    ? 'Run a backtest in the Workbench, then deploy it as a paper bot to populate this page.'
    : `${bots.length} ${bots.length === 1 ? 'bot' : 'bots'} · ${weather?.weather_label ?? '—'}`;

  return (
    <div className="flex flex-col gap-7">
      {/* Header */}
      <div className="v3-section-head">
        <div>
          <div className="eyebrow">02 — Command Center</div>
          <h2 className="v3-h2">{heroTitle}</h2>
          <div className="v3-h2-sub">{heroSub}</div>
        </div>
        <div className="v3-toolbar">
          {weather && <Pill tone="mint">LIVE</Pill>}
          <Pill>{bots.length > 0 ? `${bots.length} bots` : 'No fleet'}</Pill>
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
      </div>

      {/* Hero: capital + weather + regime */}
      <div className="v3-grid-3 v3-gap-lg">
        {/* Capital */}
        <Card
          eyebrow="Capital"
          title={weather ? formatCurrencyCompact(weather.fleet_capital) : '—'}
          sub={
            todayDelta
              ? `${todayDelta.dollar >= 0 ? '+' : ''}$${Math.round(todayDelta.dollar).toLocaleString()} today · ${todayDelta.pct >= 0 ? '+' : ''}${todayDelta.pct.toFixed(2)}%`
              : isLoading
                ? 'Loading…'
                : bots.length === 0
                  ? 'No deployed capital yet'
                  : 'No 24h delta'
          }
          action={
            todayDelta && (
              <Pill tone={todayDelta.pct >= 0 ? 'mint' : 'alert'}>
                {todayDelta.pct >= 0 ? '+' : ''}
                {todayDelta.pct.toFixed(2)}%
              </Pill>
            )
          }
        >
          <div className="hero-capital">
            {equitySeries.length >= 2 ? (
              <Sparkline
                values={equitySeries}
                width={300}
                height={120}
                color={
                  todayDelta && todayDelta.pct < 0
                    ? 'var(--alert)'
                    : 'var(--mint)'
                }
              />
            ) : isLoading ? (
              <Skeleton className="h-[120px] w-full" />
            ) : (
              <div
                style={{
                  height: 120,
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
                Equity history will appear once bots are deployed
              </div>
            )}
            <div className="metrics-strip">
              <KPI
                label="Cash"
                value={weather ? `${(weather.cash_pct * 100).toFixed(0)}%` : '—'}
                sub="idle"
              />
              <Hairline vertical />
              <KPI
                label="Net β"
                value={weather ? weather.net_market_beta.toFixed(2) : '—'}
                sub="market"
              />
              <Hairline vertical />
              <KPI
                label="VaR-95"
                value={
                  weather
                    ? `$${Math.abs(Math.round(weather.fleet_var_95_dollar)).toLocaleString()}`
                    : '—'
                }
                sub="risk"
                tone="alert"
              />
            </div>
          </div>
        </Card>

        {/* Weather Score */}
        <Card
          eyebrow="Weather Score"
          title={
            weather
              ? `${weather.weather_score} — ${weather.weather_label.replaceAll('_', ' ')}`
              : '—'
          }
          sub={weather ? `Composite · ${weather.regime_conviction} conviction` : 'Loading…'}
        >
          <div className="weather-card">
            {weather ? (
              <RadialBars
                rows={[
                  { value: weather.weather_score, color: 'var(--mint)' },
                  {
                    value: Math.round((1 - weather.cash_pct) * 100),
                    color: 'var(--mint-2)',
                  },
                  {
                    value: Math.round(
                      (1 - weather.diversification_cliff_magnitude) * 100,
                    ),
                    color: 'var(--mint-3)',
                  },
                  {
                    value: Math.round(weather.top_transition_probability * 100),
                    color: 'var(--warn)',
                  },
                ]}
                size={130}
                thickness={9}
              />
            ) : (
              <Skeleton className="h-[130px] w-[130px] rounded-full" />
            )}
            <div className="weather-legend">
              <div>
                <i style={{ background: 'var(--mint)' }} />
                Composite <b>{weather?.weather_score ?? '—'}</b>
              </div>
              <div>
                <i style={{ background: 'var(--mint-2)' }} />
                Deployed{' '}
                <b>{weather ? `${((1 - weather.cash_pct) * 100).toFixed(0)}%` : '—'}</b>
              </div>
              <div>
                <i style={{ background: 'var(--mint-3)' }} />
                Diversification{' '}
                <b>
                  {weather
                    ? `${((1 - weather.diversification_cliff_magnitude) * 100).toFixed(0)}%`
                    : '—'}
                </b>
              </div>
              <div>
                <i style={{ background: 'var(--warn)' }} />
                Transition risk{' '}
                <b>
                  {weather
                    ? `${(weather.top_transition_probability * 100).toFixed(0)}%`
                    : '—'}
                </b>
              </div>
            </div>
          </div>
        </Card>

        {/* Regime composite */}
        <Card
          eyebrow="Regime composite"
          title={regimeHeadline(weather?.current_regime).headline}
          sub={
            weather
              ? `${weather.regime_conviction} conviction · top alt: ${weather.top_transition_target}`
              : 'Loading…'
          }
        >
          <RegimeSignalGrid weather={weather} />
        </Card>
      </div>

      {/* Fleet narrative + Top recommendation */}
      <div className="v3-grid-2 v3-gap-lg">
        <Card
          eyebrow="Fleet briefing"
          title={narrative?.headline ?? (bots.length === 0 ? 'No fleet yet' : 'Briefing pending')}
          sub={
            narrative
              ? `written ${new Date(weather?.timestamp ?? Date.now()).toLocaleTimeString()} · refresh every 15m`
              : 'Run a bot to generate fleet narrative'
          }
        >
          {narrative ? (
            <p className="narrative-lead">{narrative.briefing}</p>
          ) : (
            <p className="narrative-lead">
              {bots.length === 0 ? (
                <>
                  You haven&apos;t deployed any bots yet. The Command Center fills with{' '}
                  <b>capital, regime, weather, and live fleet narrative</b> the moment your
                  first paper bot starts trading.
                </>
              ) : (
                <Skeleton className="h-12 w-full" />
              )}
            </p>
          )}
          <div className="narrative-stats">
            <div>
              <b>
                {weather ? `${weather.n_active_bots}/${weather.n_bots}` : '0/0'}
              </b>
              <span>bots active</span>
            </div>
            <Hairline vertical />
            <div>
              <b>{weather?.n_bots_with_alerts ?? 0}</b>
              <span>alerts</span>
            </div>
            <Hairline vertical />
            <div>
              <b>{weather?.n_recommendations ?? recommendations.length}</b>
              <span>recommendations</span>
            </div>
            <Hairline vertical />
            <div>
              <b>${weather ? formatCurrencyCompact(weather.enib).replace('$', '') : '0'}</b>
              <span>cash idle</span>
            </div>
          </div>
          {narrative?.next_step && (
            <button className="v3-link">{narrative.next_step} →</button>
          )}
        </Card>

        <Card
          eyebrow="Top recommendation"
          title={topReco?.suggested_action ?? (bots.length === 0 ? 'Deploy your first bot' : 'No recommendations')}
          action={
            topReco ? (
              <Pill
                tone={
                  topReco.priority === 'high'
                    ? 'alert'
                    : topReco.priority === 'medium'
                      ? 'warn'
                      : 'mint'
                }
              >
                PRIORITY · {topReco.priority}
              </Pill>
            ) : null
          }
        >
          {topReco ? (
            <>
              <p className="reco-lead">{topReco.reason}</p>
              <div className="reco-evidence">
                <div>
                  <div className="lbl">Confidence</div>
                  <div
                    style={{
                      fontFamily: 'var(--f-display)',
                      fontStyle: 'italic',
                      fontSize: 28,
                      color: 'var(--mint)',
                    }}
                  >
                    {topReco.confidence}
                  </div>
                </div>
                <div>
                  <div className="lbl">Estimated impact</div>
                  <div
                    style={{
                      fontFamily: 'var(--f-mono)',
                      fontSize: 13,
                      color: 'var(--text-2)',
                      marginTop: 8,
                    }}
                  >
                    {topReco.estimated_impact}
                  </div>
                </div>
              </div>
              <div className="reco-actions">
                <button className="v3-btn-primary">Review evidence →</button>
                <button className="v3-btn-ghost">Snooze 24h</button>
                <button className="v3-btn-ghost">Dismiss</button>
              </div>
            </>
          ) : bots.length === 0 ? (
            <>
              <p className="reco-lead">
                Recommendations appear once your fleet has bots to recommend changes about
                — sizing adjustments, risk warnings, regime-driven pauses.
              </p>
              <div className="reco-actions">
                <Link href="/workbench" className="v3-btn-primary">
                  Open Workbench →
                </Link>
                <Link href="/originate" className="v3-btn-ghost">
                  Originate via dialogue
                </Link>
              </div>
            </>
          ) : (
            <p className="reco-lead">
              No recommendations right now. Your fleet is sized correctly and no signals
              are flagging changes.
            </p>
          )}
        </Card>
      </div>

      {/* Fleet-level risk, above the per-bot listing.  Re-wired 2026-09-05:
          the Wave Q rebuild grouped bots by state but dropped the fleet
          gauges entirely, so daily-loss, drawdown, average correlation and
          the fleet-wide ENTRIES HALTED state had no surface at all. */}
      <CircuitBreakerMeters />
      <PortfolioImpact />

      {/* Bot accordion */}
      <Card
        title="Your bots"
        sub={
          bots.length > 0
            ? `${bots.length} ${bots.length === 1 ? 'bot' : 'bots'} · grouped by state`
            : 'no bots deployed yet'
        }
        action={
          <Link href="/operations" className="v3-link">
            Open Operations →
          </Link>
        }
      >
        {bots.length === 0 ? (
          <div className="empty-row">
            No bots deployed. Bots will appear here grouped by lifecycle state once
            your first paper bot starts trading.
          </div>
        ) : (
          <>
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
                grouped.breaker.map((b) => <BotRow key={b.bot_id} bot={b} />)
              )}
            </BotGroup>

            {grouped.running.length > 0 && (
              <BotGroup
                title="In Operation"
                tone="mint"
                count={grouped.running.length}
                forceOpen
              >
                {grouped.running.map((b) => (
                  <BotRow key={b.bot_id} bot={b} />
                ))}
              </BotGroup>
            )}

            {grouped.paused.length > 0 && (
              <BotGroup title="Standing Down" tone="warn" count={grouped.paused.length}>
                {grouped.paused.map((b) => (
                  <BotRow key={b.bot_id} bot={b} />
                ))}
              </BotGroup>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
