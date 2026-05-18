'use client';

/**
 * Insights — v3 chapter-based storyboard port from App B's
 * InsightsRedesigned. Replaces the prior tabbed Insights with a bento
 * grid of 5 chapter covers + a sticky chapter rail.
 *
 * Default state: bento grid of 5 chapter cards. Each card has an
 * eyebrow + sentiment pill + italic display question + headline + a
 * teaser visualization specific to that chapter + pull quote +
 * "Open chapter →" CTA.
 *
 * Selecting a chapter (rail or cover click) drills into a focused
 * view. For Slice 1 the drill-down content is a placeholder that
 * defers to the existing tabbed Insights content (JournalTab,
 * AnalyticsTab, AttributionTab, BacktestAnalysisTab) when wired up.
 * The cover state IS the main visual win the user flagged as missing.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { Beeswarm } from '@/components/v3/charts';

// ---------------------------------------------------------------------------
// Chapter metadata + seeded inline data
// ---------------------------------------------------------------------------

type ChapterSentiment = 'positive' | 'neutral' | 'caution' | 'warning';

interface Chapter {
  id: string;
  num: string;
  eyebrow: string;
  question: string;
  headline: string;
  sentiment: ChapterSentiment;
  pull: string;
  sub: string;
}

const CHAPTERS: Chapter[] = [
  {
    id: 'performance',
    num: '01',
    eyebrow: 'Performance',
    question: 'Did it work?',
    headline: '+24.6% over 24 months, with a Sharpe of 1.31.',
    sentiment: 'positive',
    pull: 'Sharpe 1.31',
    sub: 'PSR 89 · 16/24 months positive',
  },
  {
    id: 'reliability',
    num: '02',
    eyebrow: 'Reliability',
    question: 'Is the edge real, or are we just lucky?',
    headline: 'Five of six skill axes clear the 70-line. Bootstrap CI excludes zero.',
    sentiment: 'positive',
    pull: 'PSR 89 · DSR 76',
    sub: 'Bootstrap CI [0.94, 1.68]',
  },
  {
    id: 'regimes',
    num: '03',
    eyebrow: 'Regimes',
    question: 'Where does the edge actually live?',
    headline: 'Calm-market system. 71% WR in Low-Vol & Normal; Crisis disqualified.',
    sentiment: 'caution',
    pull: 'Crisis abstain',
    sub: '64% of trades in Normal regime',
  },
  {
    id: 'distribution',
    num: '04',
    eyebrow: 'Distribution',
    question: 'What does the edge look like up close?',
    headline: 'Right-tailed (skew +0.31). Tail ratio 1.24 — winners bigger than losers.',
    sentiment: 'neutral',
    pull: 'Skew +0.31',
    sub: 'Tail ratio 1.24 · Kurtosis +1.05',
  },
  {
    id: 'trades',
    num: '05',
    eyebrow: 'Trades',
    question: 'Every trade, fully attributed.',
    headline: '84 closed trades · 58.4% win-rate · net +$24,612.',
    sentiment: 'neutral',
    pull: '84 trades',
    sub: 'Avg win +$612 · Avg loss −$298',
  },
];

const REGIMES = [
  { key: 'lowvol', name: 'Low Vol', color: 'oklch(0.78 0.10 220)' },
  { key: 'normal', name: 'Normal', color: 'var(--mint)' },
  { key: 'elev', name: 'Elevated Vol', color: 'var(--warn)' },
  { key: 'crisis', name: 'Crisis', color: 'var(--alert)' },
] as const;

// Deterministic seeded random — keeps the storyboard stable across renders.
function makeRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return (s >>> 0) / 4294967296;
  };
}

function useStoryboardData() {
  return useMemo(() => {
    const r = makeRng(31);
    const monthly = Array.from({ length: 24 }, (_, i) => ({
      i,
      label: i,
      ret: (r() - 0.42) * 6.5,
    }));
    let cum = 0;
    const cumulative = monthly.map((m) => {
      cum += m.ret;
      return { ...m, cum };
    });
    const trades = Array.from({ length: 84 }, (_, i) => {
      const win = r() > 0.42;
      const pnlPct = (win ? 1 : -1) * (0.5 + r() * 3.5);
      const side: 'long' | 'short' = r() > 0.6 ? 'short' : 'long';
      const tickers = ['SPY', 'QQQ', 'IWM', 'AAPL', 'NVDA', 'META', 'TSLA', 'XLK', 'XLE', 'XLF'];
      const rg = REGIMES[Math.floor(r() * 4)];
      return {
        id: i + 1,
        ticker: tickers[Math.floor(r() * tickers.length)],
        side,
        pnlPct,
        regime: rg.key,
        regimeName: rg.name,
      };
    });
    const byRegime = REGIMES.map((rg) => {
      const rt = trades.filter((t) => t.regime === rg.key);
      const wins = rt.filter((t) => t.pnlPct > 0);
      return {
        ...rg,
        n: rt.length,
        winRate: rt.length ? wins.length / rt.length : 0,
        qualified: rg.key !== 'crisis',
      };
    });
    return { monthly, cumulative, trades, byRegime };
  }, []);
}

// ---------------------------------------------------------------------------
// MiniSpark + MiniRadar — small SVG embeds for cover teasers
// ---------------------------------------------------------------------------

function MiniSpark({
  values,
  color = 'var(--mint)',
  height = 36,
}: {
  values: number[];
  color?: string;
  height?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = values
    .map(
      (v, i) =>
        `${(i / (values.length - 1)) * 100},${100 - ((v - min) / (max - min || 1)) * 100}`,
    )
    .join(' ');
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ width: '100%', height }}
    >
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MiniRadar({
  axes,
  color = 'var(--mint)',
  size = 90,
}: {
  axes: number[];
  color?: string;
  size?: number;
}) {
  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 4;
  const angle = (i: number) => (i / axes.length) * Math.PI * 2 - Math.PI / 2;
  const pts = axes
    .map((ax, i) => {
      const a = angle(i);
      const r = (ax / 100) * R;
      return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
    })
    .join(' ');
  const frame = Array.from({ length: 6 })
    .map((_, i) => {
      const a = angle(i);
      return `${cx + Math.cos(a) * R},${cy + Math.sin(a) * R}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size }}>
      <polygon points={frame} fill="none" stroke="var(--hairline)" strokeWidth={0.5} />
      <polygon
        points={pts}
        fill={color}
        fillOpacity={0.25}
        stroke={color}
        strokeWidth={1.4}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Chapter cover card
// ---------------------------------------------------------------------------

function ChapterCoverCard({
  c,
  onOpen,
  children,
}: {
  c: Chapter;
  onOpen: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <article
      className={`ir-chapter-cover ${c.sentiment}`}
      onClick={() => onOpen(c.id)}
    >
      <div className="ir-cover-head">
        <span className="ir-cover-num">{c.num}</span>
        <span className="ir-cover-eyebrow">{c.eyebrow}</span>
        <span className={`ir-cover-sentiment ${c.sentiment}`}>{c.sentiment}</span>
      </div>
      <h3 className="ir-cover-question">{c.question}</h3>
      <p className="ir-cover-headline">{c.headline}</p>
      <div className="ir-cover-teaser">{children}</div>
      <footer className="ir-cover-foot">
        <div>
          <div className="ir-cover-pull">{c.pull}</div>
          <div className="ir-cover-sub">{c.sub}</div>
        </div>
        <button className="ir-cover-cta">Open chapter →</button>
      </footer>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const SENTIMENT_LABEL: Record<ChapterSentiment, string> = {
  positive: 'positive',
  neutral: 'neutral',
  caution: 'caution',
  warning: 'warning',
};
void SENTIMENT_LABEL; // reserved for future drill-down meta

export default function InsightsPage() {
  const [chapter, setChapter] = useState<string | null>(null);
  const data = useStoryboardData();
  const cur = chapter ? CHAPTERS.find((c) => c.id === chapter) ?? null : null;

  return (
    <div className="ir-page">
      <header className="vr-hero">
        <div>
          <div className="eyebrow">Insights · BREAKOUT-IWM v3</div>
          <h1 className="vr-hero-title">
            Five chapters, one verdict —{' '}
            <span style={{ color: 'var(--mint)' }}>pick one to dig into.</span>
          </h1>
          <p
            style={{
              color: 'var(--text-3)',
              maxWidth: 760,
              marginTop: 8,
              fontSize: 13,
            }}
          >
            The strategy&apos;s full report broken into five short stories. Each
            chapter answers one question. Together they answer the bigger one:{' '}
            <i>should we deploy this?</i>
          </p>
        </div>
      </header>

      <nav className="ir-chapter-rail">
        <button
          className={`ir-chapter-tab ${chapter === null ? 'on' : ''}`}
          onClick={() => setChapter(null)}
        >
          <span className="ir-chapter-num">00</span>
          <span className="ir-chapter-lbl">All chapters</span>
        </button>
        {CHAPTERS.map((c) => (
          <button
            key={c.id}
            className={`ir-chapter-tab ${chapter === c.id ? 'on' : ''}`}
            onClick={() => setChapter(c.id)}
          >
            <span className="ir-chapter-num">{c.num}</span>
            <span className="ir-chapter-lbl">{c.eyebrow}</span>
          </button>
        ))}
      </nav>

      {cur ? (
        <div className="ir-chapter-focus">
          <div className="ir-chapter-focus-head">
            <button className="ir-back-to-all" onClick={() => setChapter(null)}>
              ← All chapters
            </button>
            <div className="ir-focus-meta">
              <span className="ir-cover-num">{cur.num}</span>
              <span className="ir-cover-eyebrow">{cur.eyebrow}</span>
              <h2 className="ir-cover-question" style={{ marginLeft: 8 }}>
                {cur.question}
              </h2>
            </div>
          </div>
          <div className="v3-card">
            <div className="v3-card-body" style={{ padding: 32 }}>
              <div className="eyebrow">Chapter content</div>
              <h3 className="v3-h2" style={{ fontSize: 24, marginTop: 6 }}>
                Drill-down view coming in next wave
              </h3>
              <p
                style={{
                  color: 'var(--text-3)',
                  maxWidth: 720,
                  marginTop: 12,
                  fontSize: 13,
                }}
              >
                {cur.headline} The deep-dive panels for this chapter — KPI
                tables, regime-conditional analyses, bootstrap distributions,
                trade journals — are queued for the next port wave. The cover
                + rail surface ships now so the storyboard pattern is in place.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="ir-bento">
          {/* 01 Performance */}
          <ChapterCoverCard c={CHAPTERS[0]} onOpen={setChapter}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="ir-cover-stats">
                {[
                  ['Return', '+24.6%', 'mint'],
                  ['Sharpe', '1.31', 'mint'],
                  ['Max DD', '−6.2%', 'alert'],
                  ['Win', '58.4%', 'mint'],
                ].map(([lbl, val, tone], i) => (
                  <div key={i} className="ir-cover-stat">
                    <div className="lbl">{lbl}</div>
                    <div className={`val ${tone}`}>{val}</div>
                  </div>
                ))}
              </div>
              <MiniSpark values={data.cumulative.map((c) => c.cum)} color="var(--mint)" height={48} />
            </div>
          </ChapterCoverCard>

          {/* 02 Reliability */}
          <ChapterCoverCard c={CHAPTERS[1]} onOpen={setChapter}>
            <div className="ir-cover-radar-wrap">
              <MiniRadar axes={[89, 76, 81, 82, 74, 71]} color="var(--mint)" size={110} />
              <div className="ir-cover-axis-list">
                {[
                  ['PSR', 89, ''],
                  ['DSR', 76, ''],
                  ['Path Cons.', 81, ''],
                  ['Anti-Ofit', 82, ''],
                  ['Reliability', 74, ''],
                  ['Boot CI', 71, 'warn'],
                ].map(([lbl, val, tone]) => (
                  <div key={String(lbl)} className="ir-cover-axis-row">
                    <span className="lbl">{lbl}</span>
                    <span className={`val ${String(tone)}`}>{val}</span>
                  </div>
                ))}
              </div>
            </div>
          </ChapterCoverCard>

          {/* 03 Regimes */}
          <ChapterCoverCard c={CHAPTERS[2]} onOpen={setChapter}>
            <div className="ir-cover-regime-list">
              {data.byRegime.map((rg) => (
                <div key={rg.key} className="ir-cover-regime-row">
                  <span className={`vr-regime-badge r-${rg.key}`}>{rg.name}</span>
                  <div className="ir-cover-regime-bar">
                    <div style={{ width: `${rg.winRate * 100}%`, background: rg.color }} />
                  </div>
                  <span className="val">{(rg.winRate * 100).toFixed(0)}%</span>
                  <span className={`qual ${rg.qualified ? 'ok' : 'no'}`}>
                    {rg.qualified ? '✓' : '✕'}
                  </span>
                </div>
              ))}
            </div>
          </ChapterCoverCard>

          {/* 04 Distribution */}
          <ChapterCoverCard c={CHAPTERS[3]} onOpen={setChapter}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <Beeswarm
                values={data.trades.map((t) => t.pnlPct)}
                width={420}
                height={70}
                color="mint"
              />
              <div className="ir-cover-stats">
                {[
                  ['Skew', '+0.31', 'mint'],
                  ['Tail', '1.24', 'mint'],
                  ['VaR-95', '−3.1%', 'alert'],
                  ['CVaR-95', '−4.2%', 'alert'],
                ].map(([lbl, val, tone], i) => (
                  <div key={i} className="ir-cover-stat">
                    <div className="lbl">{lbl}</div>
                    <div className={`val ${tone}`}>{val}</div>
                  </div>
                ))}
              </div>
            </div>
          </ChapterCoverCard>

          {/* 05 Trades */}
          <ChapterCoverCard c={CHAPTERS[4]} onOpen={setChapter}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="ir-cover-stats">
                {[
                  ['Trades', '84', 'mint'],
                  ['Win', '58%', 'mint'],
                  ['Net', '+$24.6k', 'mint'],
                  ['Avg win', '+$612', 'mint'],
                ].map(([lbl, val, tone], i) => (
                  <div key={i} className="ir-cover-stat">
                    <div className="lbl">{lbl}</div>
                    <div className={`val ${tone}`}>{val}</div>
                  </div>
                ))}
              </div>
              <div className="ir-cover-mini-table">
                {data.trades.slice(0, 4).map((t) => (
                  <div key={t.id} className="ir-cover-trade-row">
                    <span
                      style={{
                        color: 'var(--text)',
                        fontFamily: 'var(--f-mono)',
                        fontSize: 10,
                      }}
                    >
                      {t.ticker}
                    </span>
                    <span className={`ir-side ${t.side}`}>{t.side.toUpperCase()}</span>
                    <span className={`val ${t.pnlPct >= 0 ? 'pos' : 'neg'}`}>
                      {t.pnlPct >= 0 ? '+' : ''}
                      {t.pnlPct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </ChapterCoverCard>
        </div>
      )}
    </div>
  );
}
