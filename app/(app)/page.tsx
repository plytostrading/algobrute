'use client';

/**
 * Command Center — v3 port from App B's CommandCenter.
 *
 * This page mirrors App B's Command page design end-to-end:
 *   • Section header with LIVE / MARKET OPEN pills + clock
 *   • 3-up hero grid: Capital + EquityChart, Weather Score + RadialBars,
 *     Regime Composite + RegimeSignalGrid
 *   • 2-up: Fleet briefing narrative + Top Recommendation correlation
 *   • Bot accordion grouped by urgency (Risk Controls / In Operation /
 *     Standing Down)
 *   • Diff feed for "what changed since last visit"
 *
 * Currently renders with inline placeholder data so the design is
 * visible regardless of backend state. The /home route hosts the
 * onboarding empty-state for users with zero bots. Real-data wiring
 * lands in a follow-up wave (this is the design surface; data is the
 * next concern).
 */

import { useState, type ReactNode } from 'react';
import {
  EquityChart,
  RadialBars,
  Bullet,
  genWalk,
} from '@/components/v3/charts';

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
  tone = 'mint',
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
// RegimeSignalGrid — replaces RegimePolar in Command Center hero
// ---------------------------------------------------------------------------

const SIGNALS = [
  { label: 'GLOBAL', verdict: 'Risk-On', tone: 'mint', confirms: 4, total: 4 },
  { label: 'SECTOR', verdict: 'Tech leading', tone: 'mint', confirms: 4, total: 4 },
  { label: 'LOCAL', verdict: 'Mean-revert', tone: 'warn', confirms: 2, total: 4 },
  { label: 'STRESS', verdict: 'Low', tone: 'mint', confirms: 4, total: 4 },
] as const;

const TONE_COLOR: Record<string, string> = {
  mint: 'var(--mint)',
  warn: 'var(--warn)',
  alert: 'var(--alert)',
};

function RegimeSignalGrid() {
  const total = SIGNALS.reduce((a, s) => a + s.confirms, 0);
  const max = SIGNALS.reduce((a, s) => a + s.total, 0);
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
            color: 'var(--mint)',
          }}
        >
          Risk-On dominant
        </span>
        <span
          style={{
            fontFamily: 'var(--f-mono)',
            fontSize: 13,
            color: 'var(--mint)',
            fontWeight: 600,
          }}
        >
          {total}/{max} confirm
        </span>
      </div>
      {SIGNALS.map((sig) => {
        const color = TONE_COLOR[sig.tone];
        return (
          <div
            key={sig.label}
            style={{
              display: 'grid',
              gridTemplateColumns: '54px 1fr auto auto',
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
              {Array.from({ length: sig.total }, (_, i) => (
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
              {sig.confirms}/{sig.total}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// RecoCorrGauge — gauge for "correlation 0.78 above 0.70 watch threshold"
// ---------------------------------------------------------------------------

function RecoCorrGauge({
  value = 0.78,
  threshold = 0.7,
}: {
  value?: number;
  threshold?: number;
}) {
  const W = 320;
  const H = 96;
  const PAD = { l: 10, r: 10, t: 22, b: 30 };
  const iw = W - PAD.l - PAD.r;
  const xOf = (v: number) => PAD.l + v * iw;
  const yMid = PAD.t + (H - PAD.t - PAD.b) / 2;
  const over = value > threshold;
  const color = over ? 'var(--warn)' : 'var(--mint)';
  const xTicks = [0, 0.25, 0.5, 0.75, 1.0];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
      <rect x={PAD.l} y={yMid - 3} width={iw} height={6} rx={3} fill="var(--surface-3)" />
      <rect
        x={PAD.l}
        y={yMid - 3}
        width={xOf(value) - PAD.l}
        height={6}
        rx={3}
        fill={color}
        opacity={0.65}
      />
      <line
        x1={xOf(threshold)}
        x2={xOf(threshold)}
        y1={yMid - 11}
        y2={yMid + 11}
        stroke="var(--hairline-strong)"
        strokeWidth={1.5}
      />
      <text
        x={xOf(threshold)}
        y={PAD.t - 5}
        textAnchor="middle"
        fontSize={11}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        0.70 watch
      </text>
      <circle cx={xOf(value)} cy={yMid} r={10} fill={color} />
      <text
        x={xOf(value)}
        y={yMid + 4}
        textAnchor="middle"
        fontSize={11}
        fontFamily="var(--f-mono)"
        fill="var(--bg)"
        fontWeight={700}
      >
        {value.toFixed(2)}
      </text>
      {xTicks.map((v) => (
        <text
          key={v}
          x={xOf(v)}
          y={H}
          textAnchor="middle"
          fontSize={10}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          {v.toFixed(2)}
        </text>
      ))}
      <text
        x={PAD.l}
        y={H - 12}
        textAnchor="start"
        fontSize={10}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        uncorrelated
      </text>
      <text
        x={W - PAD.r}
        y={H - 12}
        textAnchor="end"
        fontSize={10}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        identical
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// RecoCorrHistory — 30-day rolling correlation history with watch threshold
// ---------------------------------------------------------------------------

function RecoCorrHistory() {
  const n = 30;
  const data = Array.from({ length: n }, (_, i) => {
    const base = i < 20 ? 0.52 + i * 0.008 : 0.68 + (i - 20) * 0.017;
    return Math.min(0.95, base + Math.sin(i * 7 + 3) * 0.025);
  });
  const W = 320;
  const H = 120;
  const PAD = { l: 36, r: 12, t: 14, b: 26 };
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const yMin = 0.4;
  const yMax = 0.95;
  const range = yMax - yMin;
  const xOf = (i: number) => PAD.l + (i / (n - 1)) * iw;
  const yOf = (v: number) => PAD.t + ih * (1 - (v - yMin) / range);
  const WATCH = 0.7;
  const yWatch = yOf(WATCH);
  const path = data
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(v).toFixed(1)}`)
    .join(' ');
  const fillPts =
    data
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(Math.max(v, WATCH)).toFixed(1)}`)
      .join(' ') +
    ` L ${xOf(n - 1).toFixed(1)} ${yWatch} L ${xOf(0).toFixed(1)} ${yWatch} Z`;
  const yTicks = [0.5, 0.7, 0.9];
  const last = data[n - 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
      <path d={fillPts} fill="var(--warn)" opacity={0.1} />
      {yTicks.map((v) => (
        <g key={v}>
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={yOf(v)}
            y2={yOf(v)}
            stroke="var(--hairline)"
            strokeOpacity={0.4}
            strokeDasharray="2 4"
          />
          <text
            x={PAD.l - 4}
            y={yOf(v) + 3}
            textAnchor="end"
            fontSize={10}
            fontFamily="var(--f-mono)"
            fill="var(--text-3)"
          >
            {v.toFixed(1)}
          </text>
        </g>
      ))}
      <line
        x1={PAD.l}
        x2={W - PAD.r}
        y1={yWatch}
        y2={yWatch}
        stroke="var(--warn)"
        strokeWidth={1.2}
        strokeDasharray="4 3"
      />
      <text
        x={PAD.l + iw * 0.52}
        y={yWatch - 5}
        fontSize={10}
        fontFamily="var(--f-mono)"
        fill="var(--warn)"
      >
        0.70 watch
      </text>
      <path d={path} fill="none" stroke="var(--warn)" strokeWidth={1.8} />
      <circle cx={xOf(n - 1)} cy={yOf(last)} r={4.5} fill="var(--warn)" />
      {[1, 10, 20, 30].map((d) => (
        <text
          key={d}
          x={xOf(d - 1)}
          y={H - 4}
          textAnchor="middle"
          fontSize={10}
          fontFamily="var(--f-mono)"
          fill="var(--text-3)"
        >
          d{d}
        </text>
      ))}
      <text
        x={PAD.l + iw / 2}
        y={H - 14}
        textAnchor="middle"
        fontSize={9}
        fontFamily="var(--f-mono)"
        fill="var(--text-3)"
      >
        30 trading sessions
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// BotGroup + BotRow — "Your bots" accordion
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

interface BotRowProps {
  name: string;
  state: string;
  days: number;
  pnl: number;
  sharpe: number;
  sizing: number;
  reason?: string;
  flag?: string;
}

function BotRow({ name, state, days, pnl, sharpe, sizing, reason, flag }: BotRowProps) {
  return (
    <div className="bot-row">
      <span className="dot">●</span>
      <div className="name">
        <span>{name}</span>
        <span className="state">{state.replace(/_/g, ' ')}</span>
      </div>
      <div className="metric">
        <span className="lbl">days</span>
        <b>{days}</b>
      </div>
      <div className="metric">
        <span className="lbl">P&amp;L</span>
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
      {flag && <Pill tone="warn">{flag}</Pill>}
      {reason && <span className="reason">{reason}</span>}
      <span className="chevron">›</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CommandCenter — full composition
// ---------------------------------------------------------------------------

export default function CommandCenterPage() {
  return (
    <div className="flex flex-col gap-7">
      {/* Header */}
      <div className="v3-section-head">
        <div>
          <div className="eyebrow">02 — Command Center</div>
          <h2 className="v3-h2">Your fleet is calm. Two things want a glance.</h2>
          <div className="v3-h2-sub">
            Tuesday morning briefing · markets opened 23 minutes ago
          </div>
        </div>
        <div className="v3-toolbar">
          <Pill tone="mint">LIVE</Pill>
          <Pill>MARKET OPEN</Pill>
          <span className="v3-time">10:53 ET</span>
        </div>
      </div>

      {/* Hero: capital + weather + regime */}
      <div className="v3-grid-3 v3-gap-lg">
        <Card
          eyebrow="Capital"
          title="$48,212"
          sub="+$312 today · +0.65%"
          action={<Pill tone="mint">+0.65%</Pill>}
        >
          <div className="hero-capital">
            <EquityChart
              benchmark={genWalk(60, 1, 1)}
              strategy={genWalk(60, 1.3, 0.6)}
              oosAt={0.55}
              height={120}
            />
            <div className="period-row">
              {['1D', '1W', '1M', '3M', 'YTD', '1Y', 'ALL'].map((p) => (
                <button key={p} className={`period ${p === '1D' ? 'on' : ''}`}>
                  {p}
                </button>
              ))}
            </div>
            <div className="metrics-strip">
              <KPI label="Sharpe" value="1.82" sub="OOS 1.61" tone="" />
              <Hairline vertical />
              <KPI label="Vol" value="11.4%" sub="ann." tone="" />
              <Hairline vertical />
              <KPI label="Max DD" value="−6.2%" sub="Apr-08" tone="alert" />
            </div>
          </div>
        </Card>

        <Card eyebrow="Weather Score" title="72 — Partly Cloudy" sub="Up 4 from yesterday">
          <div className="weather-card">
            <RadialBars
              rows={[
                { value: 72, color: 'var(--mint)' },
                { value: 64, color: 'var(--mint-2)' },
                { value: 81, color: 'var(--mint-3)' },
                { value: 48, color: 'var(--warn)' },
              ]}
              size={130}
              thickness={9}
            />
            <div className="weather-legend">
              <div>
                <i style={{ background: 'var(--mint)' }} />
                Composite <b>72</b>
              </div>
              <div>
                <i style={{ background: 'var(--mint-2)' }} />
                Breadth <b>64</b>
              </div>
              <div>
                <i style={{ background: 'var(--mint-3)' }} />
                Liquidity <b>81</b>
              </div>
              <div>
                <i style={{ background: 'var(--warn)' }} />
                Volatility <b>48</b>
              </div>
            </div>
          </div>
        </Card>

        <Card
          eyebrow="Regime composite"
          title="Risk-On · Low stress"
          sub="4 signals · 14 of 16 sub-signals confirm"
        >
          <RegimeSignalGrid />
        </Card>
      </div>

      {/* Fleet narrative + Top recommendation */}
      <div className="v3-grid-2 v3-gap-lg">
        <Card
          eyebrow="Fleet briefing"
          title="Your fleet is doing fine."
          sub="written 3 minutes ago · refresh every 15m"
        >
          <p className="narrative-lead">
            Six of seven bots are sized normally.{' '}
            <b>The seventh, mean-revert-spy, took a small stop overnight on the gap up</b> —
            that&apos;s its job, no action needed. Two ideas in validation finished overnight;
            one looks <b>promising</b>.
          </p>
          <div className="narrative-stats">
            <div>
              <b>6/7</b>
              <span>bots in nominal sizing</span>
            </div>
            <Hairline vertical />
            <div>
              <b>0</b>
              <span>circuit breakers active</span>
            </div>
            <Hairline vertical />
            <div>
              <b>2</b>
              <span>validations completed</span>
            </div>
            <Hairline vertical />
            <div>
              <b>1</b>
              <span>recommendation</span>
            </div>
          </div>
          <button className="v3-link">Read full briefing →</button>
        </Card>

        <Card
          eyebrow="Top recommendation"
          title="Reduce momentum-qqq from 18% → 12%"
          action={<Pill tone="warn">PRIORITY · MEDIUM</Pill>}
        >
          <p className="reco-lead">
            It&apos;s been correlated above 0.78 with breakout-spy for 8 days. You&apos;re
            carrying the same exposure twice.
          </p>
          <div className="reco-evidence">
            <div>
              <div className="lbl">Current correlation · 0 = unrelated · 1 = identical</div>
              <RecoCorrGauge value={0.78} threshold={0.7} />
              <div
                style={{
                  fontFamily: 'var(--f-mono)',
                  fontSize: 10,
                  color: 'var(--warn)',
                  marginTop: 4,
                }}
              >
                0.78 · above 0.70 watch threshold · 8 consecutive days
              </div>
            </div>
            <div>
              <div className="lbl">30-day correlation history · watch line at 0.70</div>
              <RecoCorrHistory />
              <div
                style={{
                  fontFamily: 'var(--f-mono)',
                  fontSize: 10,
                  color: 'var(--text-3)',
                  marginTop: 4,
                }}
              >
                Crossed watch line on day 22 · trending up since deploy
              </div>
            </div>
          </div>
          <div className="reco-actions">
            <button className="v3-btn-primary">Review evidence →</button>
            <button className="v3-btn-ghost">Snooze 24h</button>
            <button className="v3-btn-ghost">Dismiss</button>
          </div>
        </Card>
      </div>

      {/* Bot accordion */}
      <Card
        title="Your bots"
        sub="grouped by urgency · 7 bots · 1 reviewing"
        action={<button className="v3-link">Open Operations →</button>}
      >
        <BotGroup title="Risk Controls Active" tone="alert" count={0} forceOpen lockedOpen>
          <div className="empty-row">
            No circuit breakers active. We&apos;re showing this row anyway because if it
            ever fires, you&apos;d want to know.
          </div>
        </BotGroup>

        <BotGroup title="In Operation" tone="mint" count={5} forceOpen>
          {[
            { name: 'breakout-spy', state: 'active', days: 42, pnl: 1842, sharpe: 1.81, sizing: 100 },
            { name: 'momentum-qqq', state: 'active', days: 38, pnl: 920, sharpe: 1.43, sizing: 100, flag: 'drift' },
            { name: 'trend-iwm', state: 'active', days: 21, pnl: 612, sharpe: 1.62, sizing: 100 },
            { name: 'weak-signal-tlt', state: 'ramping', days: 4, pnl: 88, sharpe: 0.94, sizing: 45 },
            { name: 'pullback-xlk', state: 'active', days: 56, pnl: 2110, sharpe: 1.92, sizing: 100 },
          ].map((b) => (
            <BotRow key={b.name} {...b} />
          ))}
        </BotGroup>

        <BotGroup title="Standing Down" tone="warn" count={2}>
          {[
            {
              name: 'mean-revert-spy',
              state: 'paused_regime',
              days: 12,
              pnl: -180,
              sharpe: 0.82,
              sizing: 0,
              reason: 'regime: risk-on (waiting risk-off)',
            },
            {
              name: 'reversal-arkk',
              state: 'paused_user',
              days: 30,
              pnl: 240,
              sharpe: 1.12,
              sizing: 0,
              reason: 'you paused this on Apr 28',
            },
          ].map((b) => (
            <BotRow key={b.name} {...b} />
          ))}
        </BotGroup>
      </Card>

      {/* Diff feed */}
      <Card
        eyebrow="Diff since last visit"
        title="3 things changed while you were away"
        sub="last visit: Mon 8:14 PM ET · 14 hours ago"
      >
        <div className="diff-grid">
          <div className="diff-row">
            <span className="diff-time">+11h</span>
            <span className="diff-icon mint">▲</span>
            <span className="diff-text">
              <b>weak-signal-tlt</b> finished ramping
            </span>
            <Pill tone="mint">45% → 100% sizing</Pill>
          </div>
          <div className="diff-row">
            <span className="diff-time">+6h</span>
            <span className="diff-icon warn">●</span>
            <span className="diff-text">
              Recommendation generated for <b>momentum-qqq</b>
            </span>
            <Pill tone="warn">Reduce 18% → 12%</Pill>
          </div>
          <div className="diff-row">
            <span className="diff-time">+2h</span>
            <span className="diff-icon mint">✓</span>
            <span className="diff-text">
              2 backtests finished — &ldquo;breakout-iwm&rdquo; looks <b>promising</b>
            </span>
            <button className="v3-link">Open →</button>
          </div>
        </div>
      </Card>
    </div>
  );
}
