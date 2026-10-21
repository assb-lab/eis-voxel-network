import { expect, test } from "vite-plus/test";
import {
  EPS0,
  describeModel,
  filled,
  generateGrains,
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

test("grid size, copies in series / parallel and the sample factor", () => {
  const m = describeModel(filled(6, 12), p);
  expect(m.d).toBeCloseTo(2e-6, 15);
  expect(m.width).toBeCloseTo(12e-6, 15);
  expect(m.height).toBeCloseTo(24e-6, 15);
  expect(m.series).toBeCloseTo(p.thickness / 24e-6, 9);
  expect(m.parallel).toBeCloseTo(p.area / (12e-6 * 2e-6), 3);
  expect(m.scale / (m.series / m.parallel)).toBeCloseTo(1, 12);
  expect(m.rowsForThickness).toBeCloseTo(250, 9);
});

test("element values rebuild the uniform sample resistance L/(σA)", () => {
  const s = filled(6, 12);
  const m = describeModel(s, p);
  const half = m.elements.find((e) => e.id === "bulkHalf")!;
  // Each column: 2·ny half voxels in series; nx columns in parallel; then × S.
  const rGrid = (2 * s.ny * half.r) / s.nx;
  expect((m.scale * rGrid) / (p.thickness / (p.sigmaBulk * p.area))).toBeCloseTo(1, 10);
  expect(macroscopic(s, p).rTotal / (m.scale * rGrid)).toBeCloseTo(1, 8);
  expect(half.fc).toBeCloseTo(p.sigmaBulk / (2 * Math.PI * EPS0 * p.epsBulk), 0);
  expect(m.elements.find((e) => e.id === "voidHalf")!.r).toBe(Infinity);
});

test("face counts: pores are lined and particle faces carry boundaries", () => {
  const s = generateGrains({
    nx: 12,
    ny: 12,
    grain: 3,
    gbLines: true,
    voidFraction: 0.15,
    voidCluster: 3,
    seed: 4,
  });
  const m = describeModel(s, p);
  expect(m.faces.pore).toBeGreaterThan(0);
  expect(m.faces.poreGb).toBe(m.faces.pore);
  expect(m.faces.solidGb).toBeGreaterThan(0);
  expect(m.faces.solidGb).toBeLessThan(m.faces.solid);
  expect(m.grainsAcross).toBeNull();
  expect(describeModel(s, { ...p, autoGb: true }).grainsAcross).toBe(4);
});

test("contacts: rate, physical gap element and zero-depth gaps", () => {
  const s = filled(4, 6);
  const m = describeModel(s, {
    ...p,
    electrodes: {
      top: { mask: [1, 0, 0, 1], gap: 1e-7, eps: 2 },
      bottom: { mask: [0, 0, 0, 0], gap: 0, eps: 1 },
    },
  });
  expect(m.contacts?.map((c) => c.contact)).toEqual([0.5, 1]);
  const gap = m.elements.find((e) => e.id === "gapTop")!;
  expect(gap.scaled).toBe(false);
  expect(gap.c / ((EPS0 * 2 * (p.area / 4)) / 1e-7)).toBeCloseTo(1, 12);
  expect(m.elements.some((e) => e.id === "gapBottom")).toBe(false);
});

test("end correction state follows the structure", () => {
  const on = describeModel(filled(6, 12), { ...p, autoGb: true, endCorrection: true });
  expect(on.endCorrection).toBe("on");
  expect(on.elements.some((e) => e.id === "gbEnd")).toBe(true);
  const blocked = describeModel(filled(6, 11), { ...p, autoGb: true, endCorrection: true });
  expect(blocked.endCorrection).toBe("blocked");
  expect(blocked.elements.some((e) => e.id === "gbEnd")).toBe(false);
  expect(describeModel(filled(6, 12), p).endCorrection).toBe("off");
});
