/**
 * Solid-electrolyte presets. Values are approximate room-temperature
 * literature figures meant as starting points for fitting, not reference data.
 * Conductivities in S/m (1 mS/cm = 0.1 S/m), lengths in m.
 */
export interface MaterialPreset {
  id: string;
  name: string;
  family: "oxide" | "sulfide" | "halide" | "custom";
  sigmaBulk: number;
  epsBulk: number;
  sigmaGb: number;
  epsGb: number;
  delta: number;
  particleSize: number;
}

export const PRESETS: MaterialPreset[] = [
  {
    id: "llzo",
    name: "Li7La3Zr2O12 (Ta-LLZO)",
    family: "oxide",
    sigmaBulk: 0.046,
    epsBulk: 150,
    sigmaGb: 1e-4,
    epsGb: 150,
    delta: 10e-9,
    particleSize: 5e-6,
  },
  {
    id: "latp",
    name: "Li1.3Al0.3Ti1.7(PO4)3 (LATP)",
    family: "oxide",
    sigmaBulk: 0.1,
    epsBulk: 20,
    sigmaGb: 2e-4,
    epsGb: 20,
    delta: 10e-9,
    particleSize: 1e-6,
  },
  {
    id: "llto",
    name: "Li0.33La0.56TiO3 (LLTO)",
    family: "oxide",
    sigmaBulk: 0.1,
    epsBulk: 100,
    sigmaGb: 2e-5,
    epsGb: 100,
    delta: 10e-9,
    particleSize: 1e-6,
  },
  {
    id: "lpscl",
    name: "Li6PS5Cl (argyrodite)",
    family: "sulfide",
    sigmaBulk: 0.4,
    epsBulk: 30,
    sigmaGb: 4e-4,
    epsGb: 30,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lps",
    name: "Li3PS4 (β-LPS)",
    family: "sulfide",
    sigmaBulk: 0.02,
    epsBulk: 30,
    sigmaGb: 2e-5,
    epsGb: 30,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lps711",
    name: "Li7P3S11",
    family: "sulfide",
    sigmaBulk: 0.5,
    epsBulk: 30,
    sigmaGb: 5e-4,
    epsGb: 30,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lgps",
    name: "Li10GeP2S12 (LGPS)",
    family: "sulfide",
    sigmaBulk: 1.2,
    epsBulk: 30,
    sigmaGb: 1.2e-3,
    epsGb: 30,
    delta: 5e-9,
    particleSize: 10e-6,
  },
  {
    id: "nps",
    name: "Na3PS4",
    family: "sulfide",
    sigmaBulk: 0.02,
    epsBulk: 30,
    sigmaGb: 2e-5,
    epsGb: 30,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lyc",
    name: "Li3YCl6",
    family: "halide",
    sigmaBulk: 0.05,
    epsBulk: 15,
    sigmaGb: 5e-5,
    epsGb: 15,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lic",
    name: "Li3InCl6",
    family: "halide",
    sigmaBulk: 0.15,
    epsBulk: 15,
    sigmaGb: 1.5e-4,
    epsGb: 15,
    delta: 5e-9,
    particleSize: 5e-6,
  },
  {
    id: "lzc",
    name: "Li2ZrCl6",
    family: "halide",
    sigmaBulk: 0.04,
    epsBulk: 15,
    sigmaGb: 4e-5,
    epsGb: 15,
    delta: 5e-9,
    particleSize: 5e-6,
  },
];

export function findPreset(id: string): MaterialPreset | undefined {
  return PRESETS.find((p) => p.id === id);
}
