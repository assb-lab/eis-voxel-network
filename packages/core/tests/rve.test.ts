import { expect, test } from "vite-plus/test";
import {
  VOID,
  cropStructure,
  edgesOf,
  filled,
  generateGrains,
  hIndex,
  rveCheck,
  vIndex,
  emptyEdges,
  macroscopic,
  type ModelParams,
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
  particleSize: 6e-6,
  cellsPerParticle: 3,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};

test("cropping keeps cells and the boundaries inside the window", () => {
  const s = generateGrains({
    nx: 10,
    ny: 8,
    grain: 3,
    gbLines: true,
    voidFraction: 0.1,
    voidCluster: 2,
    seed: 3,
  });
  const c = cropStructure(s, 3, 2, 5, 4);
  const e = edgesOf(s);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 5; x++) {
      expect(c.cells[y * 5 + x]).toBe(s.cells[(y + 2) * 10 + x + 3]);
      if (x < 4) expect(c.edges!.h[hIndex(5, x, y)]).toBe(e.h[hIndex(10, x + 3, y + 2)]);
      if (y < 3) expect(c.edges!.v[vIndex(5, x, y)]).toBe(e.v[vIndex(10, x + 3, y + 2)]);
    }
});

test("a uniform bulk grid is converged", () => {
  const r = rveCheck(filled(8, 8), p);
  expect(r.windows).toHaveLength(5);
  for (const q of r.summary.filter((x) => x.quantity !== "sigmaGbApparent")) {
    expect(Math.abs(q.change)).toBeLessThan(1e-9);
    expect(q.spread).toBeLessThan(1e-9);
  }
  // No grain boundaries: the apparent σ_GB is not applicable.
  expect(r.summary.find((x) => x.quantity === "sigmaGbApparent")!.verdict).toBe("na");
  expect(r.verdict).toBe("ok");
});

test("finite regular grains are not converged; the end correction converges them", () => {
  const auto = { ...p, autoGb: true };
  // 12 rows = 4 grains (3 internal boundaries); a quadrant has 2 grains (1 boundary).
  const finite = rveCheck(filled(12, 12), auto);
  const gb = finite.summary.find((q) => q.quantity === "sigmaGbApparent")!;
  // σ_GB ∝ 1/R_GB with R_GB ∝ (N−1)/N: 1/2 for a quadrant, 3/4 for the whole grid.
  expect(gb.change).toBeCloseTo(0.75 / 0.5 - 1, 6);
  expect(gb.verdict).toBe("poor");
  const corrected = rveCheck(filled(12, 12), { ...auto, endCorrection: true });
  for (const q of corrected.summary) expect(Math.abs(q.change)).toBeLessThan(1e-6);
  expect(corrected.verdict).toBe("ok");
});

test("a quadrant that does not conduct flags percolation", () => {
  const s = filled(8, 8);
  for (let x = 0; x < 4; x++) s.cells[2 * 8 + x] = VOID;
  const r = rveCheck(s, p);
  expect(r.windows[0].connected).toBe(true);
  expect(r.windows.find((w) => w.id === "topLeft")!.connected).toBe(false);
  expect(r.percolation).toBe(true);
  expect(r.verdict).toBe("poor");
});

test("contact masks are cropped with their columns", () => {
  const s = filled(8, 8);
  const mask = [0, 0, 0, 0, 1, 1, 1, 1];
  const r = rveCheck(s, {
    ...p,
    electrodes: {
      top: { mask, gap: 1e-7, eps: 1 },
      bottom: { mask: Array(8).fill(1), gap: 1e-7, eps: 1 },
    },
  });
  expect(r.windows.find((w) => w.id === "topLeft")!.connected).toBe(false);
  expect(r.windows.find((w) => w.id === "topRight")!.connected).toBe(true);
});

test("quadrants retain the original automatic grain-boundary positions", () => {
  const s = filled(8, 10);
  s.cells[7 * 8 + 6] = VOID;
  const explicit = { ...s, edges: emptyEdges(s.nx, s.ny) };
  // Materialize the original k=3 lattice as an independent reference.
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      if (s.cells[y * s.nx + x] !== 0) continue;
      if (x + 1 < s.nx && (x + 1) % 3 === 0 && s.cells[y * s.nx + x + 1] === 0)
        explicit.edges.h[hIndex(s.nx, x, y)] = 1;
      if (y + 1 < s.ny && (y + 1) % 3 === 0 && s.cells[(y + 1) * s.nx + x] === 0)
        explicit.edges.v[vIndex(s.nx, x, y)] = 1;
    }
  const actual = rveCheck(s, { ...p, autoGb: true });
  const reference = rveCheck(explicit, p);
  actual.windows.forEach((w, i) => {
    expect(w.metrics.rTotal).toBeCloseTo(reference.windows[i].metrics.rTotal, 8);
    expect(w.metrics.gbInterfaceFraction).toBe(reference.windows[i].metrics.gbInterfaceFraction);
  });
  // A lower-right crop starts at (4,5), not at the lattice origin.
  expect(reference.windows[4].metrics).toEqual(macroscopic(cropStructure(explicit, 4, 5, 4, 5), p));
});
