'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  EditorialNote,
  StatusWord,
  ToggleTextButton,
} from '@/components/equity-report/EditorialPrimitives';
import {
  bilinearSample,
  SERIES_PALETTE,
  viridis,
  VIRIDIS_STOPS,
  type GridDiagnostics,
} from '@/lib/equityReportAnalytics';
import { fmtNum } from '@/lib/speed1Prose';
import type { SensitivityGridData } from '@/types/equityReport';

export interface Surface3DCanvasProps {
  grid: SensitivityGridData;
  diagnostics: GridDiagnostics;
  seBracket?: number | null;
  headlineSharpe?: number | null;
  force3D?: boolean;
  zAxisLabel?: string;
}

interface ProjectedDot {
  xIdx: number;
  yIdx: number;
  sx: number;
  sy: number;
  depth: number;
  xVal: number;
  yVal: number;
  sharpe: number | null;
  trades: number | null;
  isCenter: boolean;
  isPeak: boolean;
}

interface Quad3D {
  pts: readonly [number, number][];
  depth: number;
  fill: string;
  stroke: string;
  isCellEdge: boolean;
}

const DEFAULT_YAW = -38;
const DEFAULT_PITCH = 32;
const DEFAULT_ZOOM = 1.0;
const MIN_PITCH = 15;
const MAX_PITCH = 75;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 1.55;
const SUBDIV_PER_CELL = 8;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function formatAxisTick(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return Number(v.toFixed(2)).toString();
  return Number(v.toFixed(3)).toString();
}

export function Surface3DCanvas({
  grid,
  diagnostics,
  seBracket = null,
  headlineSharpe = null,
  force3D = false,
  zAxisLabel = 'CPCV Sharpe',
}: Surface3DCanvasProps) {
  const paramX = grid.param_names[0] ?? 'param_x';
  const paramY = grid.param_names[1] ?? 'param_y';
  const nx = grid.x_values.length;
  const ny = grid.y_values.length;
  const centerXIdx = Math.floor(nx / 2);
  const centerYIdx = Math.floor(ny / 2);

  const hasInertAxis = diagnostics.inertParams.length > 0;
  const gridKey = `${paramX}|${paramY}|${grid.x_values.join(',')}|${grid.y_values.join(',')}`;

  const [modeOverride, setModeOverride] = useState<{ key: string; mode: '2d' | '3d' } | null>(
    null,
  );
  const [showTable, setShowTable] = useState(false);
  const [erTheme, setErTheme] = useState<string | null>(null);

  const activeMode: '2d' | '3d' =
    modeOverride?.key === gridKey
      ? modeOverride.mode
      : force3D || !hasInertAxis
        ? '3d'
        : '2d';

  const [yaw, setYaw] = useState(DEFAULT_YAW);
  const [pitch, setPitch] = useState(DEFAULT_PITCH);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);

  const [hoveredCoord, setHoveredCoord] = useState<{ xIdx: number; yIdx: number } | null>(null);
  const [pinnedState, setPinnedState] = useState<{
    key: string;
    coord: { xIdx: number; yIdx: number };
  } | null>(null);
  const pinnedCoord = pinnedState?.key === gridKey ? pinnedState.coord : null;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const projectedDotsRef = useRef<ProjectedDot[]>([]);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startYaw: number;
    startPitch: number;
  } | null>(null);

  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 390,
  });

  // Observe `.er-paper[data-er-theme]` (Paper / Charcoal) so toggling theme redraws immediately.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof MutationObserver === 'undefined') return;
    const paperHost = root.closest('.er-paper');
    const target = paperHost ?? document.documentElement;
    const observer = new MutationObserver(() => {
      const next =
        paperHost?.getAttribute('data-er-theme') ??
        (document.documentElement.classList.contains('dark') ? 'charcoal' : 'paper');
      setErTheme(next);
    });
    observer.observe(target, {
      attributes: true,
      attributeFilter: ['data-er-theme', 'class'],
    });
    return () => observer.disconnect();
  }, []);

  // Identify peak coordinate (first max finite cell)
  const peakCoord = useMemo(() => {
    let bestVal = Number.NEGATIVE_INFINITY;
    let best: { xIdx: number; yIdx: number } | null = null;
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const v = grid.sharpe_matrix[y]?.[x];
        if (v != null && Number.isFinite(v) && v > bestVal) {
          bestVal = v;
          best = { xIdx: x, yIdx: y };
        }
      }
    }
    return best;
  }, [grid.sharpe_matrix, nx, ny]);

  // Determine active axis for 2D slice
  const sliceAxis: 'x' | 'y' = useMemo(() => {
    const xInert = diagnostics.inertParams.includes(paramX);
    const yInert = diagnostics.inertParams.includes(paramY);
    if (xInert && !yInert) return 'y';
    return 'x';
  }, [diagnostics.inertParams, paramX, paramY]);

  const activeAxisName = sliceAxis === 'x' ? paramX : paramY;
  const fixedAxisName = sliceAxis === 'x' ? paramY : paramX;
  const fixedAxisValue =
    sliceAxis === 'x' ? grid.y_values[centerYIdx] : grid.x_values[centerXIdx];

  const sliceData = useMemo(() => {
    if (sliceAxis === 'x') {
      return grid.x_values.map((val, xIdx) => ({
        paramVal: val,
        paramLabel: formatAxisTick(val),
        sharpe: grid.sharpe_matrix[centerYIdx]?.[xIdx] ?? null,
        trades: grid.trade_count_matrix[centerYIdx]?.[xIdx] ?? null,
        isCenter: xIdx === centerXIdx,
      }));
    }
    return grid.y_values.map((val, yIdx) => ({
      paramVal: val,
      paramLabel: formatAxisTick(val),
      sharpe: grid.sharpe_matrix[yIdx]?.[centerXIdx] ?? null,
      trades: grid.trade_count_matrix[yIdx]?.[centerXIdx] ?? null,
      isCenter: yIdx === centerYIdx,
    }));
  }, [centerXIdx, centerYIdx, grid, sliceAxis]);

  const surfaceSpan = Math.max(0, diagnostics.max - diagnostics.min);
  const noiseExceedsSpan =
    seBracket != null && Number.isFinite(seBracket) && surfaceSpan < 2 * seBracket;

  const inspectedDot = useMemo(() => {
    const coord = hoveredCoord ?? pinnedCoord ?? { xIdx: centerXIdx, yIdx: centerYIdx };
    const clampedX = clamp(coord.xIdx, 0, Math.max(0, nx - 1));
    const clampedY = clamp(coord.yIdx, 0, Math.max(0, ny - 1));
    return {
      xIdx: clampedX,
      yIdx: clampedY,
      xVal: grid.x_values[clampedX],
      yVal: grid.y_values[clampedY],
      sharpe: grid.sharpe_matrix[clampedY]?.[clampedX] ?? null,
      trades: grid.trade_count_matrix[clampedY]?.[clampedX] ?? null,
      isCenter: clampedX === centerXIdx && clampedY === centerYIdx,
      isPeak: peakCoord != null && clampedX === peakCoord.xIdx && clampedY === peakCoord.yIdx,
    };
  }, [centerXIdx, centerYIdx, grid, hoveredCoord, nx, ny, peakCoord, pinnedCoord]);

  // Responsive canvas sizing via ResizeObserver
  useEffect(() => {
    if (activeMode !== '3d' || showTable) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120) {
        setCanvasSize({
          width: Math.round(rect.width),
          height: clamp(Math.round(rect.width * 0.6), 340, 440),
        });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeMode, showTable]);

  // 3D canvas renderer adapted to Warm Paper (#FAF9F6) & Warm Charcoal (#100F0D)
  useEffect(() => {
    if (activeMode !== '3d' || showTable) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (nx < 2 || ny < 2) return;

    const { width: W, height: H } = canvasSize;
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Resolve live CSS custom properties from `.er-paper` scope
    const styles = typeof window !== 'undefined' ? window.getComputedStyle(canvas) : null;
    const paperThemeAttr =
      erTheme ?? canvas.closest('.er-paper')?.getAttribute('data-er-theme') ?? null;
    const isCharcoal =
      paperThemeAttr === 'charcoal' ||
      (paperThemeAttr == null &&
        typeof document !== 'undefined' &&
        document.documentElement.classList.contains('dark'));

    const surfaceBg =
      styles?.getPropertyValue('--surface').trim() ||
      (isCharcoal ? '#181613' : '#ffffff');
    const bg2Color =
      styles?.getPropertyValue('--bg-2').trim() ||
      (isCharcoal ? '#171512' : '#f3f0e8');
    const textColor =
      styles?.getPropertyValue('--text').trim() ||
      (isCharcoal ? '#f2efe9' : '#1a1917');
    const text2Color =
      styles?.getPropertyValue('--text-2').trim() ||
      (isCharcoal ? '#c6bfb3' : '#4c4842');
    const gridStroke =
      styles?.getPropertyValue('--hairline-strong').trim() ||
      (isCharcoal ? 'rgba(242, 239, 233, 0.22)' : '#cbc3b4');

    ctx.fillStyle = surfaceBg;
    ctx.fillRect(0, 0, W, H);

    const yawRad = (yaw * Math.PI) / 180;
    const pitchRad = (pitch * Math.PI) / 180;
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);

    const camDist = 4.6;
    const scale = Math.min(W, H) * 0.34 * zoom * camDist;
    const cx = W * 0.52;
    const cy = H * 0.54;

    const zFloor = -0.5;
    const zCeil = 0.55;
    const zMin = diagnostics.min;
    const zMax = diagnostics.max;
    const zSpan = zMax - zMin;
    const isFlat = zSpan <= 1e-9;

    const normX = (gx: number) => (gx / (nx - 1)) * 2 - 1;
    const normY = (gy: number) => (gy / (ny - 1)) * 2 - 1;
    const normZ = (val: number) =>
      isFlat ? 0.05 : zFloor + 0.1 + ((val - zMin) / zSpan) * (zCeil - (zFloor + 0.1));

    const project = (x: number, y: number, z: number) => {
      const x1 = x * cosY - y * sinY;
      const y1 = x * sinY + y * cosY;
      const z1 = z;
      const screenRight = x1;
      const screenUp = z1 * cosP + y1 * sinP;
      const depth = -y1 * cosP + z1 * sinP;
      const persp = scale / (camDist - depth);
      return {
        sx: cx + screenRight * persp,
        sy: cy - screenUp * persp,
        depth,
      };
    };

    // Draw warm-paper / warm-charcoal tinted floor plane + reference grid at zFloor
    ctx.save();
    const fl0 = project(-1, -1, zFloor);
    const fl1 = project(1, -1, zFloor);
    const fl2 = project(1, 1, zFloor);
    const fl3 = project(-1, 1, zFloor);
    ctx.beginPath();
    ctx.moveTo(fl0.sx, fl0.sy);
    ctx.lineTo(fl1.sx, fl1.sy);
    ctx.lineTo(fl2.sx, fl2.sy);
    ctx.lineTo(fl3.sx, fl3.sy);
    ctx.closePath();
    ctx.fillStyle = bg2Color;
    ctx.fill();

    ctx.strokeStyle = gridStroke;
    ctx.lineWidth = 1;
    for (let ix = 0; ix < nx; ix++) {
      const p0 = project(normX(ix), -1, zFloor);
      const p1 = project(normX(ix), 1, zFloor);
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }
    for (let iy = 0; iy < ny; iy++) {
      const p0 = project(-1, normY(iy), zFloor);
      const p1 = project(1, normY(iy), zFloor);
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }

    // Choose the back-most floor corner for Z vertical axis so it stays behind the surface
    const floorCorners = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: -1, y: 1 },
      { x: 1, y: 1 },
    ].map((c) => ({ ...c, proj: project(c.x, c.y, zFloor) }));
    floorCorners.sort((a, b) => a.proj.depth - b.proj.depth);
    const backCorner = floorCorners[0];
    const zAxisBase = project(backCorner.x, backCorner.y, zFloor);
    const zAxisTop = project(backCorner.x, backCorner.y, zCeil);

    // Draw Z-axis vertical line & tick labels in crisp resolved ink
    ctx.strokeStyle = text2Color;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(zAxisBase.sx, zAxisBase.sy);
    ctx.lineTo(zAxisTop.sx, zAxisTop.sy);
    ctx.stroke();

    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = text2Color;
    const zTicks = isFlat ? [zMin] : [zMin, zMin + zSpan * 0.5, zMax];
    for (const zt of zTicks) {
      const zp = project(backCorner.x, backCorner.y, normZ(zt));
      ctx.beginPath();
      ctx.moveTo(zp.sx - 4, zp.sy);
      ctx.lineTo(zp.sx + 4, zp.sy);
      ctx.stroke();
      ctx.textAlign = zp.sx < cx ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(zt.toFixed(2), zp.sx + (zp.sx < cx ? -8 : 8), zp.sy);
    }
    ctx.textAlign = zAxisTop.sx < cx ? 'right' : 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = textColor;
    ctx.fillText(zAxisLabel, zAxisTop.sx + (zAxisTop.sx < cx ? -6 : 6), zAxisTop.sy - 6);
    ctx.restore();

    // Build 8x8 bilinear subdivided quads per cell
    const stepsX = (nx - 1) * SUBDIV_PER_CELL;
    const stepsY = (ny - 1) * SUBDIV_PER_CELL;
    const quads: Quad3D[] = [];

    for (let syIdx = 0; syIdx < stepsY; syIdx++) {
      const gy0 = syIdx / SUBDIV_PER_CELL;
      const gy1 = (syIdx + 1) / SUBDIV_PER_CELL;
      for (let sxIdx = 0; sxIdx < stepsX; sxIdx++) {
        const gx0 = sxIdx / SUBDIV_PER_CELL;
        const gx1 = (sxIdx + 1) / SUBDIV_PER_CELL;

        const v00 = bilinearSample(grid, gx0, gy0);
        const v10 = bilinearSample(grid, gx1, gy0);
        const v11 = bilinearSample(grid, gx1, gy1);
        const v01 = bilinearSample(grid, gx0, gy1);

        const p00 = project(normX(gx0), normY(gy0), normZ(v00));
        const p10 = project(normX(gx1), normY(gy0), normZ(v10));
        const p11 = project(normX(gx1), normY(gy1), normZ(v11));
        const p01 = project(normX(gx0), normY(gy1), normZ(v01));

        const meanVal = (v00 + v10 + v11 + v01) * 0.25;
        const t = isFlat ? 0.5 : (meanVal - zMin) / zSpan;
        const fill = viridis(t);
        const avgDepth = (p00.depth + p10.depth + p11.depth + p01.depth) * 0.25;

        const isCellEdge =
          sxIdx % SUBDIV_PER_CELL === 0 || syIdx % SUBDIV_PER_CELL === 0;

        quads.push({
          pts: [
            [p00.sx, p00.sy],
            [p10.sx, p10.sy],
            [p11.sx, p11.sy],
            [p01.sx, p01.sy],
          ],
          depth: avgDepth,
          fill,
          stroke: fill,
          isCellEdge,
        });
      }
    }

    // Painter's algorithm: farthest first (ascending depth toward camera)
    quads.sort((a, b) => a.depth - b.depth);

    for (const q of quads) {
      ctx.beginPath();
      ctx.moveTo(q.pts[0][0], q.pts[0][1]);
      ctx.lineTo(q.pts[1][0], q.pts[1][1]);
      ctx.lineTo(q.pts[2][0], q.pts[2][1]);
      ctx.lineTo(q.pts[3][0], q.pts[3][1]);
      ctx.closePath();
      ctx.fillStyle = q.fill;
      ctx.fill();
      ctx.strokeStyle = q.stroke;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    // Draw crisp integer grid wireframe lines along the 5x5 cell borders
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 0.85;
    for (let iy = 0; iy < ny; iy++) {
      ctx.beginPath();
      for (let sxIdx = 0; sxIdx <= stepsX; sxIdx++) {
        const gx = sxIdx / SUBDIV_PER_CELL;
        const val = bilinearSample(grid, gx, iy);
        const pt = project(normX(gx), normY(iy), normZ(val));
        if (sxIdx === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.stroke();
    }
    for (let ix = 0; ix < nx; ix++) {
      ctx.beginPath();
      for (let syIdx = 0; syIdx <= stepsY; syIdx++) {
        const gy = syIdx / SUBDIV_PER_CELL;
        const val = bilinearSample(grid, ix, gy);
        const pt = project(normX(ix), normY(gy), normZ(val));
        if (syIdx === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Draw 25 real evaluation dots on top (sorted back-to-front)
    const dots: ProjectedDot[] = [];
    for (let yIdx = 0; yIdx < ny; yIdx++) {
      for (let xIdx = 0; xIdx < nx; xIdx++) {
        const rawSharpe = grid.sharpe_matrix[yIdx]?.[xIdx] ?? null;
        const trades = grid.trade_count_matrix[yIdx]?.[xIdx] ?? null;
        const sampleVal =
          rawSharpe != null && Number.isFinite(rawSharpe)
            ? rawSharpe
            : bilinearSample(grid, xIdx, yIdx);
        const p = project(normX(xIdx), normY(yIdx), normZ(sampleVal));
        dots.push({
          xIdx,
          yIdx,
          sx: p.sx,
          sy: p.sy,
          depth: p.depth,
          xVal: grid.x_values[xIdx],
          yVal: grid.y_values[yIdx],
          sharpe: rawSharpe != null && Number.isFinite(rawSharpe) ? rawSharpe : null,
          trades: trades != null && Number.isFinite(trades) ? trades : null,
          isCenter: xIdx === centerXIdx && yIdx === centerYIdx,
          isPeak: peakCoord != null && xIdx === peakCoord.xIdx && yIdx === peakCoord.yIdx,
        });
      }
    }
    dots.sort((a, b) => a.depth - b.depth);
    projectedDotsRef.current = dots;

    for (const d of dots) {
      const isHovered = hoveredCoord?.xIdx === d.xIdx && hoveredCoord?.yIdx === d.yIdx;
      const isPinned = pinnedCoord?.xIdx === d.xIdx && pinnedCoord?.yIdx === d.yIdx;
      const r = isHovered || isPinned ? 5.5 : d.isCenter || d.isPeak ? 4.5 : 3.2;

      ctx.beginPath();
      ctx.arc(d.sx, d.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = d.sharpe == null ? 'transparent' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = isHovered || isPinned ? 2.2 : 1.5;
      ctx.strokeStyle = d.isPeak ? '#D55E00' : d.isCenter ? '#0072B2' : '#111827';
      ctx.stroke();

      if (d.isCenter) {
        ctx.beginPath();
        ctx.arc(d.sx, d.sy, r + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      if (d.isPeak && !d.isCenter) {
        ctx.save();
        ctx.translate(d.sx, d.sy);
        ctx.rotate(Math.PI / 4);
        ctx.strokeStyle = '#fde725';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(-(r + 2.5), -(r + 2.5), (r + 2.5) * 2, (r + 2.5) * 2);
        ctx.restore();
      }
    }

    // Label front-most X and Y floor edges with ticks and parameter names
    const xFrontY = project(0, -1, zFloor).depth >= project(0, 1, zFloor).depth ? -1 : 1;
    const yFrontX = project(-1, 0, zFloor).depth >= project(1, 0, zFloor).depth ? -1 : 1;

    ctx.save();
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = text2Color;

    // X ticks
    const xTickIndices = Array.from(new Set([0, centerXIdx, nx - 1]));
    for (const ix of xTickIndices) {
      const tp = project(normX(ix), xFrontY, zFloor);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(formatAxisTick(grid.x_values[ix]), tp.sx, tp.sy + 6);
    }
    const xMid = project(0, xFrontY, zFloor);
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${paramX} (x)`, xMid.sx, xMid.sy + 21);

    // Y ticks
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = text2Color;
    const yTickIndices = Array.from(new Set([0, centerYIdx, ny - 1]));
    for (const iy of yTickIndices) {
      const tp = project(yFrontX, normY(iy), zFloor);
      ctx.textAlign = tp.sx < cx ? 'right' : 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        formatAxisTick(grid.y_values[iy]),
        tp.sx + (tp.sx < cx ? -8 : 8),
        tp.sy + 4,
      );
    }
    const yMid = project(yFrontX, 0, zFloor);
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = textColor;
    ctx.textAlign = yMid.sx < cx ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `${paramY} (y)`,
      yMid.sx + (yMid.sx < cx ? -10 : 10),
      yMid.sy + 20,
    );
    ctx.restore();
  }, [
    activeMode,
    canvasSize,
    centerXIdx,
    centerYIdx,
    diagnostics.max,
    diagnostics.min,
    erTheme,
    grid,
    hoveredCoord,
    nx,
    ny,
    paramX,
    paramY,
    peakCoord,
    pinnedCoord,
    pitch,
    showTable,
    yaw,
    zAxisLabel,
    zoom,
  ]);

  const findNearestDot = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: ProjectedDot | null = null;
    let bestDistSq = 20 * 20;
    for (const dot of projectedDotsRef.current) {
      const dx = dot.sx - x;
      const dy = dot.sy - y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestDistSq) {
        bestDistSq = d2;
        best = dot;
      }
    }
    return best;
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startYaw: yaw,
      startPitch: pitch,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag?.active) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        drag.moved = true;
        setYaw(Math.round(drag.startYaw + dx * 0.45));
        setPitch(Math.round(clamp(drag.startPitch + dy * 0.35, MIN_PITCH, MAX_PITCH)));
      }
      return;
    }
    const near = findNearestDot(e.clientX, e.clientY);
    setHoveredCoord(near ? { xIdx: near.xIdx, yIdx: near.yIdx } : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag?.active) {
      if (!drag.moved) {
        const near = findNearestDot(e.clientX, e.clientY);
        if (near) {
          setPinnedState({ key: gridKey, coord: { xIdx: near.xIdx, yIdx: near.yIdx } });
        }
      }
      if (e.currentTarget.hasPointerCapture(drag.pointerId)) {
        e.currentTarget.releasePointerCapture(drag.pointerId);
      }
      dragRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setYaw((v) => v - 12);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setYaw((v) => v + 12);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPitch((v) => clamp(v + 6, MIN_PITCH, MAX_PITCH));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPitch((v) => clamp(v - 6, MIN_PITCH, MAX_PITCH));
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom((v) => clamp(Number((v + 0.1).toFixed(2)), MIN_ZOOM, MAX_ZOOM));
    } else if (e.key === '-') {
      e.preventDefault();
      setZoom((v) => clamp(Number((v - 0.1).toFixed(2)), MIN_ZOOM, MAX_ZOOM));
    } else if (e.key === '0' || e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      resetView();
    }
  };

  const resetView = () => {
    setYaw(DEFAULT_YAW);
    setPitch(DEFAULT_PITCH);
    setZoom(DEFAULT_ZOOM);
    setPinnedState(null);
    setHoveredCoord(null);
  };

  const toggleSurfaceMode = () => {
    setShowTable(false);
    setModeOverride({
      key: gridKey,
      mode: activeMode === '3d' ? '2d' : '3d',
    });
  };

  const viridisGradientCss = `linear-gradient(to right, ${VIRIDIS_STOPS.join(', ')})`;

  const renderHeatmapTable = (captionText: string) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
        <caption className="sr-only">{captionText}</caption>
        <thead>
          <tr className="border-b border-hairline-strong text-text-2">
            <th className="py-2 pr-3 font-medium">
              {paramY} ↓ \ {paramX} →
            </th>
            {grid.x_values.map((xv, xIdx) => (
              <th key={xIdx} className="px-2 py-2 text-right font-medium">
                {formatAxisTick(xv)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.y_values.map((yv, yIdx) => (
            <tr key={yIdx} className="border-b border-hairline">
              <th scope="row" className="py-2 pr-3 font-medium text-text-2">
                {formatAxisTick(yv)}
              </th>
              {grid.x_values.map((_, xIdx) => {
                const val = grid.sharpe_matrix[yIdx]?.[xIdx] ?? null;
                const trades = grid.trade_count_matrix[yIdx]?.[xIdx] ?? null;
                const isCenter = xIdx === centerXIdx && yIdx === centerYIdx;
                const finiteVal = val != null && Number.isFinite(val);
                const t =
                  finiteVal && surfaceSpan > 1e-9
                    ? (val - diagnostics.min) / surfaceSpan
                    : 0.5;
                const bg = finiteVal ? viridis(t) : 'var(--surface-2)';
                const fg = finiteVal
                  ? t >= 0.47
                    ? '#111827'
                    : '#f8fafc'
                  : 'var(--text-2)';

                return (
                  <td
                    key={xIdx}
                    className={`px-2 py-2 text-right align-middle ${
                      isCenter ? 'ring-2 ring-inset ring-text' : ''
                    }`}
                    style={{ backgroundColor: bg, color: fg }}
                  >
                    <div className="font-semibold">{finiteVal ? val.toFixed(3) : '—'}</div>
                    <div className="text-[10px] opacity-90">
                      {trades != null && Number.isFinite(trades) ? `n=${trades}` : '—'}
                      {isCenter ? ' · ctr' : ''}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div ref={rootRef} className="space-y-4">
      {/* Inactive / Unexercised Axis editorial note directly above toolbar */}
      {hasInertAxis && (
        <EditorialNote label="Inactive / Unexercised Axis:" tone="warn">
          <span className="font-mono text-text">{diagnostics.inertParams.join(', ')}</span> — CPCV
          Sharpe is flat across{' '}
          <span className="font-mono text-text">{diagnostics.inertParams.join(', ')}</span> (
          {diagnostics.distinctCells} distinct values across {nx * ny} grid cells) because trades
          exit before that parameter triggers. Default view is a 2D slice along{' '}
          <span className="font-mono text-text">{activeAxisName}</span>; switch to 3D to verify the
          flat ridge directly.
        </EditorialNote>
      )}

      {/* Single quiet mono control toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-y border-hairline py-2">
        <div className="flex flex-wrap items-center gap-4">
          <ToggleTextButton active={!showTable && activeMode === '3d'} onClick={toggleSurfaceMode}>
            {activeMode === '3d' ? 'Show 2D Slice' : 'Show 3D Surface'}
          </ToggleTextButton>
          <ToggleTextButton active={showTable} onClick={() => setShowTable((prev) => !prev)}>
            {showTable ? 'View as chart' : 'View as table'}
          </ToggleTextButton>
        </div>

        {/* Minimal neutral camera controls (3D desktop view only) */}
        {activeMode === '3d' && !showTable && (
          <div className="hidden md:flex flex-wrap items-center gap-3 font-mono text-[11px] text-text-2">
            <div className="inline-flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setYaw((v) => v - 15)}
                aria-label="Rotate surface left"
                className="p-1 text-text-2 hover:text-text transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setYaw((v) => v + 15)}
                aria-label="Rotate surface right"
                className="p-1 text-text-2 hover:text-text transition-colors"
              >
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setPitch((v) => clamp(v + 8, MIN_PITCH, MAX_PITCH))}
                aria-label="Tilt surface up"
                className="p-1 text-text-2 hover:text-text transition-colors"
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setPitch((v) => clamp(v - 8, MIN_PITCH, MAX_PITCH))}
                aria-label="Tilt surface down"
                className="p-1 text-text-2 hover:text-text transition-colors"
              >
                <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <span className="h-3 w-px bg-hairline" aria-hidden="true" />

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setZoom((v) => clamp(Number((v - 0.1).toFixed(2)), MIN_ZOOM, MAX_ZOOM))
                }
                aria-label="Zoom out"
                className="p-0.5 text-text-2 hover:text-text transition-colors"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.05}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                aria-label="3D surface zoom"
                className="w-16 accent-[#0072B2]"
              />
              <button
                type="button"
                onClick={() =>
                  setZoom((v) => clamp(Number((v + 0.1).toFixed(2)), MIN_ZOOM, MAX_ZOOM))
                }
                aria-label="Zoom in"
                className="p-0.5 text-text-2 hover:text-text transition-colors"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <span className="h-3 w-px bg-hairline" aria-hidden="true" />

            <button
              type="button"
              onClick={resetView}
              className="inline-flex items-center gap-1 text-text-2 hover:text-text underline-offset-4 hover:underline transition-colors"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset View
            </button>
          </div>
        )}
      </div>

      {/* Main visualization area */}
      {showTable ? (
        renderHeatmapTable(`Sensitivity grid table for ${paramX} by ${paramY}`)
      ) : activeMode === '2d' ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-2 font-mono tabular-nums">
            <span>
              2D slice along <strong className="text-text font-medium">{activeAxisName}</strong> (
              {fixedAxisName} = {formatAxisTick(fixedAxisValue)})
            </span>
            {headlineSharpe != null && (
              <span>Headline passport Sharpe: {headlineSharpe.toFixed(3)}</span>
            )}
          </div>
          <div className="h-[310px] w-full">
            <ResponsiveContainer width="100%" height={310}>
              <LineChart data={sliceData} margin={{ top: 14, right: 24, left: 16, bottom: 28 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--hairline)" />
                <XAxis
                  dataKey="paramLabel"
                  tick={{ fontSize: 11, fill: 'var(--text-2)' }}
                  label={{
                    value: `${activeAxisName} (parameter units)`,
                    position: 'insideBottom',
                    offset: -18,
                    style: { fontSize: 11, fill: 'var(--text-2)' },
                  }}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: 'var(--text-2)' }}
                  tickFormatter={(v: number) => v.toFixed(2)}
                  domain={[
                    (dataMin: number) => Number((Math.min(dataMin, 0) - 0.04).toFixed(2)),
                    (dataMax: number) =>
                      Number(
                        (Math.max(dataMax, headlineSharpe ?? dataMax) + 0.06).toFixed(2),
                      ),
                  ]}
                  label={{
                    value: zAxisLabel === 'CPCV Sharpe' ? 'CPCV Sharpe (annualized)' : zAxisLabel,
                    angle: -90,
                    position: 'insideLeft',
                    offset: -4,
                    style: { fontSize: 11, fill: 'var(--text-2)', textAnchor: 'middle' },
                  }}
                />
                <ReferenceLine y={0} stroke="var(--text-2)" strokeDasharray="2 2" />
                {headlineSharpe != null && Number.isFinite(headlineSharpe) && (
                  <ReferenceLine
                    y={headlineSharpe}
                    stroke="var(--warn)"
                    strokeDasharray="4 4"
                    label={{
                      value: `Passport ${headlineSharpe.toFixed(2)}`,
                      position: 'insideTopRight',
                      fill: 'var(--text-2)',
                      fontSize: 10,
                    }}
                  />
                )}
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--hairline-strong)',
                    color: 'var(--text)',
                    fontSize: 11,
                  }}
                  formatter={(value: number | string, _name, item) => {
                    const trades = (item?.payload as { trades?: number | null } | undefined)
                      ?.trades;
                    return [
                      `${typeof value === 'number' ? value.toFixed(3) : '—'} (${trades ?? '—'} trades)`,
                      zAxisLabel,
                    ];
                  }}
                  labelFormatter={(label) => `${activeAxisName} = ${String(label)}`}
                />
                <Line
                  type="monotone"
                  dataKey="sharpe"
                  stroke={SERIES_PALETTE.strategy}
                  strokeWidth={2.5}
                  isAnimationActive={false}
                  dot={{ r: 5, fill: 'var(--surface)', stroke: SERIES_PALETTE.strategy, strokeWidth: 2 }}
                  activeDot={{
                    r: 6.5,
                    fill: SERIES_PALETTE.strategy,
                    stroke: 'var(--surface)',
                    strokeWidth: 2,
                  }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Desktop interactive 3D surface — quiet hairline frame, zero emerald glow */}
          <div ref={containerRef} className="hidden md:block relative">
            <canvas
              ref={canvasRef}
              data-testid="surface-3d-canvas"
              tabIndex={0}
              role="application"
              aria-label={`3D ${zAxisLabel} sensitivity surface for ${paramX} and ${paramY}. Drag or use arrow keys to rotate, plus or minus to zoom, R to reset.`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={() => setHoveredCoord(null)}
              onKeyDown={handleKeyDown}
              style={{ width: '100%', height: `${canvasSize.height}px`, touchAction: 'none' }}
              className="block touch-none border border-hairline bg-surface cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-1 focus-visible:ring-hairline-strong"
            />
            {/* Quiet hover readout */}
            {hoveredCoord && (
              <div className="pointer-events-none absolute top-2.5 right-2.5 border border-hairline-strong bg-surface/95 px-2.5 py-2 font-mono text-[11px] tabular-nums text-text space-y-0.5">
                <div className="text-text-2">
                  {paramX}={formatAxisTick(inspectedDot.xVal)} · {paramY}=
                  {formatAxisTick(inspectedDot.yVal)}
                </div>
                <div className="font-medium">
                  {zAxisLabel} {fmtNum(inspectedDot.sharpe, 3)} ·{' '}
                  {inspectedDot.trades != null ? `${inspectedDot.trades} trades` : '—'}
                </div>
              </div>
            )}
          </div>

          {/* Mobile (< 768px) heatmap table fallback */}
          <div className="md:hidden space-y-2">
            <p className="text-xs text-text-2">
              Compact Viridis heatmap table on narrow viewports (open on desktop for interactive 3D
              orbit).
            </p>
            {renderHeatmapTable(`Mobile sensitivity heatmap for ${paramX} by ${paramY}`)}
          </div>

          {/* Inspected evaluation cell hairline strip */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 border-y border-hairline py-2.5 font-mono text-[11px] tabular-nums">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-text">
              <span className="uppercase tracking-[0.05em] text-text-2">
                {hoveredCoord
                  ? 'Hovered cell'
                  : pinnedCoord
                    ? 'Selected cell'
                    : 'Center cell'}
              </span>
              <span>
                {paramX}={formatAxisTick(inspectedDot.xVal)}
              </span>
              <span>
                {paramY}={formatAxisTick(inspectedDot.yVal)}
              </span>
              <span className="font-medium">
                {zAxisLabel} = {fmtNum(inspectedDot.sharpe, 3)}
              </span>
              <span className="text-text-2">Trades = {inspectedDot.trades ?? '—'}</span>
              {inspectedDot.isCenter && <StatusWord tone="muted">Center</StatusWord>}
              {inspectedDot.isPeak && <StatusWord tone="warn">Grid Peak</StatusWord>}
            </div>
            <span className="text-[10px] text-text-2 hidden md:inline">
              Yaw {yaw}° · Pitch {pitch}° · Drag or arrow keys to orbit
            </span>
          </div>
        </div>
      )}

      {/* Viridis Color Bar Legend + ±1 SE Noise Bracket */}
      <div className="pt-1 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-text-2 tabular-nums">
          <span>Viridis scale ({zAxisLabel})</span>
          <span>
            Range {diagnostics.min.toFixed(3)} to {diagnostics.max.toFixed(3)} (span Δ{' '}
            {surfaceSpan.toFixed(3)})
          </span>
        </div>
        <div
          className="h-2.5 w-full border border-hairline"
          style={{ background: viridisGradientCss }}
          aria-label={`Viridis color scale from ${diagnostics.min.toFixed(3)} to ${diagnostics.max.toFixed(3)}`}
        />
        <div className="flex justify-between font-mono text-[10px] text-text-2 tabular-nums">
          <span>{diagnostics.min.toFixed(3)}</span>
          <span>{((diagnostics.min + diagnostics.max) / 2).toFixed(3)}</span>
          <span>{diagnostics.max.toFixed(3)}</span>
        </div>

        {seBracket != null && Number.isFinite(seBracket) && (
          <div className="border-t border-hairline pt-2.5 space-y-1 text-xs">
            <div className="flex items-center gap-2 font-mono text-[11px] text-text tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-6 border-x-2 border-y border-text-2 bg-surface" />
                ±1 SE = ±{seBracket.toFixed(2)} (width {(2 * seBracket).toFixed(2)})
              </span>
            </div>
            <p className="text-[11px] text-text-2 leading-relaxed">
              {noiseExceedsSpan
                ? `Entire surface span (${surfaceSpan.toFixed(2)}) is narrower than the ±1 SE band (${(2 * seBracket).toFixed(2)} width) — visual peaks sit inside sampling noise.`
                : `Surface span (${surfaceSpan.toFixed(2)}) exceeds the ±1 SE band (${(2 * seBracket).toFixed(2)} width), indicating material parameter sensitivity.`}
            </p>
          </div>
        )}
      </div>

      {/* Caption */}
      <p className="text-[11px] text-text-2 leading-relaxed">
        n = {nx * ny} evaluated grid points ({nx}×{ny}; {diagnostics.distinctCells} distinct Sharpe
        values), interpolated 8×8 per cell via bilinear sampling (
        <span className="font-mono text-text">sharpe_matrix[y][x]</span>). Uncertainty bracket uses
        annualized Sharpe SE = √(V·252/(T−1))
        {seBracket != null ? ` ≈ ${seBracket.toFixed(2)}` : ' (interval not available)'}.
      </p>
    </div>
  );
}
