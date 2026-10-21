import { type MaterialPreset, type ParamKey, type ParamSpecs } from "@eis/core";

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
