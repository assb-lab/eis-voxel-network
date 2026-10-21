import type { MaterialPreset, ParamKey, ParamSpecs } from "@eis/core";
import type { MessageKey } from "../i18n/index.ts";

/** Display metadata for each numeric parameter (SI value = display × factor). */
export interface ParamMeta {
  key: ParamKey;
  /** Symbol with plot-label markup ($italic$, _{sub}). */
  symbol: string;
  unit: string;
  factor: number;
  label: MessageKey;
  group: "material" | "geometry" | "electrode";
}

export const PARAM_META: ParamMeta[] = [
  {
    key: "sigmaBulk",
    symbol: "$σ$_{bulk}",
    unit: "mS cm⁻¹",
    factor: 0.1,
    label: "param.sigmaBulk",
    group: "material",
  },
  {
    key: "epsBulk",
    symbol: "$ε$_{r,bulk}",
    unit: "",
    factor: 1,
    label: "param.epsBulk",
    group: "material",
  },
  {
    key: "sigmaGb",
    symbol: "$σ$_{GB}",
    unit: "mS cm⁻¹",
    factor: 0.1,
    label: "param.sigmaGb",
    group: "material",
  },
  {
    key: "epsGb",
    symbol: "$ε$_{r,GB}",
    unit: "",
    factor: 1,
    label: "param.epsGb",
    group: "material",
  },
  {
    key: "delta",
    symbol: "$δ$",
    unit: "nm",
    factor: 1e-9,
    label: "param.delta",
    group: "material",
  },
  {
    key: "epsVoid",
    symbol: "$ε$_{r,void}",
    unit: "",
    factor: 1,
    label: "param.epsVoid",
    group: "material",
  },
  { key: "area", symbol: "$A$", unit: "cm²", factor: 1e-4, label: "param.area", group: "geometry" },
  {
    key: "thickness",
    symbol: "$L$",
    unit: "µm",
    factor: 1e-6,
    label: "param.thickness",
    group: "geometry",
  },
  {
    key: "particleSize",
    symbol: "$D$_{p}",
    unit: "µm",
    factor: 1e-6,
    label: "param.particleSize",
    group: "geometry",
  },
  { key: "rs", symbol: "$R$_{s}", unit: "Ω", factor: 1, label: "param.rs", group: "electrode" },
  {
    key: "cpeQ",
    symbol: "$Q$_{el}",
    unit: "F sⁿ⁻¹",
    factor: 1,
    label: "param.cpeQ",
    group: "electrode",
  },
  { key: "cpeN", symbol: "$n$_{el}", unit: "", factor: 1, label: "param.cpeN", group: "electrode" },
];

export const META_BY_KEY = Object.fromEntries(PARAM_META.map((m) => [m.key, m])) as Record<
  ParamKey,
  ParamMeta
>;

/** Display units of the area-specific grain-boundary quantities (from SI). */
export const GB_AREAL = {
  rGbA: { symbol: "$r$_{GB}^{A}", unit: "Ω cm²", factor: 1e-4, label: "param.rGbA" },
  cGbA: { symbol: "$c$_{GB}^{A}", unit: "µF cm⁻²", factor: 1e-2, label: "param.cGbA" },
} as const;

/** Symbol markup of a parameter list, e.g. "$δ$, $σ$_{GB}". */
export function symbolList(keys: readonly ParamKey[]): string {
  return keys.map((k) => META_BY_KEY[k].symbol).join(", ");
}

/** Default search bounds around a value. */
export function defaultBounds(key: ParamKey, value: number): { min: number; max: number } {
  switch (key) {
    case "rs":
      return { min: 0, max: Math.max(1e3, value * 10) };
    case "cpeN":
      return { min: 0.5, max: 1 };
    case "epsBulk":
    case "epsGb":
    case "epsVoid":
      return { min: 1, max: 1e5 };
    case "delta":
      return { min: 1e-10, max: 1e-6 };
    default:
      return { min: value / 1e3, max: value * 1e3 };
  }
}

const FIT_BY_DEFAULT: ReadonlySet<ParamKey> = new Set<ParamKey>([
  "sigmaBulk",
  "epsBulk",
  "sigmaGb",
  "epsGb",
  "rs",
  "cpeQ",
  "cpeN",
]);

export function defaultSpecs(preset: MaterialPreset): ParamSpecs {
  const values: Record<ParamKey, number> = {
    sigmaBulk: preset.sigmaBulk,
    epsBulk: preset.epsBulk,
    sigmaGb: preset.sigmaGb,
    epsGb: preset.epsGb,
    delta: preset.delta,
    epsVoid: 1,
    area: 0.785e-4,
    thickness: 500e-6,
    particleSize: preset.particleSize,
    rs: 0,
    cpeQ: 1e-6,
    cpeN: 0.9,
  };
  const specs = {} as ParamSpecs;
  for (const k of Object.keys(values) as ParamKey[])
    specs[k] = { value: values[k], fit: FIT_BY_DEFAULT.has(k), ...defaultBounds(k, values[k]) };
  return specs;
}

/** Apply a material preset to existing specs (keeps geometry and electrode). */
export function applyPreset(specs: ParamSpecs, preset: MaterialPreset): ParamSpecs {
  const next = { ...specs };
  for (const k of ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "delta", "particleSize"] as const) {
    const v = preset[k];
    next[k] = { ...specs[k], value: v, ...defaultBounds(k, v) };
  }
  return next;
}

/** Format a number for an input field (compact, round-trippable). */
export function fmtNum(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e5) return String(Number(v.toPrecision(digits)));
  return v.toExponential(digits - 1).replace(/\.?0+e/, "e");
}

export function parseNum(s: string): number | null {
  const text = s.trim().replace(",", ".").replace("−", "-");
  if (!text) return null;
  const v = Number(text);
  return Number.isFinite(v) ? v : null;
}
