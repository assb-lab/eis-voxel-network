export type Scale = "linear" | "log";

export interface Ticks {
  major: number[];
  minor: number[];
}

/** A "nice" step (1, 2, 2.5 or 5 × 10ⁿ) for about `target` intervals over `span`. */
export function niceStep(span: number, target = 5): number {
  if (!(span > 0) || !Number.isFinite(span) || !(target > 0)) return 1;
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const nice = m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10;
  return nice * p;
}

function minorDivisions(step: number): number {
  const m = Math.round(step / Math.pow(10, Math.floor(Math.log10(step) + 1e-9)));
  return m === 2 ? 4 : 5;
}

export function linearTicks(min: number, max: number, step = niceStep(max - min)): Ticks {
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min > max ||
    !(step > 0) ||
    !Number.isFinite(step)
  )
    return { major: [], minor: [] };
  const eps = step * 1e-9;
  const ticks = (spacing: number): number[] => {
    const first = Math.ceil((min - eps) / spacing) * spacing;
    const count = Math.min(2000, Math.max(0, Math.floor((max + eps - first) / spacing) + 1));
    const values: number[] = [];
    for (let i = 0; i < count; i++) {
      const value = first + i * spacing;
      if (value >= min - eps && value <= max + eps && value !== values.at(-1))
        values.push(Math.abs(value) < eps ? 0 : value);
    }
    return values;
  };
  const major = ticks(step);
  const sub = step / minorDivisions(step);
  const minor = ticks(sub).filter((v) => {
    const onMajor = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    return !onMajor && !major.includes(v);
  });
  return { major, minor };
}

export function logTicks(min: number, max: number): Ticks {
  if (!(min > 0) || !Number.isFinite(max) || max < min) return { major: [], minor: [] };
  const lo = Math.floor(Math.log10(min) + 1e-9);
  const hi = Math.ceil(Math.log10(max) - 1e-9);
  const decades = hi - lo;
  const every = decades > 16 ? 4 : decades > 8 ? 2 : 1;
  const major: number[] = [];
  const minor: number[] = [];
  for (let e = lo; e <= hi; e++) {
    const v = Math.pow(10, e);
    if (v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)) {
      if (e % every === 0) major.push(v);
      else minor.push(v);
    }
    if (every === 1)
      for (let k = 2; k <= 9; k++) {
        const m = k * v;
        if (m >= min && m <= max) minor.push(m);
      }
  }
  return { major, minor };
}

/** Pad a data range to whole nice steps (linear) or whole decades (log). */
export function niceRange(min: number, max: number, scale: Scale): [number, number] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return scale === "log" ? [1, 10] : [0, 1];
  if (scale === "log") {
    const lo = Math.max(min, 1e-300);
    const hi = Math.max(max, lo * 1.0001);
    let a = Math.pow(10, Math.floor(Math.log10(lo) + 1e-9));
    let b = Math.pow(10, Math.ceil(Math.log10(hi) - 1e-9));
    if (a === b) {
      a /= 10;
      b *= 10;
    }
    return [a, b];
  }
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1;
    return [min - d, max + d];
  }
  const step = niceStep(max - min);
  return [Math.floor(min / step + 1e-9) * step, Math.ceil(max / step - 1e-9) * step];
}

const PREFIXES: [number, string][] = [
  [1e12, "T"],
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
  [1e-15, "f"],
];

/** SI prefix so that the largest |value| lies in [1, 1000). */
export function siPrefix(maxAbs: number): { factor: number; prefix: string } {
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return { factor: 1, prefix: "" };
  for (const [f, p] of PREFIXES) if (maxAbs >= f * 0.9999) return { factor: f, prefix: p };
  return { factor: 1e-15, prefix: "f" };
}

/** Format a linear tick label with the minimal number of decimals for its step. */
export function formatTick(v: number, step: number): string {
  const decimals = Math.max(
    0,
    -Math.floor(Math.log10(step) + 1e-9) +
      (step / Math.pow(10, Math.floor(Math.log10(step) + 1e-9)) === 2.5 ? 1 : 0),
  );
  const s = v.toFixed(Math.min(decimals, 10));
  return s === "-0" ? "0" : s.replace("-", "−");
}

/** Human readable number with SI prefix, e.g. 1.2 k. */
export function formatSi(v: number, unit = "", digits = 3): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return `0 ${unit}`.trim();
  const { factor, prefix } = siPrefix(Math.abs(v));
  return `${Number((v / factor).toPrecision(digits))} ${prefix}${unit}`.trim();
}
