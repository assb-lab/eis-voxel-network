import { describe, expect, test } from "vite-plus/test";
import {
  PARAM_KEYS,
  computeDrt,
  derive,
  fitImpedance,
  gaussian,
  generateGrains,
  logFrequencies,
  parseImpedance,
  rng,
  simulate,
  toModelParams,
  type ParamSpecs,
} from "../src/index.ts";

const truth = {
  sigmaBulk: 0.046,
  epsBulk: 150,
  sigmaGb: 4.6e-5,
  epsGb: 150,
  delta: 10e-9,
  epsVoid: 1,
  area: 0.785e-4,
  thickness: 800e-6,
  particleSize: 4e-6,
  rs: 2,
  cpeQ: 2e-6,
  cpeN: 0.85,
};
const opts = { cellsPerParticle: 3, autoGb: false, useCpe: true };
const structure = generateGrains({
  nx: 16,
  ny: 16,
  grain: 3,
  gbLines: true,
  voidFraction: 0.06,
  voidCluster: 2,
  seed: 7,
});

function specsFrom(values: typeof truth, fitKeys: string[]): ParamSpecs {
  const s = {} as ParamSpecs;
  for (const k of PARAM_KEYS) {
    const v = values[k];
    s[k] = {
      value: v,
      fit: fitKeys.includes(k),
      min: k === "rs" ? 0 : k === "cpeN" ? 0.5 : v / 1e3,
      max: k === "rs" ? 1e3 : k === "cpeN" ? 1 : v * 1e3,
    };
  }
  return s;
}

describe("fitting", () => {
  test("recovers bulk / GB conductivity and permittivity from noisy synthetic data", () => {
    const f = logFrequencies(7e6, 0.1, 8);
    const z = simulate(structure, toModelParams(truth, opts), f);
    const rand = rng(3);
    const re = Array.from(z.re, (v, i) => v + 0.003 * Math.hypot(v, z.im[i]) * gaussian(rand));
    const im = Array.from(z.im, (v, i) => v + 0.003 * Math.hypot(z.re[i], v) * gaussian(rand));
    const start = {
      ...truth,
      sigmaBulk: truth.sigmaBulk * 2.5,
      epsBulk: truth.epsBulk * 0.4,
      sigmaGb: truth.sigmaGb * 0.3,
      epsGb: truth.epsGb * 3,
      cpeQ: truth.cpeQ * 3,
      cpeN: 0.75,
    };
    const res = fitImpedance(
      structure,
      specsFrom(start, ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "cpeQ", "cpeN"]),
      opts,
      { freq: f, re, im },
      { weighting: "modulus", fMin: 0, fMax: Infinity, maxIterations: 100 },
    );
    for (const k of ["sigmaBulk", "sigmaGb", "epsGb", "cpeQ"] as const)
      expect(Math.abs(res.values[k] / truth[k] - 1)).toBeLessThan(0.03);
    expect(Math.abs(res.values.epsBulk / truth.epsBulk - 1)).toBeLessThan(0.1);
    expect(Math.abs(res.values.cpeN - truth.cpeN)).toBeLessThan(0.01);
    expect(res.stdErr.sigmaBulk).toBeGreaterThan(0);
    expect(res.chi2).toBeLessThan(1e-4);
  });

  test("respects bounds and fixed parameters", () => {
    const f = logFrequencies(1e6, 1, 5);
    const z = simulate(structure, toModelParams(truth, opts), f);
    const specs = specsFrom({ ...truth, sigmaBulk: truth.sigmaBulk / 2 }, ["sigmaBulk"]);
    specs.sigmaBulk.max = truth.sigmaBulk * 0.8;
    const res = fitImpedance(
      structure,
      specs,
      opts,
      { freq: f, re: z.re, im: z.im },
      {
        weighting: "unit",
        fMin: 0,
        fMax: Infinity,
        maxIterations: 50,
      },
    );
    expect(res.values.sigmaBulk).toBeLessThanOrEqual(truth.sigmaBulk * 0.8 * (1 + 1e-9));
    expect(res.values.epsGb).toBe(truth.epsGb);
  });
});

describe("DRT", () => {
  test("a single RC element gives one peak at τ = RC with area R", () => {
    const R = 1000;
    const C = 1e-9;
    const f = logFrequencies(1e8, 1, 10);
    const re: number[] = [];
    const im: number[] = [];
    for (const fi of f) {
      const x = 2 * Math.PI * fi * R * C;
      re.push(10 + R / (1 + x * x));
      im.push((-R * x) / (1 + x * x));
    }
    const d = computeDrt(f, re, im, { lambda: 1e-4, seriesCapacitor: false });
    let k = 0;
    for (let i = 1; i < d.gamma.length; i++) if (d.gamma[i] > d.gamma[k]) k = i;
    expect(Math.abs(Math.log10(d.tau[k] / (R * C)))).toBeLessThan(0.15);
    const dln = Math.log(d.tau[1] / d.tau[0]);
    const area = d.gamma.reduce((s, g) => s + g * dln, 0);
    expect(Math.abs(area / R - 1)).toBeLessThan(0.03);
    expect(Math.abs(d.rInf - 10)).toBeLessThan(5);
  });

  test("a series capacitor is separated from the relaxation", () => {
    const R = 500;
    const C = 1e-8;
    const Cs = 1e-6;
    const f = logFrequencies(1e7, 0.1, 10);
    const re: number[] = [];
    const im: number[] = [];
    for (const fi of f) {
      const w = 2 * Math.PI * fi;
      const x = w * R * C;
      re.push(R / (1 + x * x));
      im.push((-R * x) / (1 + x * x) - 1 / (w * Cs));
    }
    const d = computeDrt(f, re, im, { lambda: 1e-4, seriesCapacitor: true });
    expect(Math.abs(d.cSeries / Cs - 1)).toBeLessThan(0.05);
  });
});

describe("parsing", () => {
  test("detects BioLogic-style headers with −Im(Z)", () => {
    const txt = [
      "EC-Lab ASCII FILE",
      "Nb header lines : 3",
      "freq/Hz\tRe(Z)/Ohm\t-Im(Z)/Ohm\t|Z|/Ohm",
      "1000\t10\t5\t11.2",
      "100\t20\t8\t21.5",
      "10\t30\t2\t30.1",
    ].join("\n");
    const p = parseImpedance(txt);
    expect(p.freq).toEqual([1000, 100, 10]);
    expect(p.im).toEqual([-5, -8, -2]);
    expect(p.flippedImag).toBe(true);
  });

  test("falls back to the first three columns and sorts by frequency", () => {
    const p = parseImpedance("1,1,-1\n100,3,-3\n10,2,-2\n");
    expect(p.freq).toEqual([100, 10, 1]);
    expect(p.re).toEqual([3, 2, 1]);
    expect(p.flippedImag).toBe(false);
  });
});

describe("derived quantities", () => {
  test("capacitance and permittivity of an ideal capacitor", () => {
    const C = 1e-9;
    const f = [1e3, 1e5];
    const re = [0, 0];
    const im = f.map((fi) => -1 / (2 * Math.PI * fi * C));
    const d = derive(f, re, im, 1e-4, 1e-3);
    expect(d.cRe[0]).toBeCloseTo(C, 15);
    expect(d.phase[1]).toBeCloseTo(-90);
    expect(d.epsRe[0]).toBeCloseTo((C * 1e-3) / (8.8541878128e-12 * 1e-4), 6);
    // An ideal capacitor has no real conductivity; a resistor has σ′ = L / (R A).
    expect(d.sigmaRe[0]).toBeCloseTo(0, 12);
    expect(derive([1], [100], [0], 1e-4, 1e-3).sigmaRe[0]).toBeCloseTo(1e-3 / (100 * 1e-4), 12);
  });
});
