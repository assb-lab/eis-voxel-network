import type { ParamKey } from "@eis/core";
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

export { applyPreset, defaultBounds, defaultSpecs } from "@eis/project";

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
