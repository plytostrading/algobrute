'use client';

/**
 * RegimeBandedChart — generic regime-segmented time-series chart.
 *
 * Extracted from the canonical implementation in
 * `components/insights/chapter-bodies/PerformanceChapter.tsx` →
 * `RegimeEquityChart`. Encodes the four patterns that consistently
 * felt right after six rounds of iteration on the Performance chapter:
 *
 *   1. aspect-ratio sizing — the SVG element fills 100% of its
 *      container's width, with `height: auto` + `aspectRatio: W / H`.
 *      Default `preserveAspectRatio="xMidYMid meet"` is retained so
 *      text never stretches.
 *
 *   2. Ribbon ↔ plot x-axis alignment — the regime ribbon strip
 *      rendered above the SVG uses inline `marginLeft` / `marginRight`
 *      derived from the chart's `PAD.l` / `PAD.r` as percentages of
 *      the viewBox width. This guarantees the ribbon's horizontal
 *      extent matches the plot area below it exactly, at any width.
 *
 *   3. Dashed regime-coloured band borders — each regime band uses
 *      independent fill / stroke opacities (`fillOpacity={0.12}` +
 *      `strokeOpacity={0.25}` + `strokeDasharray="2 4"`), so the
 *      dashed frame stays visible while the fill stays soft. A
 *      single `opacity` attribute would dim both equally.
 *
 *   4. Hover tooltip with regime context — crosshair vertical line
 *      at the hovered index, regime-coloured highlight dot on the
 *      plotted series, and an absolutely-positioned tooltip that
 *      shows date + value + regime dot + scope eyebrow + regime
 *      name + italic description. Tooltip flips to the left side
 *      when it would overflow the chart wrap on the right.
 *
 * Generic on the regime key type — typical concrete instantiations
 * are `RegimeBandedChart<number>` (the 4-state IntEnum used by
 * trade-entry regimes) or `RegimeBandedChart<string>` (the
 * hierarchical-regime composite-key surfaces use).
 *
 * NOTE on the upstream original: that implementation also did
 * internal accumulation of per-trade pnl into a cumulative-equity
 * walk + prepended a (0, first-regime) anchor. That transformation
 * is specific to the cumulative-equity use case, so this primitive
 * removes it — callers pre-compute their `value` series. This is
 * the only intentional API deviation from the source pattern.
 */

import {
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type RegimePoint<TRegime extends string | number = number> = {
  /** ISO-ish date string used both for x-axis ticks and the tooltip. */
  date: string;
  /** Y-axis value (cumulative P&L %, price, drawdown, etc). */
  value: number;
  /** Regime key — must match a `RegimeConfig.key`. */
  regime: TRegime;
};

export type RegimeConfig<TRegime extends string | number = number> = {
  /** Stable key used to group points + look up colour/name/description. */
  key: TRegime;
  /** Display name (e.g. "Normal", "Elevated Vol"). */
  name: string;
  /** Any CSS colour token (`var(--mint)`, `oklch(...)`, `#aabbcc`, ...). */
  color: string;
  /**
   * Optional short label used as the inline band label when the band
   * is too narrow for the full name. Defaults to `name.toUpperCase()`.
   */
  shortLabel?: string;
  /**
   * Optional italic description shown in the hover tooltip. Mirrors
   * the `REGIME_DESCRIPTIONS` pattern used by the Performance chapter
   * and Market Context surfaces.
   */
  description?: string;
};

export interface RegimeBandedChartProps<
  TRegime extends string | number = number,
> {
  /** Time-ordered series of points. Component does NOT sort or accumulate. */
  points: RegimePoint<TRegime>[];
  /** Palette + descriptions. Looked up by `RegimePoint.regime`. */
  regimes: RegimeConfig<TRegime>[];
  /** Card eyebrow (small uppercase label above the title). */
  eyebrow?: string;
  /** Card title beneath the eyebrow. */
  title?: string;
  /** Y-axis title overlaid inside the SVG's top margin. */
  yLabel?: string;
  /** X-axis title beneath the date ticks. */
  xLabel?: string;
  /** Tooltip eyebrow above the regime name. Defaults to `"Regime"`. */
  tooltipScope?: string;
  /**
   * Formatter for the value shown in the y-axis ticks AND tooltip.
   * Defaults to a signed-percent formatter `+X.XX%`.
   */
  formatValue?: (v: number) => string;
  /** Show the proportional regime ribbon above the chart. Default `true`. */
  showRibbon?: boolean;
  /** Show the rich legend below the chart. Default `true`. */
  showLegend?: boolean;
  /** Visual height at native viewBox width. Defaults to `288`. */
  viewBoxHeight?: number;
  /** Empty-state copy when `points.length < 2`. */
  emptyMessage?: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function defaultFormatValue(v: number): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function fmtDateTick(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 7);
  return d.toLocaleDateString('en-US', {
    month: 'short',
    year: '2-digit',
  });
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function RegimeBandedChart<TRegime extends string | number = number>({
  points,
  regimes,
  eyebrow,
  title,
  yLabel,
  xLabel,
  tooltipScope = 'Regime',
  formatValue = defaultFormatValue,
  showRibbon = true,
  showLegend = true,
  viewBoxHeight = 288,
  emptyMessage = 'Need at least 2 points to draw the regime-segmented chart.',
}: RegimeBandedChartProps<TRegime>) {
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const reactId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  // Build a lookup map once per regimes-prop change. Use String() as the
  // map key so both string and number regime keys behave identically.
  const regimeMap = useMemo(() => {
    const m = new Map<string, RegimeConfig<TRegime>>();
    for (const r of regimes) m.set(String(r.key), r);
    return m;
  }, [regimes]);

  const lookup = (k: TRegime): RegimeConfig<TRegime> | undefined =>
    regimeMap.get(String(k));

  const colorOf = (k: TRegime): string =>
    lookup(k)?.color ?? 'var(--mint)';

  const nameOf = (k: TRegime): string => lookup(k)?.name ?? String(k);

  const shortOf = (k: TRegime): string => {
    const cfg = lookup(k);
    if (cfg?.shortLabel) return cfg.shortLabel;
    return (cfg?.name ?? String(k)).toUpperCase();
  };

  if (points.length < 2) {
    return (
      <div className="rbc-card">
        <div
          style={{
            height: 240,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--surface-2)',
            borderRadius: 6,
            color: 'var(--text-3)',
            fontFamily: 'var(--f-mono)',
            fontSize: 11,
          }}
        >
          {emptyMessage}
        </div>
      </div>
    );
  }

  // ─── Build contiguous regime segments ────────────────────────────────────
  type Seg = {
    rg: TRegime;
    start: number;
    end: number;
    startDate: string;
    endDate: string;
  };
  const segs: Seg[] = [];
  let cur: Seg = {
    rg: points[0].regime,
    start: 0,
    end: 0,
    startDate: points[0].date,
    endDate: points[0].date,
  };
  for (let i = 1; i < points.length; i++) {
    if (String(points[i].regime) !== String(cur.rg)) {
      cur.end = i;
      cur.endDate = points[i].date;
      segs.push({ ...cur });
      cur = {
        rg: points[i].regime,
        start: i,
        end: i,
        startDate: points[i].date,
        endDate: points[i].date,
      };
    }
  }
  cur.end = points.length - 1;
  cur.endDate = points[points.length - 1].date;
  segs.push(cur);

  // ─── Per-regime tallies for the rich legend ──────────────────────────────
  type Tally = {
    k: string;
    name: string;
    color: string;
    points: number;
    days: number;
  };
  const tallyMap = new Map<string, Tally>();
  for (const s of segs) {
    const k = String(s.rg);
    const pointsInSeg = Math.max(0, s.end - s.start);
    const dms =
      new Date(s.endDate).getTime() - new Date(s.startDate).getTime();
    const days = Math.max(
      1,
      Math.floor(dms / (24 * 3600 * 1000)) + 1,
    );
    const t = tallyMap.get(k) ?? {
      k,
      name: nameOf(s.rg),
      color: colorOf(s.rg),
      points: 0,
      days: 0,
    };
    t.points += pointsInSeg;
    t.days += days;
    tallyMap.set(k, t);
  }
  const tallies = Array.from(tallyMap.values()).sort(
    (a, b) => b.points - a.points,
  );

  // ─── Chart geometry — matches PerformanceChapter exactly ────────────────
  const W = 920;
  const H = viewBoxHeight;
  const PAD = { l: 10, r: 6, t: 22, b: 32 };
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const plotLeftPct = (PAD.l / W) * 100;
  const plotRightPct = (PAD.r / W) * 100;
  const values = points.map((p) => p.value);
  const minV = Math.min(0, ...values) * 1.05 - 0.5;
  const maxV = Math.max(0, ...values) * 1.05 + 0.5;
  const range = maxV - minV || 1;
  const xOf = (i: number) =>
    PAD.l + (i / (points.length - 1)) * innerW;
  const yOf = (v: number) =>
    PAD.t + (1 - (v - minV) / range) * innerH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = minV + t * range;
    return { y: PAD.t + (1 - t) * innerH, label: v };
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const idx = Math.min(
      points.length - 1,
      Math.floor(t * (points.length - 1)),
    );
    return { x: PAD.l + t * innerW, date: points[idx].date };
  });

  const totalSpanMs =
    new Date(points[points.length - 1].date).getTime() -
      new Date(points[0].date).getTime() || 1;

  // The card has zero visual chrome of its own if eyebrow/title are
  // omitted — caller can wrap it in their own header card.
  const showHead = Boolean(eyebrow || title || regimes.length > 0);

  return (
    <div className="rbc-card">
      {showHead && (
        <div className="rbc-head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            {title && <div className="rbc-title">{title}</div>}
            {regimes.length > 0 && (
              <div className="rbc-palette-legend">
                {tallies.map((t) => (
                  <span key={t.k}>
                    <i style={{ background: t.color }} />
                    {t.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Regime ribbon strip ─────────────────────────────────────────── */}
      {showRibbon && (
        <div
          className="rbc-ribbon"
          style={{
            marginLeft: `${plotLeftPct}%`,
            marginRight: `${plotRightPct}%`,
          }}
        >
          {segs.map((s, i) => {
            const segMs =
              new Date(s.endDate).getTime() -
              new Date(s.startDate).getTime();
            const pct = (Math.max(1, segMs) / totalSpanMs) * 100;
            const longLabel = nameOf(s.rg);
            const shortLabel = shortOf(s.rg);
            return (
              <div
                key={`rib-${i}`}
                className="rbc-ribbon-seg"
                style={{
                  width: `${Math.max(0.5, pct)}%`,
                  background: colorOf(s.rg),
                }}
                title={`${longLabel} · ${s.startDate} → ${s.endDate}`}
              >
                {pct > 10 ? longLabel : pct > 4 ? shortLabel : ''}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Main chart (hover crosshair + tooltip) ──────────────────────── */}
      <div className="rbc-chart-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          style={
            {
              width: '100%',
              height: 'auto',
              aspectRatio: `${W} / ${H}`,
              display: 'block',
            } satisfies CSSProperties
          }
          onMouseMove={(e) => {
            const svg = svgRef.current;
            const wrap = wrapRef.current;
            if (!svg || !wrap) return;
            const rect = svg.getBoundingClientRect();
            const wrapRect = wrap.getBoundingClientRect();
            const clientX = e.clientX - rect.left;
            const vbX = (clientX / rect.width) * W;
            if (vbX < PAD.l || vbX > W - PAD.r) {
              setHoverIdx(null);
              return;
            }
            const idx = Math.round(
              ((vbX - PAD.l) / innerW) * (points.length - 1),
            );
            setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
            setHoverPos({
              x: e.clientX - wrapRect.left,
              y: e.clientY - wrapRect.top,
            });
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Regime band backgrounds — soft 12% fill + dashed 25% stroke */}
          {segs.map((s, i) => (
            <rect
              key={`band-${i}`}
              x={xOf(s.start)}
              y={PAD.t}
              width={xOf(s.end) - xOf(s.start)}
              height={innerH}
              fill={colorOf(s.rg)}
              fillOpacity={0.12}
              stroke={colorOf(s.rg)}
              strokeOpacity={0.25}
              strokeWidth={1}
              strokeDasharray="2 4"
            />
          ))}

          {/* Inline regime label at top-centre of each band */}
          {segs.map((s, i) => {
            const xStart = xOf(s.start);
            const xEnd = xOf(s.end);
            const bw = xEnd - xStart;
            if (bw < 30) return null;
            return (
              <text
                key={`bandlabel-${i}`}
                x={(xStart + xEnd) / 2}
                y={PAD.t + 11}
                textAnchor="middle"
                fontSize={10}
                fontFamily="var(--f-mono)"
                fontWeight={600}
                fill={colorOf(s.rg)}
                opacity={0.85}
              >
                {bw > 80 ? nameOf(s.rg) : shortOf(s.rg)}
              </text>
            );
          })}

          {/* Y gridlines */}
          {yTicks.map((t, i) => (
            <line
              key={`grid-${i}`}
              x1={PAD.l}
              x2={W - PAD.r}
              y1={t.y}
              y2={t.y}
              stroke="var(--hairline)"
              strokeWidth="0.5"
              strokeDasharray="3 3"
            />
          ))}

          {/* Y-axis tick labels overlaid inside the plot, with halo */}
          {yTicks.map((t, i) => (
            <text
              key={`ylab-${i}`}
              x={PAD.l + 4}
              y={t.y + 3}
              textAnchor="start"
              fontSize={9.5}
              fontFamily="var(--f-mono)"
              fill="var(--text-3)"
              stroke="var(--surface)"
              strokeWidth={3}
              paintOrder="stroke fill"
            >
              {formatValue(t.label)}
            </text>
          ))}

          {/* Zero line when zero is in range */}
          {minV <= 0 && maxV >= 0 && (
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={yOf(0)}
              y2={yOf(0)}
              stroke="var(--hairline-strong)"
              strokeWidth="0.9"
            />
          )}

          {/* Series polyline, split + coloured per regime segment */}
          {segs.map((s, i) => {
            const segPts: string[] = [];
            for (let j = s.start; j <= s.end; j++) {
              segPts.push(`${xOf(j)},${yOf(points[j].value)}`);
            }
            return (
              <polyline
                key={`line-${i}`}
                points={segPts.join(' ')}
                fill="none"
                stroke={colorOf(s.rg)}
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}

          {/* X-axis tick labels */}
          {xTicks.map((t, i) => (
            <text
              key={`xlab-${i}`}
              x={t.x}
              y={H - PAD.b + 14}
              textAnchor={
                i === 0
                  ? 'start'
                  : i === xTicks.length - 1
                  ? 'end'
                  : 'middle'
              }
              fontSize={9.5}
              fontFamily="var(--f-mono)"
              fill="var(--text-3)"
            >
              {fmtDateTick(t.date)}
            </text>
          ))}

          {/* Y-axis title (optional) */}
          {yLabel && (
            <text
              x={PAD.l + 4}
              y={PAD.t - 8}
              textAnchor="start"
              fontSize={9}
              fontFamily="var(--f-mono)"
              fontWeight={600}
              fill="var(--text-2)"
              letterSpacing="0.08em"
            >
              {yLabel}
            </text>
          )}

          {/* X-axis title (optional) */}
          {xLabel && (
            <text
              x={PAD.l + innerW / 2}
              y={H - 4}
              textAnchor="middle"
              fontSize={9}
              fontFamily="var(--f-mono)"
              fontWeight={600}
              fill="var(--text-2)"
              letterSpacing="0.08em"
            >
              {xLabel}
            </text>
          )}

          {/* Hover crosshair + highlight dot */}
          {hoverIdx != null && (
            <>
              <line
                x1={xOf(hoverIdx)}
                x2={xOf(hoverIdx)}
                y1={PAD.t}
                y2={H - PAD.b}
                stroke="var(--text-3)"
                strokeWidth={1}
                strokeDasharray="2 3"
                opacity={0.55}
                pointerEvents="none"
              />
              <circle
                cx={xOf(hoverIdx)}
                cy={yOf(points[hoverIdx].value)}
                r={5}
                fill={colorOf(points[hoverIdx].regime)}
                stroke="var(--bg)"
                strokeWidth={2}
                pointerEvents="none"
              />
            </>
          )}
        </svg>

        {/* Hover tooltip — overflow-flips to the left when too close to
            the right edge of the wrap. */}
        {hoverIdx != null && hoverPos && (() => {
          const p = points[hoverIdx];
          const cfg = lookup(p.regime);
          const wrapWidth = wrapRef.current?.offsetWidth ?? W;
          const TIP_W = 260;
          const leftOf =
            hoverPos.x + 16 + TIP_W > wrapWidth
              ? hoverPos.x - 16 - TIP_W
              : hoverPos.x + 16;
          return (
            <div
              className="rbc-tooltip"
              key={`tip-${reactId}`}
              style={{
                left: Math.max(0, leftOf),
                top: Math.max(0, hoverPos.y - 12),
              }}
            >
              <div className="head">
                <span className="date">{p.date || '—'}</span>
                <span className={`val ${p.value >= 0 ? 'pos' : 'neg'}`}>
                  {formatValue(p.value)}
                </span>
              </div>
              <div className="body">
                <span
                  className="dot"
                  style={{ background: cfg?.color ?? 'var(--mint)' }}
                />
                <div className="info">
                  <div className="scope">{tooltipScope}</div>
                  <div className="label">{cfg?.name ?? String(p.regime)}</div>
                  {cfg?.description && (
                    <div className="desc">{cfg.description}</div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* ── Rich regime legend ──────────────────────────────────────────── */}
      {showLegend && tallies.length > 0 && (
        <div className="rbc-legend">
          <span className="lbl">Regimes observed</span>
          {tallies.map((t) => (
            <span key={t.k} className="rbc-legend-item">
              <i style={{ background: t.color }} />
              <span className="name">{t.name}</span>
              <span className="qty">
                {t.points}p · {t.days}d
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
