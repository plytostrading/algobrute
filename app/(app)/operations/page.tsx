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
import { Bullet } from '@/components/v3/charts';
import { V3SectionHeader } from '@/components/v3/primitives/SectionHeader';
import { V3FaultPanel } from '@/components/v3/primitives/FaultPanel';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useFleetState } from '@/hooks/useFleetState';
import { useFleetWeather } from '@/hooks/useFleetWeather';
import { formatCurrencyCompact } from '@/utils/formatters';
import type { BotSnapshot } from '@/types/api';
import BotDetailDrawer from '@/components/operations/BotDetailDrawer';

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

const URGENCY: Record<string, GroupKey> = {
  CIRCUIT_BREAKER: 'breaker',
  EMERGENCY: 'breaker',
  PAUSED_USER: 'paused',
  PAUSED_REGIME: 'paused',
  PAUSED_MONITORING: 'paused',
  RUNNING: 'running',
  RAMPING: 'running',
  STOPPED: 'other',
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
  const sizing = bot.state === 'RUNNING' ? 100 : 0;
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
// Risk Dashboard tab (placeholder for next wave)
// ---------------------------------------------------------------------------

function RiskTabContent() {
  return (
    <V3FaultPanel
      eyebrow="Coming next wave"
      title="Risk Dashboard surface"
      sub="The full v3 risk panel (VaR/CVaR composite, fleet exposure, concentration, regime-conditioned risk attribution) is queued for the next port wave. The existing FleetAnalyticsSidebar primitives provide the data shapes — they'll wire into a dedicated card grid here."
    />
  );
}

// ---------------------------------------------------------------------------
// Monitoring tab (placeholder for next wave)
// ---------------------------------------------------------------------------

function MonitoringTabContent() {
  return (
    <V3FaultPanel
      eyebrow="Coming next wave"
      title="Monitoring surface"
      sub="Live event stream, per-bot heartbeats, correlation overlay, and shadow-sizer telemetry will live here in the v3 layout. Some of these already exist as components — they'll move into a fleet-monitoring card grid."
    />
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
          <RiskTabContent />
        </TabsContent>
        <TabsContent value="monitoring" className="mt-6">
          <MonitoringTabContent />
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
