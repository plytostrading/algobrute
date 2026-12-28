'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
  EditorialHoverTooltip,
  useFloatingTooltip,
} from '@/components/equity-report/EditorialPrimitives';
import { viridis } from '@/lib/equityReportAnalytics';
import {
  chapterStarterQuestions,
  serializeJitSectionMarkdown,
  type JitAppendixBlock,
  type JitBlock,
  type JitChartBlock,
  type JitMetricStripBlock,
  type JitNarrativeBlock,
  type JitReportSectionSpec,
  type JitTableBlock,
  type JitTierBHandoffBlock,
  type JitTone,
} from '@/lib/jitLayoutEngine';
import type { ReportChapterId } from '@/types/equityReport';

// ---------------------------------------------------------------------------
// Shared Styling Helpers (Warm Paper Editorial — Zero Pills, Zero Tinted Boxes)
// ---------------------------------------------------------------------------

function toneTextClass(tone?: JitTone): string {
  switch (tone) {
    case 'good':
      return 'text-mint';
    case 'warn':
      return 'text-warn';
    case 'bad':
      return 'text-alert';
    default:
      return 'text-text';
  }
}

function toneFillColor(tone?: JitTone): string {
  switch (tone) {
    case 'good':
      return 'var(--mint)';
    case 'warn':
      return 'var(--warn)';
    case 'bad':
      return 'var(--alert)';
    default:
      return 'var(--mint-3)';
  }
}

function formatAxisNum(v: number, unit?: string): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  let core: string;
  if (abs >= 1_000_000) core = `${(v / 1_000_000).toFixed(1)}M`;
  else if (abs >= 10_000) core = `${(v / 1_000).toFixed(0)}k`;
  else if (abs >= 1_000) core = `${(v / 1_000).toFixed(1)}k`;
  else if (abs >= 100) core = v.toFixed(0);
  else if (abs >= 10) core = v.toFixed(1);
  else core = v.toFixed(2);

  if (unit === '$') return v < 0 ? `-$${core.replace('-', '')}` : `$${core}`;
  if (unit === '%') return `${core}%`;
  return core;
}

function niceDomain(minVal: number, maxVal: number, includeZero = false): [number, number] {
  let lo = includeZero ? Math.min(0, minVal) : minVal;
  let hi = includeZero ? Math.max(0, maxVal) : maxVal;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  if (Math.abs(hi - lo) < 1e-9) {
    const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 0.1 : 1;
    lo -= pad;
    hi += pad;
  } else {
    const pad = (hi - lo) * 0.08;
    if (!includeZero || lo < 0) lo -= pad;
    if (!includeZero || hi > 0) hi += pad;
  }
  return [lo, hi];
}

function yTicks(lo: number, hi: number, count = 4): number[] {
  const out: number[] = [];
  for (let i = 0; i <= count; i++) {
    out.push(lo + ((hi - lo) * i) / count);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Interactive SVG Chart Renderer (6 Closed Kinds: line, bar, histogram,
// scatter, fan, heatmap — every chart has explicit X/Y axes & hover readout)
// ---------------------------------------------------------------------------

const SVG_W = 920;
const SVG_H = 264;
const PAD = { top: 20, right: 24, bottom: 50, left: 68 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

function JitSvgChart({ block }: { block: JitChartBlock }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverCell, setHoverCell] = useState<{ r: number; c: number } | null>(null);
  const { tooltip, showTooltip, moveTooltip, hideTooltip } = useFloatingTooltip();

  if (block.kind === 'heatmap' && block.heatmap) {
    const { xLabels, yLabels, values } = block.heatmap;
    const valueSuffix = block.heatmap.valueSuffix ?? '';
    const invertColor = Boolean(block.heatmap.invertColor);
    const flatFinite = values
      .flat()
      .filter((v): v is number => v != null && Number.isFinite(v));
    const minV = flatFinite.length > 0 ? Math.min(...flatFinite) : 0;
    const maxV = flatFinite.length > 0 ? Math.max(...flatFinite) : 1;
    const span = maxV - minV > 1e-12 ? maxV - minV : 1;

    const activeReadout =
      hoverCell != null
        ? (() => {
            const val = values[hoverCell.r]?.[hoverCell.c];
            return `${block.yLabel} ${yLabels[hoverCell.r]} × ${block.xLabel} ${xLabels[hoverCell.c]}: ${
              val != null && Number.isFinite(val) ? `${val}${valueSuffix}` : '—'
            }`;
          })()
        : null;

    return (
      <figure className="space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <figcaption className="font-display text-lg font-normal text-text">
              {block.title}
            </figcaption>
            {block.subtitle && (
              <p className="text-xs text-text-2">{block.subtitle}</p>
            )}
          </div>
          <span className="font-mono text-[11px] tabular-nums text-text-2">
            {activeReadout ?? `${block.yLabel} × ${block.xLabel}`}
          </span>
        </div>

        <div className="er-table-scroll">
          <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-hairline">
                <th className="py-1.5 pr-3 text-left text-[10px] uppercase tracking-[0.06em] text-text-3 font-normal">
                  {block.yLabel} \ {block.xLabel}
                </th>
                {xLabels.map((xl) => (
                  <th
                    key={xl}
                    className="py-1.5 px-2 text-center text-[10px] uppercase tracking-[0.05em] text-text-2 font-normal"
                  >
                    {xl}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {yLabels.map((yl, rIdx) => (
                <tr key={yl} className="border-b border-hairline">
                  <th className="py-2 pr-3 text-left text-text-2 font-normal whitespace-nowrap">
                    {yl}
                  </th>
                  {xLabels.map((xl, cIdx) => {
                    const val = values[rIdx]?.[cIdx] ?? null;
                    const norm =
                      val != null && Number.isFinite(val) ? (val - minV) / span : 0;
                    const t = invertColor ? 1 - norm : norm;
                    const bg = val != null && Number.isFinite(val) ? viridis(t) : 'transparent';
                    const textColor =
                      val == null || !Number.isFinite(val)
                        ? 'var(--text-3)'
                        : t > 0.58
                          ? '#100f0d'
                          : '#faf9f6';
                    const isHovered = hoverCell?.r === rIdx && hoverCell?.c === cIdx;
                    return (
                      <td
                        key={`${yl}-${xl}`}
                        onMouseEnter={(e) => {
                          setHoverCell({ r: rIdx, c: cIdx });
                          showTooltip(e, {
                            title: `${block.yLabel} ${yl} × ${block.xLabel} ${xl}`,
                            subtitle: block.title,
                            rows: [
                              {
                                label: 'Value',
                                value:
                                  val != null && Number.isFinite(val)
                                    ? `${val.toFixed(2)}${valueSuffix}`
                                    : '—',
                              },
                            ],
                            context:
                              'Higher values shade brighter on the Viridis scale (inverted when lower is better).',
                          });
                        }}
                        onMouseMove={(e) => moveTooltip(e)}
                        onMouseLeave={() => {
                          setHoverCell(null);
                          hideTooltip();
                        }}
                        style={{ backgroundColor: bg, color: textColor }}
                        className={`py-2 px-2 text-center transition-opacity cursor-default ${
                          isHovered ? 'outline outline-1 outline-text' : ''
                        }`}
                      >
                        {val != null && Number.isFinite(val)
                          ? `${val.toFixed(2)}${valueSuffix}`
                          : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  // ---- Line Chart ----
  if (block.kind === 'line') {
    const series = (block.lineSeries ?? []).filter((s) => s.points.length > 0);
    if (series.length === 0) {
      return <EmptyChartNotice title={block.title} />;
    }

    const xLabels = series[0].points.map((p) => p.x);
    const nPts = xLabels.length;
    const allY = series.flatMap((s) => s.points.map((p) => p.y));
    for (const ref of block.referenceLines ?? []) allY.push(ref.y);
    const [yMin, yMax] = niceDomain(Math.min(...allY), Math.max(...allY), false);
    const ticks = yTicks(yMin, yMax, 4);

    const xToSvg = (i: number) =>
      nPts <= 1 ? PAD.left + PLOT_W / 2 : PAD.left + (i / (nPts - 1)) * PLOT_W;
    const yToSvg = (y: number) => PAD.top + ((yMax - y) / (yMax - yMin)) * PLOT_H;

    const xTickIndices = Array.from(
      new Set([0, Math.floor((nPts - 1) * 0.33), Math.floor((nPts - 1) * 0.67), nPts - 1]),
    ).filter((i) => i >= 0 && i < nPts);

    const activeIdx = hoverIdx != null && hoverIdx < nPts ? hoverIdx : null;
    const readout =
      activeIdx != null
        ? `${xLabels[activeIdx]} · ${series
            .map((s) => {
              const pt = s.points[activeIdx];
              return pt ? `${s.name}: ${formatAxisNum(pt.y, block.unit)}` : '';
            })
            .filter(Boolean)
            .join(' · ')}`
        : null;

    return (
      <figure className="space-y-2">
        <ChartHeader title={block.title} subtitle={block.subtitle} readout={readout} />
        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-text-2">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-[2px]"
                style={{
                  backgroundColor: s.color,
                  borderTop: s.dashed ? `1px dashed ${s.color}` : undefined,
                }}
              />
              {s.name}
            </span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={block.title}
          onMouseLeave={() => {
            setHoverIdx(null);
            hideTooltip();
          }}
        >
          {ticks.map((t, idx) => {
            const py = yToSvg(t);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="11"
                  fontFamily="var(--f-mono)"
                >
                  {formatAxisNum(t, block.unit)}
                </text>
              </g>
            );
          })}

          {(block.referenceLines ?? []).map((ref) => {
            const py = yToSvg(ref.y);
            return (
              <g key={ref.label}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline-strong)"
                  strokeDasharray="4 3"
                />
                <text
                  x={SVG_W - PAD.right - 2}
                  y={py - 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="10.5"
                  fontFamily="var(--f-mono)"
                >
                  {ref.label}
                </text>
              </g>
            );
          })}

          {series.map((s) => {
            const d = s.points
              .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xToSvg(i).toFixed(1)},${yToSvg(pt.y).toFixed(1)}`)
              .join(' ');
            return (
              <path
                key={s.name}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dashed ? 1.4 : 1.65}
                strokeDasharray={s.dashed ? '4 3' : undefined}
              />
            );
          })}

          {activeIdx != null && (
            <g>
              <line
                x1={xToSvg(activeIdx)}
                x2={xToSvg(activeIdx)}
                y1={PAD.top}
                y2={PAD.top + PLOT_H}
                stroke="var(--hairline-strong)"
                strokeDasharray="2 2"
              />
              {series.map((s) => {
                const pt = s.points[activeIdx];
                if (!pt) return null;
                return (
                  <circle
                    key={s.name}
                    cx={xToSvg(activeIdx)}
                    cy={yToSvg(pt.y)}
                    r={3.5}
                    fill={s.color}
                    stroke="var(--bg)"
                    strokeWidth={1.2}
                  />
                );
              })}
            </g>
          )}

          {/* X-axis ticks */}
          <line
            x1={PAD.left}
            x2={SVG_W - PAD.right}
            y1={PAD.top + PLOT_H}
            y2={PAD.top + PLOT_H}
            stroke="var(--hairline-strong)"
          />
          {xTickIndices.map((idx) => (
            <text
              key={idx}
              x={xToSvg(idx)}
              y={PAD.top + PLOT_H + 17}
              textAnchor={idx === 0 ? 'start' : idx === nPts - 1 ? 'end' : 'middle'}
              fill="var(--text-3)"
              fontSize="11"
              fontFamily="var(--f-mono)"
            >
              {xLabels[idx]}
            </text>
          ))}

          <AxisTitles xLabel={block.xLabel} yLabel={block.yLabel} />

          {/* Transparent hover hit strips */}
          {xLabels.map((xl, idx) => {
            const cx = xToSvg(idx);
            const stripW = nPts > 1 ? PLOT_W / (nPts - 1) : PLOT_W;
            const buildContent = () => ({
              title: xl,
              subtitle: block.title,
              rows: series
                .map((s) => {
                  const pt = s.points[idx];
                  if (!pt) return null;
                  return {
                    label: s.name,
                    value: formatAxisNum(pt.y, block.unit),
                  };
                })
                .filter((r): r is { label: string; value: string } => r !== null),
              context: block.subtitle ?? `${block.yLabel} plotted across ${block.xLabel}.`,
            });
            return (
              <rect
                key={idx}
                x={Math.max(PAD.left, cx - stripW / 2)}
                y={PAD.top}
                width={stripW}
                height={PLOT_H}
                fill="transparent"
                onMouseEnter={(e) => {
                  setHoverIdx(idx);
                  showTooltip(e, buildContent());
                }}
                onMouseMove={(e) => moveTooltip(e, buildContent())}
              />
            );
          })}
        </svg>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  // ---- Bar Chart ----
  if (block.kind === 'bar') {
    const bars = block.bars ?? [];
    if (bars.length === 0) return <EmptyChartNotice title={block.title} />;

    const vals = bars.map((b) => b.value);
    const [yMin, yMax] = niceDomain(Math.min(...vals), Math.max(...vals), true);
    const ticks = yTicks(yMin, yMax, 4);
    const yToSvg = (y: number) => PAD.top + ((yMax - y) / (yMax - yMin)) * PLOT_H;
    const zeroY = yToSvg(0);
    const slotW = PLOT_W / bars.length;
    const barW = Math.max(10, Math.min(48, slotW * 0.62));

    const active = hoverIdx != null ? bars[hoverIdx] : null;
    const readout = active
      ? `${active.label}: ${formatAxisNum(active.value, block.unit)}${active.detail ? ` — ${active.detail}` : ''}`
      : null;

    return (
      <figure className="space-y-2">
        <ChartHeader title={block.title} subtitle={block.subtitle} readout={readout} />
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={block.title}
          onMouseLeave={() => {
            setHoverIdx(null);
            hideTooltip();
          }}
        >
          {ticks.map((t, idx) => {
            const py = yToSvg(t);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="11"
                  fontFamily="var(--f-mono)"
                >
                  {formatAxisNum(t, block.unit)}
                </text>
              </g>
            );
          })}

          <line
            x1={PAD.left}
            x2={SVG_W - PAD.right}
            y1={zeroY}
            y2={zeroY}
            stroke="var(--hairline-strong)"
          />

          {bars.map((b, idx) => {
            const cx = PAD.left + (idx + 0.5) * slotW;
            const yVal = yToSvg(b.value);
            const yTop = Math.min(zeroY, yVal);
            const h = Math.max(1.5, Math.abs(yVal - zeroY));
            const hovered = hoverIdx === idx;
            const tip = {
              title: b.label,
              subtitle: block.title,
              rows: [
                {
                  label: block.yLabel,
                  value: formatAxisNum(b.value, block.unit),
                  tone: b.tone,
                },
              ],
              context: b.detail ?? `Deterministic slice value for ${b.label}.`,
            };
            return (
              <g
                key={`${b.label}-${idx}`}
                onMouseEnter={(e) => {
                  setHoverIdx(idx);
                  showTooltip(e, tip);
                }}
                onMouseMove={(e) => moveTooltip(e, tip)}
                className="cursor-default"
              >
                <rect
                  x={cx - barW / 2}
                  y={yTop}
                  width={barW}
                  height={h}
                  fill={toneFillColor(b.tone)}
                  fillOpacity={hovered ? 1 : 0.82}
                />
                <text
                  x={cx}
                  y={PAD.top + PLOT_H + 17}
                  textAnchor="middle"
                  fill={hovered ? 'var(--text)' : 'var(--text-3)'}
                  fontSize="10.5"
                  fontFamily="var(--f-mono)"
                >
                  {b.label.length > 14 ? `${b.label.slice(0, 13)}…` : b.label}
                </text>
              </g>
            );
          })}

          <AxisTitles xLabel={block.xLabel} yLabel={block.yLabel} />
        </svg>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  // ---- Histogram ----
  if (block.kind === 'histogram') {
    const bins = block.histogramBins ?? [];
    if (bins.length === 0) return <EmptyChartNotice title={block.title} />;

    const xMin = Math.min(...bins.map((b) => b.x0));
    const xMax = Math.max(...bins.map((b) => b.x1));
    const xSpan = xMax - xMin > 1e-12 ? xMax - xMin : 1;
    const maxCount = Math.max(1, ...bins.map((b) => b.count));
    const ticks = yTicks(0, maxCount, 4);

    const xToSvg = (x: number) => PAD.left + ((x - xMin) / xSpan) * PLOT_W;
    const yToSvg = (c: number) => PAD.top + ((maxCount - c) / maxCount) * PLOT_H;

    const active = hoverIdx != null ? bins[hoverIdx] : null;
    const readout = active
      ? `[${formatAxisNum(active.x0, block.unit)}, ${formatAxisNum(active.x1, block.unit)}]: ${active.count} obs`
      : null;

    return (
      <figure className="space-y-2">
        <ChartHeader title={block.title} subtitle={block.subtitle} readout={readout} />
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={block.title}
          onMouseLeave={() => {
            setHoverIdx(null);
            hideTooltip();
          }}
        >
          {ticks.map((t, idx) => {
            const py = yToSvg(t);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="11"
                  fontFamily="var(--f-mono)"
                >
                  {Math.round(t)}
                </text>
              </g>
            );
          })}

          {bins.map((b, idx) => {
            const rx0 = xToSvg(b.x0);
            const rx1 = xToSvg(b.x1);
            const w = Math.max(2, rx1 - rx0 - 1);
            const yTop = yToSvg(b.count);
            const h = PAD.top + PLOT_H - yTop;
            const positiveBin = (b.x0 + b.x1) / 2 >= 0;
            const hovered = hoverIdx === idx;
            const tip = {
              title: `[${formatAxisNum(b.x0, block.unit)}, ${formatAxisNum(b.x1, block.unit)}]`,
              subtitle: block.title,
              rows: [{ label: 'Observations', value: String(b.count) }],
              context: positiveBin
                ? 'Observations falling at or above zero on the distribution.'
                : 'Negative-side bin contributing to left-tail dispersion.',
            };
            return (
              <rect
                key={idx}
                x={rx0}
                y={yTop}
                width={w}
                height={Math.max(0, h)}
                fill={positiveBin ? 'var(--mint-3)' : 'var(--alert)'}
                fillOpacity={hovered ? 1 : 0.72}
                onMouseEnter={(e) => {
                  setHoverIdx(idx);
                  showTooltip(e, tip);
                }}
                onMouseMove={(e) => moveTooltip(e, tip)}
              />
            );
          })}

          {(block.histogramMarkers ?? []).map((m) => {
            if (m.x < xMin || m.x > xMax) return null;
            const px = xToSvg(m.x);
            return (
              <g key={m.label}>
                <line
                  x1={px}
                  x2={px}
                  y1={PAD.top}
                  y2={PAD.top + PLOT_H}
                  stroke="var(--text)"
                  strokeDasharray="3 3"
                  strokeWidth={1.2}
                />
                <text
                  x={px + 4}
                  y={PAD.top + 12}
                  fill="var(--text)"
                  fontSize="10.5"
                  fontFamily="var(--f-mono)"
                >
                  {m.label}
                </text>
              </g>
            );
          })}

          <line
            x1={PAD.left}
            x2={SVG_W - PAD.right}
            y1={PAD.top + PLOT_H}
            y2={PAD.top + PLOT_H}
            stroke="var(--hairline-strong)"
          />
          {[xMin, (xMin + xMax) / 2, xMax].map((xv, i) => (
            <text
              key={i}
              x={xToSvg(xv)}
              y={PAD.top + PLOT_H + 17}
              textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
              fill="var(--text-3)"
              fontSize="11"
              fontFamily="var(--f-mono)"
            >
              {formatAxisNum(xv, block.unit)}
            </text>
          ))}

          <AxisTitles xLabel={block.xLabel} yLabel={block.yLabel} />
        </svg>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  // ---- Scatter Plot ----
  if (block.kind === 'scatter') {
    const pts = block.scatterPoints ?? [];
    if (pts.length === 0) return <EmptyChartNotice title={block.title} />;

    const [xMin, xMax] = niceDomain(
      Math.min(...pts.map((p) => p.x)),
      Math.max(...pts.map((p) => p.x)),
      false,
    );
    const [yMin, yMax] = niceDomain(
      Math.min(...pts.map((p) => p.y)),
      Math.max(...pts.map((p) => p.y)),
      true,
    );
    const xTicks = yTicks(xMin, xMax, 4);
    const yTickVals = yTicks(yMin, yMax, 4);
    const xToSvg = (x: number) => PAD.left + ((x - xMin) / (xMax - xMin)) * PLOT_W;
    const yToSvg = (y: number) => PAD.top + ((yMax - y) / (yMax - yMin)) * PLOT_H;
    const showPointLabels = pts.length <= 8;

    const active = hoverIdx != null ? pts[hoverIdx] : null;
    const readout = active
      ? `${active.label}${active.detail ? ` · ${active.detail}` : ` (${active.x}, ${formatAxisNum(active.y, block.unit)})`}`
      : null;

    return (
      <figure className="space-y-2">
        <ChartHeader title={block.title} subtitle={block.subtitle} readout={readout} />
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={block.title}
          onMouseLeave={() => {
            setHoverIdx(null);
            hideTooltip();
          }}
        >
          {yTickVals.map((t, idx) => {
            const py = yToSvg(t);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="11"
                  fontFamily="var(--f-mono)"
                >
                  {formatAxisNum(t, block.unit)}
                </text>
              </g>
            );
          })}

          {yMin <= 0 && yMax >= 0 && (
            <line
              x1={PAD.left}
              x2={SVG_W - PAD.right}
              y1={yToSvg(0)}
              y2={yToSvg(0)}
              stroke="var(--hairline-strong)"
            />
          )}

          {block.scatterDiagonalRef && (
            <line
              x1={PAD.left}
              y1={PAD.top + PLOT_H}
              x2={SVG_W - PAD.right}
              y2={PAD.top}
              stroke="var(--hairline-strong)"
              strokeDasharray="4 3"
            />
          )}

          {pts.map((p, idx) => {
            const cx = xToSvg(p.x);
            const cy = yToSvg(p.y);
            const hovered = hoverIdx === idx;
            const tip = {
              title: p.label,
              subtitle: block.title,
              rows: [
                { label: block.xLabel, value: formatAxisNum(p.x) },
                { label: block.yLabel, value: formatAxisNum(p.y, block.unit), tone: p.tone },
              ],
              context: p.detail ?? 'Individual observation coordinate plotted against axes.',
            };
            return (
              <g
                key={`${p.label}-${idx}`}
                onMouseEnter={(e) => {
                  setHoverIdx(idx);
                  showTooltip(e, tip);
                }}
                onMouseMove={(e) => moveTooltip(e, tip)}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={showPointLabels ? (hovered ? 6 : 4.5) : hovered ? 5 : 3.2}
                  fill={toneFillColor(p.tone)}
                  fillOpacity={hovered ? 1 : 0.78}
                  stroke="var(--bg)"
                  strokeWidth={1}
                />
                {showPointLabels && (
                  <text
                    x={cx + 8}
                    y={cy + 4}
                    fill="var(--text)"
                    fontSize="11"
                    fontFamily="var(--f-mono)"
                  >
                    {p.label.length > 24 ? `${p.label.slice(0, 23)}…` : p.label}
                  </text>
                )}
              </g>
            );
          })}

          <line
            x1={PAD.left}
            x2={SVG_W - PAD.right}
            y1={PAD.top + PLOT_H}
            y2={PAD.top + PLOT_H}
            stroke="var(--hairline-strong)"
          />
          {xTicks.map((t, idx) => (
            <text
              key={idx}
              x={xToSvg(t)}
              y={PAD.top + PLOT_H + 17}
              textAnchor={idx === 0 ? 'start' : idx === xTicks.length - 1 ? 'end' : 'middle'}
              fill="var(--text-3)"
              fontSize="11"
              fontFamily="var(--f-mono)"
            >
              {formatAxisNum(t)}
            </text>
          ))}

          <AxisTitles xLabel={block.xLabel} yLabel={block.yLabel} />
        </svg>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  // ---- Fan Chart (P5/P25/P50/P75/P95) ----
  if (block.kind === 'fan') {
    const pts = block.fanPoints ?? [];
    if (pts.length === 0) return <EmptyChartNotice title={block.title} />;

    const allY = pts.flatMap((p) =>
      p.observed != null ? [p.p5, p.p95, p.observed] : [p.p5, p.p95],
    );
    for (const ref of block.referenceLines ?? []) allY.push(ref.y);
    const [yMin, yMax] = niceDomain(Math.min(...allY), Math.max(...allY), false);
    const ticks = yTicks(yMin, yMax, 4);

    const n = pts.length;
    const xToSvg = (i: number) =>
      n <= 1 ? PAD.left + PLOT_W / 2 : PAD.left + (i / (n - 1)) * PLOT_W;
    const yToSvg = (y: number) => PAD.top + ((yMax - y) / (yMax - yMin)) * PLOT_H;

    const bandPath = (hiKey: 'p95' | 'p75', loKey: 'p5' | 'p25') => {
      const top = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xToSvg(i).toFixed(1)},${yToSvg(p[hiKey]).toFixed(1)}`);
      const bot = [...pts]
        .reverse()
        .map((p, revIdx) => {
          const i = n - 1 - revIdx;
          return `L${xToSvg(i).toFixed(1)},${yToSvg(p[loKey]).toFixed(1)}`;
        });
      return `${top.join(' ')} ${bot.join(' ')} Z`;
    };

    const medianPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xToSvg(i).toFixed(1)},${yToSvg(p.p50).toFixed(1)}`)
      .join(' ');

    const xTickIndices = Array.from(
      new Set([0, Math.floor((n - 1) * 0.33), Math.floor((n - 1) * 0.67), n - 1]),
    ).filter((i) => i >= 0 && i < n);

    const active = hoverIdx != null ? pts[hoverIdx] : null;
    const readout = active
      ? `${active.x} · P5 ${active.p5.toFixed(2)}× · P25 ${active.p25.toFixed(2)}× · P50 ${active.p50.toFixed(2)}× · P75 ${active.p75.toFixed(2)}× · P95 ${active.p95.toFixed(2)}×`
      : null;

    return (
      <figure className="space-y-2">
        <ChartHeader title={block.title} subtitle={block.subtitle} readout={readout} />
        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-text-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-[2px] bg-mint-3" />
            Median (P50)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-2 bg-mint-3 opacity-35" />
            IQR (P25–P75)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-2 bg-mint-3 opacity-15" />
            Outer (P5–P95)
          </span>
        </div>
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={block.title}
          onMouseLeave={() => {
            setHoverIdx(null);
            hideTooltip();
          }}
        >
          {ticks.map((t, idx) => {
            const py = yToSvg(t);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  x2={SVG_W - PAD.right}
                  y1={py}
                  y2={py}
                  stroke="var(--hairline)"
                  strokeDasharray="2 3"
                />
                <text
                  x={PAD.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="var(--text-3)"
                  fontSize="11"
                  fontFamily="var(--f-mono)"
                >
                  {t.toFixed(2)}×
                </text>
              </g>
            );
          })}

          <path d={bandPath('p95', 'p5')} fill="var(--mint-3)" fillOpacity={0.14} />
          <path d={bandPath('p75', 'p25')} fill="var(--mint-3)" fillOpacity={0.28} />
          <path d={medianPath} fill="none" stroke="var(--mint-3)" strokeWidth={1.7} />

          {(block.referenceLines ?? []).map((ref) => {
            const py = yToSvg(ref.y);
            return (
              <line
                key={ref.label}
                x1={PAD.left}
                x2={SVG_W - PAD.right}
                y1={py}
                y2={py}
                stroke="var(--hairline-strong)"
                strokeDasharray="4 3"
              />
            );
          })}

          {hoverIdx != null && pts[hoverIdx] && (
            <g>
              <line
                x1={xToSvg(hoverIdx)}
                x2={xToSvg(hoverIdx)}
                y1={PAD.top}
                y2={PAD.top + PLOT_H}
                stroke="var(--hairline-strong)"
                strokeDasharray="2 2"
              />
              <circle
                cx={xToSvg(hoverIdx)}
                cy={yToSvg(pts[hoverIdx].p50)}
                r={3.5}
                fill="var(--mint-3)"
                stroke="var(--bg)"
                strokeWidth={1.2}
              />
            </g>
          )}

          <line
            x1={PAD.left}
            x2={SVG_W - PAD.right}
            y1={PAD.top + PLOT_H}
            y2={PAD.top + PLOT_H}
            stroke="var(--hairline-strong)"
          />
          {xTickIndices.map((idx) => (
            <text
              key={idx}
              x={xToSvg(idx)}
              y={PAD.top + PLOT_H + 17}
              textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'}
              fill="var(--text-3)"
              fontSize="11"
              fontFamily="var(--f-mono)"
            >
              {pts[idx].x}
            </text>
          ))}

          <AxisTitles xLabel={block.xLabel} yLabel={block.yLabel} />

          {pts.map((pt, idx) => {
            const cx = xToSvg(idx);
            const stripW = n > 1 ? PLOT_W / (n - 1) : PLOT_W;
            const tip = {
              title: pt.x,
              subtitle: block.title,
              rows: [
                { label: 'P95 Upside', value: `${pt.p95.toFixed(2)}×`, tone: 'good' as const },
                { label: 'P50 Median', value: `${pt.p50.toFixed(2)}×` },
                { label: 'P5 Downside', value: `${pt.p5.toFixed(2)}×`, tone: pt.p5 < 1 ? ('warn' as const) : ('neutral' as const) },
              ],
              context: `IQR spans ${pt.p25.toFixed(2)}× to ${pt.p75.toFixed(2)}× across simulated paths.`,
            };
            return (
              <rect
                key={idx}
                x={Math.max(PAD.left, cx - stripW / 2)}
                y={PAD.top}
                width={stripW}
                height={PLOT_H}
                fill="transparent"
                onMouseEnter={(e) => {
                  setHoverIdx(idx);
                  showTooltip(e, tip);
                }}
                onMouseMove={(e) => moveTooltip(e, tip)}
              />
            );
          })}
        </svg>
        <EditorialHoverTooltip tooltip={tooltip} />
      </figure>
    );
  }

  return <EmptyChartNotice title={block.title} />;
}

function ChartHeader({
  title,
  subtitle,
  readout,
}: {
  title: string;
  subtitle?: string;
  readout: string | null;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div>
        <figcaption className="font-display text-lg font-normal text-text">{title}</figcaption>
        {subtitle && <p className="text-xs text-text-2">{subtitle}</p>}
      </div>
      {readout && (
        <span className="font-mono text-[11px] tabular-nums text-text">{readout}</span>
      )}
    </div>
  );
}

function AxisTitles({ xLabel, yLabel }: { xLabel: string; yLabel: string }) {
  return (
    <>
      <text
        x={PAD.left + PLOT_W / 2}
        y={SVG_H - 9}
        textAnchor="middle"
        fill="var(--text-2)"
        fontSize="11"
        fontFamily="var(--f-mono)"
      >
        {xLabel}
      </text>
      <text
        x={15}
        y={PAD.top + PLOT_H / 2}
        textAnchor="middle"
        fill="var(--text-2)"
        fontSize="11"
        fontFamily="var(--f-mono)"
        transform={`rotate(-90 15 ${PAD.top + PLOT_H / 2})`}
      >
        {yLabel}
      </text>
    </>
  );
}

function EmptyChartNotice({ title }: { title: string }) {
  return (
    <div className="border-t border-hairline py-4 text-xs font-mono text-text-3">
      {title} — insufficient observations to render chart.
    </div>
  );
}

// ---------------------------------------------------------------------------
// Individual Block Renderers
// ---------------------------------------------------------------------------

function NarrativeBlockView({ block }: { block: JitNarrativeBlock }) {
  return (
    <div className="space-y-2">
      {block.heading && (
        <h4 className="font-display text-xl font-normal tracking-[-0.01em] text-text">
          {block.heading}
        </h4>
      )}
      <div className="er-prose-cols er-prose-cols--2 text-sm leading-[1.68] text-text-2">
        <p>{block.body}</p>
      </div>
      {block.highlights && block.highlights.length > 0 && (
        <ul className="space-y-1 pt-1 text-xs leading-relaxed text-text-2 list-disc pl-5">
          {block.highlights.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MetricStripBlockView({ block }: { block: JitMetricStripBlock }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-4 border-y border-hairline py-4">
      {block.items.map((item, idx) => (
        <div key={`${item.label}-${idx}`} className="min-w-0 space-y-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            {item.label}
          </div>
          <div
            className={`font-display text-[26px] leading-[1.1] font-normal tabular-nums ${toneTextClass(
              item.tone,
            )}`}
          >
            {item.value}
          </div>
          {item.sub && (
            <div className="font-mono text-[11px] text-text-2 truncate" title={item.sub}>
              {item.sub}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function TableBlockView({ block }: { block: JitTableBlock }) {
  return (
    <div className="space-y-2">
      {block.title && (
        <h4 className="font-mono text-[11px] uppercase tracking-[0.06em] text-text-2">
          {block.title}
        </h4>
      )}
      <div className="er-table-scroll border-t border-hairline">
        <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
          <thead>
            <tr className="border-b border-hairline-strong">
              {block.columns.map((col) => (
                <th
                  key={col.key}
                  className={`py-2 px-2.5 font-normal uppercase tracking-[0.05em] text-[10px] text-text-3 whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  }`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {block.rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-surface-2/60 transition-colors">
                {block.columns.map((col) => (
                  <td
                    key={col.key}
                    className={`py-2 px-2.5 text-text whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {row[col.key] == null ? '—' : String(row[col.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AppendixBlockView({ block }: { block: JitAppendixBlock }) {
  return (
    <details className="border-t border-hairline pt-3 group">
      <summary className="cursor-pointer font-mono text-[11px] uppercase tracking-[0.06em] text-text-2 hover:text-text select-none list-none flex items-center justify-between">
        <span>{block.title}</span>
        <span className="text-text-3 group-open:hidden">Show provenance</span>
        <span className="text-text-3 hidden group-open:inline">Hide provenance</span>
      </summary>
      <dl className="mt-3 space-y-2 text-xs text-text-2">
        {block.items.map((item, idx) => (
          <div key={`${item.label}-${idx}`} className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-1">
            <dt className="font-mono text-[11px] text-text">{item.label}</dt>
            <dd className="leading-relaxed">{item.detail}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function TierBHandoffBlockView({
  block,
  section,
  onRequestTierB,
}: {
  block: JitTierBHandoffBlock;
  section: JitReportSectionSpec;
  onRequestTierB?: (block: JitTierBHandoffBlock, section: JitReportSectionSpec) => void;
}) {
  return (
    <div className="border-y border-hairline-strong py-4 space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-display text-lg font-normal text-text">{block.title}</h4>
        <span className="font-mono text-[11px] text-warn">
          Stage 2 required · +{block.trialCostDelta} DSR trial
        </span>
      </div>
      <p className="text-xs leading-relaxed text-text-2">{block.reason}</p>
      <p className="font-mono text-[11px] text-text">{block.proposedChangeSummary}</p>
      {block.previewCaveat && (
        <p className="text-[11px] text-text-3">{block.previewCaveat}</p>
      )}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => onRequestTierB?.(block, section)}
          className="px-3.5 py-1.5 border border-hairline-strong bg-text text-bg font-mono text-[11px] tracking-[0.02em] hover:opacity-90 transition-opacity cursor-pointer"
        >
          Run full backtest (+{block.trialCostDelta} trial)
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main JIT Section Renderer
// ---------------------------------------------------------------------------

export interface JitLayoutEngineProps {
  section: JitReportSectionSpec;
  onTogglePin?: (sectionId: string) => void;
  onTogglePopOut?: (sectionId: string) => void;
  onExportMarkdown?: (section: JitReportSectionSpec, markdown: string) => void;
  onRemove?: (sectionId: string) => void;
  onRequestTierB?: (block: JitTierBHandoffBlock, section: JitReportSectionSpec) => void;
  className?: string;
}

function triggerMarkdownDownload(section: JitReportSectionSpec, markdown: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${section.id}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function JitLayoutEngine({
  section,
  onTogglePin,
  onTogglePopOut,
  onExportMarkdown,
  onRemove,
  onRequestTierB,
  className = '',
}: JitLayoutEngineProps) {
  const handleExport = () => {
    const md = serializeJitSectionMarkdown(section);
    if (onExportMarkdown) {
      onExportMarkdown(section, md);
    } else {
      triggerMarkdownDownload(section, md);
    }
  };

  return (
    <article
      aria-label={`JIT analysis: ${section.title}`}
      data-jit-section-id={section.id}
      tabIndex={-1}
      className={`border-t border-hairline-strong pt-5 pb-6 space-y-5 min-w-0 scroll-mt-20 focus:outline-none focus-visible:ring-1 focus-visible:ring-hairline-strong ${className}`}
    >
      {/* Editorial Header + Action Bar */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
          <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-3">
            Chapter {section.chapterScope} ·{' '}
            <span className={section.tier === 'B_preview' ? 'text-warn' : 'text-text-2'}>
              {section.tier === 'A'
                ? 'Tier A · 0 trials'
                : 'Tier B preview · +1 trial if run'}
            </span>
            {section.pinned && <span className="text-mint"> · Pinned</span>}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px]">
            {onTogglePopOut && (
              <button
                type="button"
                onClick={() => onTogglePopOut(section.id)}
                className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
              >
                {section.poppedOut ? 'Return inline' : 'Pop out to tab'}
              </button>
            )}
            {onTogglePin && (
              <button
                type="button"
                onClick={() => onTogglePin(section.id)}
                className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
              >
                {section.pinned ? 'Unpin' : 'Pin to report'}
              </button>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="text-text-2 hover:text-text underline-offset-4 hover:underline cursor-pointer"
            >
              Export Markdown
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(section.id)}
                className="text-text-3 hover:text-alert underline-offset-4 hover:underline cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <h3 className="font-display text-[26px] leading-[1.2] font-normal tracking-[-0.015em] text-text">
          {section.title}
        </h3>
        <p className="font-mono text-xs text-text-2">“{section.question}”</p>
      </header>

      {/* Closed Grammar Blocks */}
      <div className="space-y-5">
        {section.blocks.map((block: JitBlock) => {
          switch (block.type) {
            case 'narrative':
              return <NarrativeBlockView key={block.id} block={block} />;
            case 'metric_strip':
              return <MetricStripBlockView key={block.id} block={block} />;
            case 'chart':
              return <JitSvgChart key={block.id} block={block} />;
            case 'table':
              return <TableBlockView key={block.id} block={block} />;
            case 'appendix':
              return <AppendixBlockView key={block.id} block={block} />;
            case 'tier_b_handoff':
              return (
                <TierBHandoffBlockView
                  key={block.id}
                  block={block}
                  section={section}
                  onRequestTierB={onRequestTierB}
                />
              );
          }
        })}
      </div>

      {/* Honest Footnote Caveats */}
      {section.caveats.length > 0 && (
        <footer className="pt-2 border-t border-hairline space-y-1">
          {section.caveats.map((caveat, idx) => (
            <p key={idx} className="text-[11px] leading-relaxed text-text-3">
              Note: {caveat}
            </p>
          ))}
        </footer>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Calm "Ask This Chapter" Composer (Rail · Mobile Sheet · Standalone Inline)
// ---------------------------------------------------------------------------

export type ChapterJitComposerVariant = 'inline' | 'rail' | 'sheet';

export interface ChapterJitComposerProps {
  chapterId: ReportChapterId;
  chapterTitle?: string;
  starterQuestions?: readonly string[];
  onSubmitQuestion: (question: string) => void | Promise<void>;
  loading?: boolean;
  disabled?: boolean;
  /** Layout variant: 'inline' (default), 'rail' (pinned left rail), or 'sheet' (mobile bottom sheet). */
  variant?: ChapterJitComposerVariant;
  /** Optional cap on visible quick prompt suggestions (defaults to 3 in 'rail', all otherwise). */
  maxStarters?: number;
  /** Optional input ID prefix to keep DOM IDs unique across rail and mobile sheet instances. */
  idPrefix?: string;
  /** Optional callback triggered immediately after a question is submitted (e.g., to close a sheet). */
  onSubmitted?: () => void;
  /** Focus the prompt input on mount (useful inside the mobile bottom Ask sheet). */
  autoFocus?: boolean;
  className?: string;
}

export function ChapterJitComposer({
  chapterId,
  chapterTitle,
  starterQuestions,
  onSubmitQuestion,
  loading = false,
  disabled = false,
  variant = 'inline',
  maxStarters,
  idPrefix = 'jit-prompt',
  onSubmitted,
  autoFocus = false,
  className = '',
}: ChapterJitComposerProps) {
  const [draft, setDraft] = useState('');
  const starters = useMemo(() => {
    const base =
      starterQuestions && starterQuestions.length > 0
        ? starterQuestions
        : chapterStarterQuestions(chapterId);
    const cap = maxStarters ?? (variant === 'rail' ? 3 : base.length);
    return base.slice(0, Math.max(1, cap));
  }, [chapterId, starterQuestions, maxStarters, variant]);

  const inputId = `${idPrefix}-${chapterId}`;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || loading || disabled) return;
    setDraft('');
    void onSubmitQuestion(cleaned);
    onSubmitted?.();
  };

  const handleStarterClick = (q: string) => {
    if (loading || disabled) return;
    setDraft('');
    void onSubmitQuestion(q);
    onSubmitted?.();
  };

  if (variant === 'rail') {
    return (
      <section
        aria-label={`Ask ${chapterTitle ?? `Chapter ${chapterId}`}`}
        data-testid="rail-ask-chapter"
        className={`mt-4 pt-3.5 border-t border-hairline space-y-2.5 ${className}`.trim()}
      >
        <div className="flex items-baseline justify-between gap-2 px-1">
          <h3 className="font-display text-[17px] leading-tight font-normal text-text">
            Ask this chapter
          </h3>
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3 shrink-0">
            Ch. {chapterId}
          </span>
        </div>

        <form onSubmit={handleSubmit} className="flex items-stretch gap-1">
          <label htmlFor={inputId} className="sr-only">
            Ask an analytical question about this chapter
          </label>
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={loading || disabled}
            autoFocus={autoFocus}
            placeholder={
              chapterTitle
                ? `Ask about ${chapterTitle.toLowerCase()}…`
                : `Ask about Chapter ${chapterId}…`
            }
            className="flex-1 min-w-0 bg-surface border border-hairline-strong px-2.5 py-1.5 text-[11.5px] text-text placeholder:text-text-3 focus:outline-none focus:border-text transition-colors"
          />
          <button
            type="submit"
            disabled={loading || disabled || draft.trim().length === 0}
            className="px-2.5 py-1.5 bg-text text-bg font-mono text-[10.5px] tracking-[0.02em] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer shrink-0"
          >
            {loading ? '…' : 'Ask'}
          </button>
        </form>

        <div className="space-y-1 px-0.5">
          <div className="font-mono text-[9.5px] uppercase tracking-[0.06em] text-text-3">
            Quick prompts
          </div>
          <div className="flex flex-col items-start gap-1.5">
            {starters.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading || disabled}
                title={q}
                onClick={() => handleStarterClick(q)}
                className="text-left text-[11.5px] leading-[1.38] text-text-2 hover:text-text underline decoration-hairline-strong underline-offset-3 hover:decoration-text transition-colors cursor-pointer disabled:opacity-40 line-clamp-2"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <p className="px-0.5 font-mono text-[9.5px] leading-snug text-text-3">
          Tier A: 0 trials · Tier B asks before +1 trial
        </p>
      </section>
    );
  }

  if (variant === 'sheet') {
    return (
      <section
        aria-label={`Ask ${chapterTitle ?? `Chapter ${chapterId}`}`}
        data-testid="mobile-ask-sheet-composer"
        className={`space-y-4 ${className}`.trim()}
      >
        <form onSubmit={handleSubmit} className="flex items-stretch gap-2">
          <label htmlFor={inputId} className="sr-only">
            Ask an analytical question about this chapter
          </label>
          <input
            id={inputId}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={loading || disabled}
            autoFocus={autoFocus}
            placeholder="Ask about drawdowns, regimes, crashes, or rules…"
            className="flex-1 min-w-0 min-h-[44px] bg-bg border border-hairline-strong px-3 py-2 text-xs text-text placeholder:text-text-3 focus:outline-none focus:border-text transition-colors"
          />
          <button
            type="submit"
            disabled={loading || disabled || draft.trim().length === 0}
            className="min-h-[44px] px-4 py-2 bg-text text-bg font-mono text-xs tracking-[0.03em] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer shrink-0"
          >
            {loading ? 'Analyzing…' : 'Ask'}
          </button>
        </form>

        <div className="space-y-1.5">
          <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-text-3">
            Quick prompts · {chapterTitle ? `Ch. ${chapterId} ${chapterTitle}` : `Chapter ${chapterId}`}
          </div>
          <div className="divide-y divide-hairline border-y border-hairline">
            {starters.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading || disabled}
                onClick={() => handleStarterClick(q)}
                className="w-full min-h-[44px] py-2.5 text-left text-xs leading-snug text-text-2 hover:text-text transition-colors cursor-pointer disabled:opacity-40 flex items-center justify-between gap-3"
              >
                <span>{q}</span>
                <span className="font-mono text-[11px] text-text-3 shrink-0" aria-hidden="true">
                  →
                </span>
              </button>
            ))}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-text-3">
          Tier A questions compute deterministically over this report’s verified artifacts with zero search-trial cost. Rule edits preview first and confirm before a Stage 2 backtest (+1 Deflated Sharpe Ratio trial).
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label={`Ask ${chapterTitle ?? `Chapter ${chapterId}`}`}
      className={`border-t border-hairline pt-5 space-y-3.5 ${className}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-xl font-normal text-text">
          Ask this chapter
        </h3>
        <span className="font-mono text-[10.5px] text-text-3">
          {chapterTitle ? `${chapterTitle} · ` : ''}Tier A instant (0 trials) · Tier B asks before +1 trial
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
        <label htmlFor={inputId} className="sr-only">
          Ask an analytical question about this chapter
        </label>
        <input
          id={inputId}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={loading || disabled}
          autoFocus={autoFocus}
          placeholder="Ask about drawdowns, regime filters, crash slices, edge decay, or parameter changes…"
          className="flex-1 min-w-0 bg-surface border border-hairline-strong px-3 py-2 text-xs text-text placeholder:text-text-3 focus:outline-none focus:border-text transition-colors"
        />
        <button
          type="submit"
          disabled={loading || disabled || draft.trim().length === 0}
          className="px-4 py-2 bg-text text-bg font-mono text-[11px] tracking-[0.03em] hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer shrink-0"
        >
          {loading ? 'Analyzing…' : 'Ask'}
        </button>
      </form>

      {/* Starter questions rendered as quiet hairline prompts (zero pill chips) */}
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-0.5">
        {starters.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading || disabled}
            onClick={() => handleStarterClick(q)}
            className="text-left text-xs text-text-2 hover:text-text underline decoration-hairline-strong underline-offset-4 hover:decoration-text transition-colors cursor-pointer disabled:opacity-40"
          >
            {q}
          </button>
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-text-3">
        Tier A questions compute deterministically over this report’s verified artifacts with zero search-trial cost. Rule or parameter edits produce a transparent preview and ask confirmation before launching a Stage 2 Rust backtest (+1 DSR trial).
      </p>
    </section>
  );
}
