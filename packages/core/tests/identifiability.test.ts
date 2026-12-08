import { describe, expect, test } from "vite-plus/test";
import {
  EPS0,
  GB,
  PARAM_KEYS,
  areaSpecificGb,
  emptyEdges,
  fitImpedance,
  filled,
  gaussian,
  generateGrains,
  logFrequencies,
  rng,
  simulate,
  structuralDegeneracies,
  toModelParams,
  type ParamKey,
  type ParamSpecs,
} from "../src/index.ts";
import { symmetricEigen } from "../src/linalg.ts";
import { combinationVariance, linearizedCovariance } from "../src/identifiability.ts";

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
const f = logFrequencies(7e6, 0.1, 6);
const z = simulate(structure, toModelParams(truth, opts), f);
const rand = rng(3);
const data = {
  freq: f,
  re: Array.from(z.re, (v, i) => v + 0.003 * Math.hypot(v, z.im[i]) * gaussian(rand)),
  im: Array.from(z.im, (v, i) => v + 0.003 * Math.hypot(z.re[i], v) * gaussian(rand)),
};
const settings = { weighting: "modulus" as const, fMin: 0, fMax: Infinity, maxIterations: 100 };

function specsFrom(values: Record<ParamKey, number>, fitKeys: ParamKey[]): ParamSpecs {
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

describe("symmetric eigen-decomposition", () => {
  test("reconstructs the matrix from descending eigenpairs", () => {
    const A = [
      [4, 1, 0.5],
      [1, 3, 0.2],
      [0.5, 0.2, 1],
    ];
    const { values, vectors } = symmetricEigen(A);
    expect(values[0]).toBeGreaterThanOrEqual(values[1]);
    expect(values[1]).toBeGreaterThanOrEqual(values[2]);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const sum = values.reduce((s, lam, k) => s + lam * vectors[k][i] * vectors[k][j], 0);
        expect(sum).toBeCloseTo(A[i][j], 12);
      }
  });
});

describe("structural degeneracies", () => {
  test("flags invariant groups only when all of their parameters are free", () => {
    const ids = (free: ParamKey[]) => structuralDegeneracies(free, structure).map((g) => g.id);
    expect(ids(["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "rs", "cpeQ", "cpeN"])).toEqual([]);
    expect(ids(["delta", "sigmaGb", "epsGb"])).toEqual(["gbScale"]);
    expect(ids(["particleSize", "delta"])).toEqual(["voxelScale"]);
    expect(ids(["particleSize", "sigmaGb", "epsGb"])).toEqual(["gbGeometry"]);
    expect(ids(["area", "thickness", "sigmaBulk"])).toEqual(["sampleScale"]);
  });

  test("legacy GB voxels break the δ invariances", () => {
    const legacy = { ...structure, cells: Uint8Array.from(structure.cells) };
    legacy.cells[0] = GB;
    const ids = structuralDegeneracies(["delta", "sigmaGb", "epsGb", "particleSize"], legacy).map(
      (g) => g.id,
    );
    expect(ids).toEqual(["voxelScale"]);
  });

  test("open cracks break the D_p invariances but keep (δ, σ_GB, ε_GB) and (L, A)", () => {
    const cracks = emptyEdges(structure.nx, structure.ny);
    cracks.v.fill(1, 0, structure.nx);
    const cracked = { ...structure, cracks };
    const all: ParamKey[] = ["delta", "sigmaGb", "epsGb", "particleSize", "area", "thickness"];
    const ids = (crack?: { width: number; eps: number; sigma: number }) =>
      structuralDegeneracies(all, cracked, { crack }).map((g) => g.id);
    expect(ids()).toEqual(["gbScale", "sampleScale"]);
    // Width 0 is the no-crack limit.
    expect(ids({ width: 0, eps: 1, sigma: 0 })).toEqual([
      "gbScale",
      "gbGeometry",
      "voxelScale",
      "sampleScale",
    ]);
    const crack = { width: 1e-6, eps: 5, sigma: 1e-3 };
    const z = (v: typeof truth) => simulate(cracked, toModelParams(v, { ...opts, crack }), f);
    const a = z(truth);
    const voxel = z({ ...truth, particleSize: truth.particleSize * 3, delta: truth.delta * 3 });
    const gb = z({
      ...truth,
      delta: truth.delta * 7,
      sigmaGb: truth.sigmaGb * 7,
      epsGb: truth.epsGb * 7,
    });
    const sample = z({ ...truth, area: truth.area * 2, thickness: truth.thickness * 2 });
    const changed = f.some((_, i) => Math.abs(voxel.re[i] / a.re[i] - 1) > 1e-3);
    expect(changed).toBe(true);
    for (let i = 0; i < f.length; i++) {
      expect(gb.re[i] / a.re[i]).toBeCloseTo(1, 10);
      expect(sample.re[i] / a.re[i]).toBeCloseTo(1, 10);
    }
  });

  test("the invariances are exact for face boundaries", () => {
    const a = simulate(structure, toModelParams(truth, opts), f);
    const scaled = {
      ...truth,
      delta: truth.delta * 7,
      sigmaGb: truth.sigmaGb * 7,
      epsGb: truth.epsGb * 7,
    };
    const b = simulate(structure, toModelParams(scaled, opts), f);
    for (let i = 0; i < f.length; i++) expect(b.re[i] / a.re[i]).toBeCloseTo(1, 10);
  });
});

describe("fit identifiability", () => {
  test.each([1, 100, 1e6])("rank-one uncertainty is independent of column scale (%s)", (a) => {
    const lc = linearizedCovariance(
      [
        [1, a],
        [a, a * a],
      ],
      ["sigmaGb", "epsGb"],
    );
    expect(lc.diagnostics.degenerate).toEqual([["sigmaGb", "epsGb"]]);
    expect(combinationVariance(lc, [1, 0])).toBeNaN();
    expect(combinationVariance(lc, [0, 1])).toBeNaN();
    expect(combinationVariance(lc, [1, a])).toBeCloseTo(1, 10);
  });

  test("independent null spaces keep their groups under different units", () => {
    const lc = linearizedCovariance(
      [
        [1, 100, 0, 0],
        [100, 10000, 0, 0],
        [0, 0, 9, 0],
        [0, 0, 0, 0],
      ],
      ["sigmaGb", "epsGb", "sigmaBulk", "epsVoid"],
    );
    expect(lc.diagnostics.degenerate).toEqual([["sigmaGb", "epsGb"], ["epsVoid"]]);
    expect(combinationVariance(lc, [0, 0, 1, 0])).toBeCloseTo(1 / 9, 12);
    expect(combinationVariance(lc, [0, 0, 0, 1])).toBeNaN();
  });

  test("estimability does not depend on the basis of a multidimensional null space", () => {
    const lc = linearizedCovariance(
      [
        [1, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      ["sigmaBulk", "rs", "epsVoid"],
    );
    const rotated = {
      ...lc,
      nulls: [
        [0, Math.SQRT1_2, Math.SQRT1_2],
        [0, -Math.SQRT1_2, Math.SQRT1_2],
      ],
    };
    for (const c of [lc, rotated]) {
      expect(c.rank).toBe(1);
      expect(combinationVariance(c, [1, 0, 0])).toBe(1);
      expect(combinationVariance(c, [0, 1, 0])).toBeNaN();
      expect(combinationVariance(c, [0, 1, -1])).toBeNaN();
    }
  });

  test("a low-frequency Rs/bulk tradeoff leaves both parameters undetermined", () => {
    const v = { ...truth, sigmaBulk: 0.05, epsBulk: 100, area: 1e-4, thickness: 5e-4, rs: 10 };
    const o = { ...opts, autoGb: false, useCpe: false };
    const s = filled(3, 3);
    const freq = [0.001, 0.01, 0.1, 1];
    const z = simulate(s, toModelParams(v, o), freq);
    const res = fitImpedance(
      s,
      specsFrom(v, ["sigmaBulk", "rs"]),
      o,
      {
        freq,
        re: Array.from(z.re, (r, i) => r + (i % 2 ? -0.001 : 0.001)),
        im: z.im,
      },
      { ...settings, weighting: "unit" },
    );
    expect(res.identifiability!.condition).toBe(Infinity);
    expect(res.identifiability!.degenerate).toEqual([["sigmaBulk", "rs"]]);
    expect(res.stdErr.sigmaBulk).toBeNaN();
    expect(res.stdErr.rs).toBeNaN();
    const predicted = simulate(s, toModelParams(res.values, o), freq);
    const cost = freq.reduce(
      (sum, _, i) =>
        sum +
        (predicted.re[i] - (z.re[i] + (i % 2 ? -0.001 : 0.001))) ** 2 +
        (predicted.im[i] - z.im[i]) ** 2,
      0,
    );
    // Eight residuals minus one identifiable direction, rather than two free variables.
    expect(res.chi2).toBeCloseTo(cost / 7, 15);
  });

  test("a well-posed fit reports no degeneracy and finite errors", () => {
    const keys: ParamKey[] = ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "cpeQ", "cpeN"];
    const res = fitImpedance(structure, specsFrom(truth, keys), opts, data, settings);
    expect(res.identifiability?.degenerate).toEqual([]);
    expect(res.identifiability?.condition).toBeLessThan(1e4);
    for (const k of keys) expect(res.stdErr[k]).toBeGreaterThan(0);
    const { rGbA, cGbA } = res.gbAreal!;
    expect(rGbA.value / (truth.delta / truth.sigmaGb)).toBeCloseTo(1, 1);
    expect(rGbA.err).toBeGreaterThan(0);
    expect(cGbA.err).toBeGreaterThan(0);
  });

  test("δ, σ_GB and ε_GB fitted together: flagged, but δ/σ_GB and ε₀ε_GB/δ agree", () => {
    const keys: ParamKey[] = ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "delta", "cpeQ", "cpeN"];
    const fits = [1, 10].map((a) =>
      fitImpedance(
        structure,
        specsFrom(
          {
            ...truth,
            delta: truth.delta * a,
            sigmaGb: truth.sigmaGb * a * 2,
            epsGb: truth.epsGb * a,
          },
          keys,
        ),
        opts,
        data,
        settings,
      ),
    );
    // Different δ, same spectrum.
    expect(fits[1].values.delta / fits[0].values.delta).toBeGreaterThan(3);
    const exact = areaSpecificGb(truth);
    for (const res of fits) {
      const groups = res.identifiability!.degenerate;
      expect(groups).toHaveLength(1);
      expect([...groups[0]].sort()).toEqual(["delta", "epsGb", "sigmaGb"]);
      for (const k of ["delta", "sigmaGb", "epsGb"] as const) expect(res.stdErr[k]).toBeNaN();
      expect(res.stdErr.sigmaBulk).toBeGreaterThan(0);
      expect(res.gbAreal!.rGbA.value / exact.rGbA).toBeCloseTo(1, 1);
      expect(res.gbAreal!.cGbA.value / exact.cGbA).toBeCloseTo(1, 1);
      expect(res.gbAreal!.rGbA.err).toBeGreaterThan(0);
      expect(res.gbAreal!.cGbA.err).toBeGreaterThan(0);
    }
    expect(fits[1].gbAreal!.rGbA.value / fits[0].gbAreal!.rGbA.value).toBeCloseTo(1, 3);
    expect(fits[1].gbAreal!.cGbA.value / fits[0].gbAreal!.cGbA.value).toBeCloseTo(1, 3);
  });

  test("A and L fitted together are flagged", () => {
    const res = fitImpedance(
      structure,
      specsFrom(truth, ["sigmaBulk", "area", "thickness"]),
      opts,
      data,
      settings,
    );
    expect(res.identifiability!.degenerate.map((g) => [...g].sort())).toEqual([
      ["area", "thickness"],
    ]);
    expect(res.stdErr.area).toBeNaN();
    expect(res.stdErr.thickness).toBeNaN();
    // Only L/A is undetermined; σ_bulk is still resolved.
    expect(res.stdErr.sigmaBulk).toBeGreaterThan(0);
  });

  test("two invariances at once give one merged set", () => {
    const res = fitImpedance(
      structure,
      specsFrom(truth, ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb", "delta", "particleSize"]),
      opts,
      data,
      settings,
    );
    expect(res.identifiability!.degenerate.map((g) => [...g].sort())).toEqual([
      ["delta", "epsGb", "particleSize", "sigmaGb"],
    ]);
    // Scaling D_p and δ together changes δ/σ_GB and ε₀ε_GB/δ, so neither is determined.
    expect(res.gbAreal!.rGbA.err).toBeNaN();
    expect(res.gbAreal!.cGbA.err).toBeNaN();
  });

  test("areaSpecificGb uses δ/σ_GB and ε₀ε_GB/δ", () => {
    const { rGbA, cGbA } = areaSpecificGb({ delta: 1e-8, sigmaGb: 1e-4, epsGb: 150 });
    expect(rGbA).toBeCloseTo(1e-4, 15);
    expect(cGbA / ((EPS0 * 150) / 1e-8)).toBeCloseTo(1, 12);
  });
});
