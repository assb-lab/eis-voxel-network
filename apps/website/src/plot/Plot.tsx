import { useId, useMemo, useState, type ReactNode, type Ref } from "react";
import {
  formatTick,
  linearTicks,
  logTicks,
  niceRange,
  niceStep,
  siPrefix,
  type Scale,
} from "./ticks.ts";

/*
 * Publication-style plot following the ACS figure guidelines: sans-serif
 * (Arial/Helvetica) text at 7–8 pt, lines ≥ 0.5 pt, a closed frame with major
 * and minor ticks pointing inward and mirrored on all four sides. Geometry is
 * in points; the default width (234 pt = 3.25 in) is the ACS single column.
 */

export type MarkerShape = "circle" | "square" | "triangle" | "diamond";

export interface Series {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  kind: "marker" | "line";
  color: string;
  label?: string;
  /** Data-series name for export when the visual legend is grouped separately. */
  exportLabel?: string;
  marker?: MarkerShape;
  filled?: boolean;
  dash?: string;
  /** Per-point value shown on hover (e.g. frequency). */
  tip?: ArrayLike<number>;
  /** Symmetric 1σ error bars in y (marker series). */
  yErr?: ArrayLike<number>;
}

export interface Axis {
  /** Label with light markup: $italic$, _{sub}, ^{sup}. */
  label: string;
  /** Base unit; with autoPrefix an SI prefix is chosen (e.g. Ω → kΩ). */
  unit?: string;
  scale?: Scale;
  autoPrefix?: boolean;
  min?: number;
  max?: number;
  includeZero?: boolean;
  /** Extra margin as a fraction of the data span (linear axes), so edge markers are not clipped. */
  pad?: number;
}

export interface PlotProps {
  x: Axis;
  y: Axis;
  series: Series[];
  /** Width in pt (default 234 pt = ACS single column). */
  width?: number;
  height?: number;
  /** Equal data units per pt on both axes (Nyquist plots). */
  equalAspect?: boolean;
  legend?: "tr" | "tl" | "br" | "bl" | "none";
  svgRef?: Ref<SVGSVGElement>;
  tipFormat?: (v: number) => string;
  ariaLabel?: string;
  /** Text shown when there is nothing to plot. */
  emptyText?: string;
  /** Omit x tick labels and the x label (upper panels of stacked plots). */
  hideXLabels?: boolean;
}

const FONT = "Arial, Helvetica, sans-serif";
const FS = 8;
const FS_TICK = 7;
const LW_AXIS = 0.75;
const LW_DATA = 1;
const MAJOR = 3.5;
const MINOR = 2;
const M = { l: 40, r: 8, t: 7, b: 28 };
const INK = "var(--plot-ink)";

/** Render a label with $italic$, _{sub} and ^{sup} markup as SVG tspans. */
export function richText(label: string, size: number): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\$[^$]+\$|_\{[^}]*\}|\^\{[^}]*\})/g;
  let last = 0;
  let shift = 0;
  let key = 0;
  const push = (text: string, opts: { italic?: boolean; dy?: number; small?: boolean }) => {
    if (!text) return;
    const dy = (opts.dy ?? 0) - shift;
    shift = opts.dy ?? 0;
    out.push(
      <tspan
        key={key++}
        dy={dy || undefined}
        fontStyle={opts.italic ? "italic" : undefined}
        fontSize={opts.small ? size * 0.72 : undefined}
      >
        {text}
      </tspan>,
    );
  };
  for (const m of label.matchAll(re)) {
    push(label.slice(last, m.index), {});
    const tok = m[0];
    if (tok.startsWith("$")) push(tok.slice(1, -1), { italic: true });
    else if (tok.startsWith("_")) push(tok.slice(2, -1), { dy: size * 0.28, small: true });
    else push(tok.slice(2, -1), { dy: -size * 0.38, small: true });
    last = (m.index ?? 0) + tok.length;
  }
  push(label.slice(last), {});
  if (shift !== 0) out.push(<tspan key={key++} dy={-shift} />);
  return out;
}

function finite(a: ArrayLike<number>, i: number, log: boolean): boolean {
  const v = a[i];
  return Number.isFinite(v) && (!log || v > 0);
}

function dataExtent(series: Series[], axis: "x" | "y", log: boolean): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    const a = s[axis];
    const b = s[axis === "x" ? "y" : "x"];
    for (let i = 0; i < a.length; i++) {
      if (!finite(a, i, log) || !Number.isFinite(b[i])) continue;
      lo = Math.min(lo, a[i]);
      hi = Math.max(hi, a[i]);
    }
  }
  return [lo, hi];
}

interface Frame {
  range: [number, number];
  scale: Scale;
  factor: number;
  label: string;
  step: number;
}

function axisFrame(axis: Axis, series: Series[], which: "x" | "y"): Frame {
  const scale = axis.scale ?? "linear";
  let [lo, hi] = dataExtent(series, which, scale === "log");
  if (axis.includeZero && scale === "linear") {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (axis.pad && scale === "linear" && Number.isFinite(lo) && Number.isFinite(hi)) {
    const span = hi - lo || Math.abs(hi) || 1;
    lo -= axis.pad * span;
    hi += axis.pad * span;
  }
  let range = niceRange(lo, hi, scale);
  if (axis.min !== undefined) range = [axis.min, range[1]];
  if (axis.max !== undefined) range = [range[0], axis.max];
  let factor = 1;
  let prefix = "";
  if (axis.autoPrefix && scale === "linear") {
    ({ factor, prefix } = siPrefix(Math.max(Math.abs(range[0]), Math.abs(range[1]))));
  }
  const unit = axis.unit ? ` (${prefix}${axis.unit})` : "";
  return {
    range,
    scale,
    factor,
    label: axis.label + unit,
    step: scale === "linear" ? niceStep(range[1] - range[0]) : 0,
  };
}

function markerPath(shape: MarkerShape, x: number, y: number, r: number): string {
  switch (shape) {
    case "square":
      return `M${x - r},${y - r}h${2 * r}v${2 * r}h${-2 * r}z`;
    case "triangle":
      return `M${x},${y - r * 1.15}L${x + r},${y + r * 0.6}L${x - r},${y + r * 0.6}z`;
    case "diamond":
      return `M${x},${y - r * 1.25}L${x + r},${y}L${x},${y + r * 1.25}L${x - r},${y}z`;
    default:
      return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  }
}

function logLabel(v: number): ReactNode {
  const e = Math.round(Math.log10(v));
  return (
    <>
      10
      <tspan dy={-FS_TICK * 0.38} fontSize={FS_TICK * 0.75}>
        {String(e).replace("-", "−")}
      </tspan>
    </>
  );
}

export type Layout = ReturnType<typeof computeLayout>;

/** Axis frames, plot-area size and coordinate maps (pt) for a plot. */
export function computeLayout(props: PlotProps) {
  const { series, width = 234, equalAspect } = props;
  const m = { ...M, ...(props.hideXLabels ? { b: 6 } : {}) };

  const fx = axisFrame(props.x, series, "x");
  const fy = axisFrame(props.y, series, "y");
  const pw = width - m.l - m.r;
  let ph = props.height ? props.height - m.t - m.b : pw * 0.72;
  if (equalAspect) {
    ph = pw;
    // Same data span (and tick step) on both axes.
    const zoomed =
      props.x.min !== undefined &&
      props.x.max !== undefined &&
      props.y.min !== undefined &&
      props.y.max !== undefined;
    const [xlo, xhi] = dataExtent(series, "x", false);
    const [ylo, yhi] = dataExtent(series, "y", false);
    if (zoomed) {
      const span = Math.max(props.x.max! - props.x.min!, props.y.max! - props.y.min!);
      fx.range = [props.x.min!, props.x.min! + span];
      fy.range = [props.y.min!, props.y.min! + span];
    }
    if (zoomed || (Number.isFinite(xlo) && Number.isFinite(ylo))) {
      if (!zoomed) {
        const x0 = Math.min(0, xlo);
        const y0 = Math.min(0, ylo);
        const span = Math.max(xhi - x0, yhi - y0) || 1;
        const step = niceStep(span);
        const s = Math.ceil(span / step - 1e-9) * step;
        fx.range = [Math.floor(x0 / step + 1e-9) * step, 0];
        fy.range = [Math.floor(y0 / step + 1e-9) * step, 0];
        fx.range[1] = fx.range[0] + s;
        fy.range[1] = fy.range[0] + s;
        // If the floor pushed data outside, add one more step to both.
        if (fx.range[1] < xhi || fy.range[1] < yhi) {
          fx.range[1] += step;
          fy.range[1] += step;
        }
      }
      fx.step = fy.step = niceStep(fx.range[1] - fx.range[0]);
      const pre = siPrefix(Math.max(Math.abs(fx.range[1]), Math.abs(fy.range[1])));
      if (props.x.autoPrefix) {
        fx.factor = fy.factor = pre.factor;
        fx.label = props.x.label + (props.x.unit ? ` (${pre.prefix}${props.x.unit})` : "");
        fy.label = props.y.label + (props.y.unit ? ` (${pre.prefix}${props.y.unit})` : "");
      }
    }
  }
  const height = ph + m.t + m.b;
  const ends = (f: Frame) => {
    const log = f.scale === "log";
    return {
      log,
      a: log ? Math.log10(f.range[0]) : f.range[0],
      b: log ? Math.log10(f.range[1]) : f.range[1],
    };
  };
  const map = (f: Frame, size: number, flip: boolean) => {
    const { log, a, b } = ends(f);
    return (v: number) => {
      const t = ((log ? Math.log10(v) : v) - a) / (b - a);
      return flip ? size * (1 - t) : size * t;
    };
  };
  const inverse = (f: Frame, size: number, flip: boolean) => {
    const { log, a, b } = ends(f);
    return (px: number) => {
      const t = flip ? 1 - px / size : px / size;
      const v = a + t * (b - a);
      return log ? Math.pow(10, v) : v;
    };
  };
  return {
    fx,
    fy,
    pw,
    ph,
    height,
    width,
    m,
    sx: map(fx, pw, false),
    sy: map(fy, ph, true),
    ix: inverse(fx, pw, false),
    iy: inverse(fy, ph, true),
  };
}

interface Hover {
  x: number;
  y: number;
  text: string;
}

/** Plot frame, data and labels as a <g>, translated to `top`. */
function PlotLayer({
  props,
  layout,
  top,
  hover,
}: {
  props: PlotProps;
  layout: Layout;
  top: number;
  hover?: Hover | null;
}) {
  const { series, legend = "tr" } = props;
  const clipId = useId().replace(/:/g, "");
  const { fx, fy, pw, ph, m, sx, sy } = layout;
  const ticksX =
    fx.scale === "log"
      ? logTicks(fx.range[0], fx.range[1])
      : linearTicks(fx.range[0], fx.range[1], fx.step);
  const ticksY =
    fy.scale === "log"
      ? logTicks(fy.range[0], fy.range[1])
      : linearTicks(fy.range[0], fy.range[1], fy.step);
  const hasData = series.some((s) => s.x.length > 0);
  const logX = fx.scale === "log";
  const logY = fy.scale === "log";

  // Inward ticks, mirrored on the opposite side.
  let ticks = "";
  for (const [vals, len] of [
    [ticksX.major, MAJOR],
    [ticksX.minor, MINOR],
  ] as const)
    for (const v of vals) ticks += `M${sx(v)},${ph}v${-len}M${sx(v)},0v${len}`;
  for (const [vals, len] of [
    [ticksY.major, MAJOR],
    [ticksY.minor, MINOR],
  ] as const)
    for (const v of vals) ticks += `M0,${sy(v)}h${len}M${pw},${sy(v)}h${-len}`;

  const labelled = series.filter((s) => s.label);
  const right = legend.endsWith("r");

  return (
    <g transform={`translate(${m.l},${top + m.t})`}>
      <defs>
        <clipPath id={clipId}>
          <rect width={pw} height={ph} />
        </clipPath>
      </defs>
      {hasData && (
        <g clipPath={`url(#${clipId})`}>
          {series.map((s, si) => {
            if (s.kind === "line") {
              let d = "";
              let pen = false;
              for (let i = 0; i < s.x.length; i++) {
                if (!finite(s.x, i, logX) || !finite(s.y, i, logY)) {
                  pen = false;
                  continue;
                }
                d += `${pen ? "L" : "M"}${sx(s.x[i]).toFixed(2)},${sy(s.y[i]).toFixed(2)}`;
                pen = true;
              }
              return (
                <path
                  key={si}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={LW_DATA}
                  strokeDasharray={s.dash}
                  strokeLinejoin="round"
                />
              );
            }
            let d = "";
            let bars = "";
            for (let i = 0; i < s.x.length; i++) {
              if (!finite(s.x, i, logX) || !finite(s.y, i, logY)) continue;
              const x = sx(s.x[i]);
              const y = sy(s.y[i]);
              d += markerPath(s.marker ?? "circle", x, y, 1.9);
              const e = s.yErr?.[i];
              if (e && Number.isFinite(e) && e > 0) {
                const lo = s.y[i] - e;
                const yLo = logY && lo <= 0 ? ph : sy(lo);
                const yHi = sy(s.y[i] + e);
                if (Math.abs(yLo - yHi) > 3.8)
                  bars += `M${x},${yHi}V${y - 1.9}M${x},${y + 1.9}V${yLo}M${x - 1.5},${yHi}h3M${x - 1.5},${yLo}h3`;
              }
            }
            return (
              <g key={si}>
                {bars && <path d={bars} stroke={s.color} strokeWidth={0.6} fill="none" />}
                <path d={d} fill={s.filled ? s.color : "none"} stroke={s.color} strokeWidth={0.7} />
              </g>
            );
          })}
        </g>
      )}
      <rect width={pw} height={ph} fill="none" stroke={INK} strokeWidth={LW_AXIS} />
      <path d={ticks} stroke={INK} strokeWidth={LW_AXIS * 0.9} fill="none" />
      <g fill={INK} fontSize={FS_TICK}>
        {!props.hideXLabels &&
          ticksX.major.map((v) => (
            <text key={`x${v}`} x={sx(v)} y={ph + FS_TICK + 3} textAnchor="middle">
              {logX ? logLabel(v) : formatTick(v / fx.factor, fx.step / fx.factor)}
            </text>
          ))}
        {ticksY.major.map((v) => (
          <text key={`y${v}`} x={-3} y={sy(v) + FS_TICK * 0.35} textAnchor="end">
            {logY ? logLabel(v) : formatTick(v / fy.factor, fy.step / fy.factor)}
          </text>
        ))}
      </g>
      {!props.hideXLabels && (
        <text x={pw / 2} y={ph + FS_TICK + FS + 8} textAnchor="middle" fill={INK}>
          {richText(fx.label, FS)}
        </text>
      )}
      <text
        transform={`translate(${-m.l + FS + 1},${ph / 2}) rotate(-90)`}
        textAnchor="middle"
        fill={INK}
      >
        {richText(fy.label, FS)}
      </text>
      {legend !== "none" && labelled.length > 0 && (
        <g
          fontSize={FS_TICK}
          fill={INK}
          transform={`translate(${right ? pw - 6 : 6},${
            legend.startsWith("t") ? 6 : ph - 6 - labelled.length * 9 + 3
          })`}
        >
          {labelled.map((s, i) => {
            const x0 = right ? -12 : 0;
            return (
              <g key={i} transform={`translate(0,${i * 9 + 3})`}>
                {s.kind === "line" ? (
                  <path
                    d={`M${x0},0h12`}
                    stroke={s.color}
                    strokeWidth={LW_DATA}
                    strokeDasharray={s.dash}
                  />
                ) : (
                  <path
                    d={markerPath(s.marker ?? "circle", x0 + 6, 0, 1.9)}
                    fill={s.filled ? s.color : "none"}
                    stroke={s.color}
                    strokeWidth={0.7}
                  />
                )}
                <text x={right ? -15 : 15} y={FS_TICK * 0.35} textAnchor={right ? "end" : "start"}>
                  {richText(s.label!, FS_TICK)}
                </text>
              </g>
            );
          })}
        </g>
      )}
      {!hasData && props.emptyText && (
        <text x={pw / 2} y={ph / 2} textAnchor="middle" fill={INK} opacity={0.5}>
          {props.emptyText}
        </text>
      )}
      {hover && (
        <g pointerEvents="none" data-export="skip">
          <circle cx={hover.x} cy={hover.y} r={3.2} fill="none" stroke={INK} strokeWidth={0.6} />
          <text
            x={hover.x > pw / 2 ? hover.x - 5 : hover.x + 5}
            y={hover.y - 5}
            textAnchor={hover.x > pw / 2 ? "end" : "start"}
            fontSize={FS_TICK}
            fill={INK}
            stroke="var(--plot-bg)"
            strokeWidth={2}
            paintOrder="stroke"
          >
            {hover.text}
          </text>
        </g>
      )}
    </g>
  );
}

function svgProps(width: number, height: number, label?: string) {
  return {
    className: "plot-svg",
    viewBox: `0 0 ${width} ${height}`,
    "data-width-pt": width,
    "data-height-pt": height,
    role: "img",
    "aria-label": label,
    fontFamily: FONT,
    fontSize: FS,
  };
}

type Zoom = { x: [number, number]; y: [number, number] };

export function Plot(props: PlotProps) {
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const effective = useMemo<PlotProps>(
    () =>
      zoom
        ? {
            ...props,
            x: { ...props.x, min: zoom.x[0], max: zoom.x[1] },
            y: { ...props.y, min: zoom.y[0], max: zoom.y[1] },
          }
        : props,
    [props, zoom],
  );
  const layout = useMemo(() => computeLayout(effective), [effective]);
  const { fx, fy, sx, sy, ix, iy, m, pw, ph, width, height } = layout;

  const toPlot = (e: React.MouseEvent<SVGSVGElement>) => {
    const ctm = e.currentTarget.getScreenCTM();
    if (!ctm) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: pt.x - m.l, y: pt.y - m.t };
  };

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const p = toPlot(e);
    if (!p) return;
    if (drag) {
      setDrag({ ...drag, x1: Math.min(pw, Math.max(0, p.x)), y1: Math.min(ph, Math.max(0, p.y)) });
      return;
    }
    if (!props.tipFormat) return;
    let best: (Hover & { d: number }) | null = null;
    for (const s of props.series) {
      if (s.kind !== "marker" || !s.tip) continue;
      for (let i = 0; i < s.x.length; i++) {
        if (!finite(s.x, i, fx.scale === "log") || !finite(s.y, i, fy.scale === "log")) continue;
        const x = sx(s.x[i]);
        const y = sy(s.y[i]);
        if (x < 0 || x > pw || y < 0 || y > ph) continue;
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < 6 && (!best || d < best.d))
          best = { d, x, y, text: (s.label ? `${s.label}: ` : "") + props.tipFormat(s.tip[i]) };
      }
    }
    setHover(best);
  };

  const onDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const p = toPlot(e);
    if (!p || p.x < 0 || p.y < 0 || p.x > pw || p.y > ph) return;
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };

  const onUp = () => {
    if (!drag) return;
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    if (w > 4 && h > 4) {
      const xa = ix(Math.min(drag.x0, drag.x1));
      const xb = ix(Math.max(drag.x0, drag.x1));
      const ya = iy(Math.max(drag.y0, drag.y1));
      const yb = iy(Math.min(drag.y0, drag.y1));
      setZoom({ x: [xa, xb], y: [ya, yb] });
    }
    setDrag(null);
  };

  return (
    <svg
      ref={props.svgRef}
      {...svgProps(width, height, props.ariaLabel)}
      onMouseMove={onMove}
      onMouseDown={onDown}
      onMouseUp={onUp}
      onMouseLeave={() => {
        setHover(null);
        setDrag(null);
      }}
      onDoubleClick={() => setZoom(null)}
      style={{ cursor: "crosshair" }}
    >
      <rect width={width} height={height} fill="var(--plot-bg)" />
      <PlotLayer props={effective} layout={layout} top={0} hover={drag ? null : hover} />
      {drag && (
        <rect
          data-export="skip"
          x={m.l + Math.min(drag.x0, drag.x1)}
          y={m.t + Math.min(drag.y0, drag.y1)}
          width={Math.abs(drag.x1 - drag.x0)}
          height={Math.abs(drag.y1 - drag.y0)}
          fill="var(--accent-soft)"
          stroke="var(--accent)"
          strokeWidth={0.5}
        />
      )}
      {zoom && (
        <text
          data-export="skip"
          x={width - 4}
          y={8}
          textAnchor="end"
          fontSize={6.5}
          fill="var(--accent)"
          style={{ cursor: "pointer" }}
          onClick={() => setZoom(null)}
        >
          ⤺ reset zoom
        </text>
      )}
    </svg>
  );
}

/** Vertically stacked panels sharing the x axis (e.g. Bode |Z| and phase). */
export function StackedPlot({
  panels,
  svgRef,
  ariaLabel,
}: {
  panels: PlotProps[];
  svgRef?: Ref<SVGSVGElement>;
  ariaLabel?: string;
}) {
  const layouts = useMemo(
    () => panels.map((p, i) => computeLayout({ ...p, hideXLabels: i < panels.length - 1 })),
    [panels],
  );
  const width = layouts[0]?.width ?? 234;
  const height = layouts.reduce((s, l) => s + l.height, 0);
  let top = 0;
  return (
    <svg ref={svgRef} {...svgProps(width, height, ariaLabel)}>
      <rect width={width} height={height} fill="var(--plot-bg)" />
      {panels.map((p, i) => {
        const t = top;
        top += layouts[i].height;
        return (
          <PlotLayer
            key={i}
            props={{ ...p, hideXLabels: i < panels.length - 1 }}
            layout={layouts[i]}
            top={t}
          />
        );
      })}
    </svg>
  );
}
