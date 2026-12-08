import { describe, expect, test } from "vite-plus/test";
import {
  EPS0,
  GB,
  buildNetwork,
  convertGbCells,
  crackStats,
  cropStructure,
  emptyEdges,
  filled,
  hasDcPath,
  hIndex,
  macroscopic,
  resize,
  sampleImpedance,
  vIndex,
  withVoidBoundaries,
  type CrackProps,
  type ModelParams,
  type Structure,
} from "../src/index.ts";

const p: ModelParams = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-4,
  epsGb: 100,
  delta: 1e-8,
  epsVoid: 1,
  area: 1e-4,
  thickness: 5e-4,
  particleSize: 2e-6,
  cellsPerParticle: 1,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};
const f = [1e-2, 1, 1e3, 1e6, 1e9];
const d = p.particleSize;

/** A grid with a crack across every face between row y and y + 1 (perpendicular to the current). */
function layer(nx: number, ny: number, y: number, gb = false): Structure {
  const s = filled(nx, ny);
  const cracks = emptyEdges(nx, ny);
  const edges = emptyEdges(nx, ny);
  for (let x = 0; x < nx; x++) {
    cracks.v[vIndex(nx, x, y)] = 1;
    if (gb) edges.v[vIndex(nx, x, y)] = 1;
  }
  return { ...s, cracks, edges };
}

type C = [number, number];
const div = (a: C, b: C): C => {
  const m = b[0] ** 2 + b[1] ** 2;
  return [(a[0] * b[0] + a[1] * b[1]) / m, (a[1] * b[0] - a[0] * b[1]) / m];
};
/** Impedance L/(A(σ + jωε₀ε)) of a plane layer. */
const plane = (L: number, sigma: number, eps: number, freq: number): C =>
  div([L / p.area, 0], [sigma, 2 * Math.PI * freq * EPS0 * eps]);

function expectZ(z: { re: Float64Array; im: Float64Array }, want: (f: number) => C, tol = 1e-8) {
  f.forEach((freq, i) => {
    const [re, im] = want(freq);
    expect(Math.abs(z.re[i] - re)).toBeLessThanOrEqual(tol * Math.hypot(re, im));
    expect(Math.abs(z.im[i] - im)).toBeLessThanOrEqual(tol * Math.hypot(re, im));
  });
}

describe("crack faces", () => {
  const crack: CrackProps = { width: 2e-7, eps: 5, sigma: 1e-5 };

  test("a crack across the grid adds a plane layer in series (repeated L/H times)", () => {
    const s = layer(4, 6, 2);
    const z = sampleImpedance(buildNetwork(s, p), { ...p, crack }, f);
    // The grid is a representative volume: the crack layer recurs in every one of the L/H copies.
    const H = s.ny * d;
    expectZ(z, (freq) => {
      const bulk = plane(p.thickness, p.sigmaBulk, p.epsBulk, freq);
      const gap = plane((crack.width * p.thickness) / H, crack.sigma, crack.eps, freq);
      return [bulk[0] + gap[0], bulk[1] + gap[1]];
    });
  });

  test("on a grain boundary the crack is in series with the GB element", () => {
    const s = layer(4, 6, 2, true);
    const z = sampleImpedance(buildNetwork(s, p), { ...p, crack }, f);
    const H = s.ny * d;
    expectZ(z, (freq) => {
      const parts = [
        plane(p.thickness, p.sigmaBulk, p.epsBulk, freq),
        plane((p.delta * p.thickness) / H, p.sigmaGb, p.epsGb, freq),
        plane((crack.width * p.thickness) / H, crack.sigma, crack.eps, freq),
      ];
      return [parts.reduce((a, b) => a + b[0], 0), parts.reduce((a, b) => a + b[1], 0)];
    });
  });

  test("width 0 is the no-crack limit", () => {
    const s = layer(4, 6, 2);
    const a = sampleImpedance(buildNetwork(s, p), { ...p, crack: { ...crack, width: 0 } }, f);
    const b = sampleImpedance(buildNetwork(filled(4, 6), p), p, f);
    f.forEach((_, i) => {
      expect(a.re[i] / b.re[i]).toBeCloseTo(1, 12);
      expect(a.im[i] / b.im[i]).toBeCloseTo(1, 12);
    });
  });

  test("an empty crack across the grid cuts the DC path; a partial one forces a detour", () => {
    const empty = { ...crack, sigma: 0 };
    const full = layer(6, 6, 2);
    expect(hasDcPath(buildNetwork(full, p), { ...p, crack: empty })).toBe(false);
    expect(macroscopic(full, { ...p, crack: empty }).rTotal).toBe(Infinity);
    // Still a capacitor at high frequency.
    const hf = sampleImpedance(buildNetwork(full, p), { ...p, crack: empty }, [1e6]);
    expect(Number.isFinite(hf.re[0]) && Number.isFinite(hf.im[0])).toBe(true);

    const partial = layer(6, 6, 2);
    for (let x = 3; x < 6; x++) partial.cracks!.v[vIndex(6, x, 2)] = 0;
    const r0 = macroscopic(filled(6, 6), p).rTotal;
    const r = macroscopic(partial, { ...p, crack: empty }).rTotal;
    expect(r).toBeGreaterThan(r0 * 1.05);
    expect(Number.isFinite(r)).toBe(true);
  });

  test("cracks parallel to the current change nothing in a uniform grid; perpendicular ones do", () => {
    const s = filled(6, 6);
    const parallel = { ...s, cracks: emptyEdges(6, 6) };
    for (let y = 0; y < 6; y++) parallel.cracks.h[hIndex(6, 2, y)] = 1;
    const empty = { ...crack, sigma: 0 };
    const z0 = sampleImpedance(buildNetwork(s, p), p, f);
    const zp = sampleImpedance(buildNetwork(parallel, p), { ...p, crack: empty }, f);
    f.forEach((_, i) => {
      expect(zp.re[i] / z0.re[i]).toBeCloseTo(1, 9);
      expect(zp.im[i] / z0.im[i]).toBeCloseTo(1, 9);
    });
    const perpendicular = layer(6, 6, 2);
    for (let x = 3; x < 6; x++) perpendicular.cracks!.v[vIndex(6, x, 2)] = 0;
    const zq = sampleImpedance(buildNetwork(perpendicular, p), { ...p, crack: empty }, [1]);
    expect(zq.re[0]).toBeGreaterThan(z0.re[1] * 1.05);
  });

  test("the apparent bulk resistance keeps the crack (only grain boundaries are removed)", () => {
    const s = layer(4, 6, 2);
    const m = macroscopic(s, { ...p, crack });
    expect(m.rGb).toBeLessThan(1e-9 * m.rTotal);
    expect(m.rBulk).toBeGreaterThan(macroscopic(filled(4, 6), p).rBulk);
  });
});

describe("crack bookkeeping", () => {
  test("statistics: perpendicular, parallel and projected blocking", () => {
    const s = layer(4, 6, 2);
    for (let x = 2; x < 4; x++) s.cracks!.v[vIndex(4, x, 2)] = 0;
    s.cracks!.v[vIndex(4, 0, 4)] = 1;
    s.cracks!.h[hIndex(4, 1, 0)] = 1;
    expect(crackStats(s)).toEqual({
      faces: 4,
      perpendicular: 3,
      parallel: 1,
      projectedBlocking: 0.5,
    });
    expect(crackStats(filled(3, 3)).faces).toBe(0);
  });

  test("structure operations keep the cracks", () => {
    const s = layer(4, 6, 2);
    s.cells[0] = 2; // a void, for the void-boundary rule
    expect(withVoidBoundaries(s).cracks).toBe(s.cracks);
    expect(crackStats(resize(s, 6, 8)).perpendicular).toBe(4);
    expect(crackStats(cropStructure(s, 0, 0, 2, 4)).perpendicular).toBe(2);
    const legacy = { ...s, cells: Uint8Array.from(s.cells) };
    legacy.cells[5] = GB;
    expect(crackStats(convertGbCells(legacy)).perpendicular).toBe(4);
  });
});
