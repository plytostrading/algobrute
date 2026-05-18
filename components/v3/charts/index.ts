/**
 * v3 chart primitives — hand-rolled SVG, App B vocabulary.
 *
 * All chart primitives are pure-presentation SVG components. They consume
 * shaped data, render with v3 tokens (--mint, --pink, --alert, --warn,
 * --hairline, --surface-3, etc.), and emit no external dependencies.
 *
 * Recharts is NOT used here. The point of this layer is to escape the
 * shape language of generic chart libraries.
 */

export { Sparkline } from './Sparkline';
export { LineSeries } from './LineSeries';
export { EquityChart } from './EquityChart';
export { Waterfall } from './Waterfall';
export { Bullet } from './Bullet';
export { Donut } from './Donut';
export { Picto } from './Picto';
export { DotMatrix } from './DotMatrix';
export { Horizon } from './Horizon';
export { ScaleBar } from './ScaleBar';
