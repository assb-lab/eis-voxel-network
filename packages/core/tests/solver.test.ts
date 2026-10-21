import { describe, expect, test } from "vite-plus/test";
import {
  BULK,
  EPS0,
  GB,
  VOID,
  buildNetwork,
  currentMap,
  filled,
  generateGrains,
  logFrequencies,
  sampleImpedance,
  simulate,
  type ModelParams,
  type Structure,
} from "../src/index.ts";

const base: ModelParams = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-5,
  epsGb: 100,
  delta: 10e-9,
  epsVoid: 1,
  area: 1e-4,
  thickness: 500e-6,
  particleSize: 2e-6,
  cellsPerParticle: 1,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};

function rc(R: number, C: number, f: number): [number, number] {
  const x = 2 * Math.PI * f * R * C;
  const den = 1 + x * x;
  return [R / den, (-R * x) / den];
}

function expectClose(actual: number, expected: number, rel = 1e-9) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
    rel * Math.max(1e-30, Math.abs(expected)),
  );
}

const freqs = logFrequencies(1e9, 1e-2, 5);

describe("voxel network solver", () => {
  test("homogeneous bulk equals a single RC element with R = L/(σA), C = εA/L", () => {
    for (const [nx, ny] of [
      [6, 9],
      [11, 4],
    ]) {
      const z = sampleImpedance(buildNetwork(filled(nx, ny), base), base, freqs);
      const R = base.thickness / (base.sigmaBulk * base.area);
      const C = (EPS0 * base.epsBulk * base.area) / base.thickness;
      freqs.forEach((f, i) => {
        const [re, im] = rc(R, C, f);
        expectClose(z.re[i], re);
        expectClose(z.im[i], im);
      });
    }
  });

  test("a full GB layer in series reproduces two RC elements (brick layer limit)", () => {
    const nx = 5;
    const ny = 7;
    const s = filled(nx, ny);
    for (let x = 0; x < nx; x++) s.cells[3 * nx + x] = GB;
    const z = sampleImpedance(buildNetwork(s, base), base, freqs);
    const d = base.particleSize;
    const H = (ny - 1) * d + base.delta;
    const Lb = (base.thickness * (ny - 1) * d) / H;
    const Lg = (base.thickness * base.delta) / H;
    const Rb = Lb / (base.sigmaBulk * base.area);
    const Cb = (EPS0 * base.epsBulk * base.area) / Lb;
    const Rg = Lg / (base.sigmaGb * base.area);
    const Cg = (EPS0 * base.epsGb * base.area) / Lg;
    freqs.forEach((f, i) => {
      const [r1, i1] = rc(Rb, Cb, f);
      const [r2, i2] = rc(Rg, Cg, f);
      expectClose(z.re[i], r1 + r2, 1e-8);
      expectClose(z.im[i], i1 + i2, 1e-8);
    });
  });

  test("implicit particle boundaries (autoGb) add (ny − 1) δ-layers per column", () => {
    const nx = 4;
    const ny = 6;
    const p = { ...base, autoGb: true };
    const z = sampleImpedance(buildNetwork(filled(nx, ny), p), p, freqs);
    const Rb = base.thickness / (base.sigmaBulk * base.area);
    const Cb = (EPS0 * base.epsBulk * base.area) / base.thickness;
    const Lg = (base.thickness * (ny - 1) * base.delta) / (ny * base.particleSize);
    const Rg = Lg / (base.sigmaGb * base.area);
    const Cg = (EPS0 * base.epsGb * base.area) / Lg;
    freqs.forEach((f, i) => {
      const [r1, i1] = rc(Rb, Cb, f);
      const [r2, i2] = rc(Rg, Cg, f);
      expectClose(z.re[i], r1 + r2, 1e-8);
      expectClose(z.im[i], i1 + i2, 1e-8);
    });
  });

  test("a blocking void column removes its share of the DC conductance", () => {
    const nx = 8;
    const ny = 8;
    const s = filled(nx, ny);
    for (let y = 0; y < ny; y++) s.cells[y * nx + 2] = VOID;
    const z = sampleImpedance(buildNetwork(s, base), base, [1e-3]);
    const R = base.thickness / (base.sigmaBulk * base.area);
    expectClose(z.re[0], (R * nx) / (nx - 1), 1e-6);
  });

  test("voids at the electrode create a capacitive constriction contribution", () => {
    const nx = 10;
    const ny = 10;
    const dense = filled(nx, ny);
    const porous: Structure = filled(nx, ny);
    for (let x = 0; x < nx; x++) if (x % 2 === 0) porous.cells[x] = VOID;
    const f = [1e-2, 1e12];
    const zd = sampleImpedance(buildNetwork(dense, base), base, f);
    const zp = sampleImpedance(buildNetwork(porous, base), base, f);
    // DC: the half-blocked interface adds constriction resistance.
    expect(zp.re[0]).toBeGreaterThan(zd.re[0] * 1.05);
    // Far above the void relaxation the pores are dielectrically shorted.
    expect(zp.re[1] / zd.re[1]).toBeLessThan(1.5);
  });

  test("series resistance and CPE are added to the sample impedance", () => {
    const s = filled(3, 3);
    const p = { ...base, rs: 12, cpeQ: 1e-6, cpeN: 0.9 };
    const f = 10;
    const z = simulate(s, p, [f]);
    const zs = sampleImpedance(buildNetwork(s, p), p, [f]);
    const w = 2 * Math.PI * f;
    const mag = 1 / (p.cpeQ * Math.pow(w, p.cpeN));
    expectClose(z.re[0], zs.re[0] + 12 + mag * Math.cos((-Math.PI / 2) * 0.9));
    expectClose(z.im[0], zs.im[0] + mag * Math.sin((-Math.PI / 2) * 0.9));
  });

  test("current map highlights the percolating path around voids", () => {
    const nx = 6;
    const ny = 6;
    const s = filled(nx, ny);
    for (let y = 0; y < ny; y++) for (let x = 0; x < 3; x++) s.cells[y * nx + x] = VOID;
    const m = currentMap(s, base, 1);
    expect(Math.max(...m)).toBeCloseTo(1);
    expect(m[3 * nx + 4]).toBeGreaterThan(10 * m[3 * nx + 1]);
  });

  test("generated grains contain bulk, GB lines and the requested void fraction", () => {
    const s = generateGrains({
      nx: 20,
      ny: 20,
      grain: 3,
      gbLines: true,
      gbMode: "cells",
      voidFraction: 0.1,
      voidCluster: 3,
      seed: 1,
    });
    const counts = [0, 0, 0];
    for (const c of s.cells) counts[c]++;
    expect(counts[BULK]).toBeGreaterThan(0);
    expect(counts[GB]).toBeGreaterThan(0);
    expect(counts[VOID]).toBe(40);
  });
});

describe("macroscopic metrics", () => {
  test("dense bulk: σ_total equals σ_bulk and R_GB vanishes", async () => {
    const { macroscopic } = await import("../src/metrics.ts");
    const m = macroscopic(filled(6, 6), base);
    expect(m.sigmaTotal / base.sigmaBulk).toBeCloseTo(1, 6);
    expect(m.rGb / m.rTotal).toBeLessThan(1e-6);
    expect(m.voidFraction).toBe(0);
  });
});

describe("apparent bulk resistance", () => {
  test("GB lines do not short-circuit the bulk", async () => {
    const { macroscopic } = await import("../src/metrics.ts");
    const s = generateGrains({
      nx: 16,
      ny: 16,
      grain: 3,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    const p = { ...base, cellsPerParticle: 3 };
    const m = macroscopic(s, p);
    const rB = p.thickness / (p.sigmaBulk * p.area);
    // GB lines take part of the drawn area, so R_bulk is somewhat above L/(σA) but same order.
    expect(m.rBulk / rB).toBeGreaterThan(0.9);
    expect(m.rBulk / rB).toBeLessThan(2);
    expect(m.rGb).toBeGreaterThan(0);
  });
});

describe("blocking void layers", () => {
  // Plane layers in series: Z = Σ (fraction · L) / [A (σ + iωε₀ε)], wherever the layers sit.
  const f = [1e-3, 1, 1e3, 1e6, 1e9];
  const layered = (nx: number, ny: number, rows: number[]): Structure => {
    const s = filled(nx, ny);
    for (const r of rows) for (let x = 0; x < nx; x++) s.cells[r * nx + x] = VOID;
    return s;
  };
  const analytic = (ny: number, voids: number, freq: number): [number, number] => {
    const w = 2 * Math.PI * freq;
    const kb = ((ny - voids) / ny) * (base.thickness / base.area);
    const kv = (voids / ny) * (base.thickness / base.area);
    const s = base.sigmaBulk;
    const b = w * EPS0 * base.epsBulk;
    return [
      (kb * s) / (s * s + b * b),
      (-kb * b) / (s * s + b * b) - kv / (w * EPS0 * base.epsVoid),
    ];
  };

  test.each([[[0]], [[4]], [[8]], [[2, 6]], [[0, 8]]])(
    "void rows %j: Z′ and Z″ match the layered solution down to 1 mHz",
    (rows) => {
      const z = sampleImpedance(buildNetwork(layered(5, 9, rows), base), base, f);
      for (let i = 0; i < f.length; i++) {
        const [re, im] = analytic(9, rows.length, f[i]);
        expectClose(z.re[i], re, 1e-6);
        expectClose(z.im[i], im, 1e-6);
      }
    },
  );

  test("the real part does not depend on where the blocking layer sits", () => {
    const re = [0, 4, 8].map(
      (r) => sampleImpedance(buildNetwork(layered(5, 9, [r]), base), base, [1]).re[0],
    );
    expectClose(re[1], re[0], 1e-8);
    expectClose(re[2], re[0], 1e-8);
  });
});
