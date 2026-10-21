import { expect, test } from "vite-plus/test";
import {
  filled,
  macroscopic,
  simulate,
  buildNetwork,
  VOID,
  GB,
  endCorrectionBlocker,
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
  particleSize: 5e-6,
  cellsPerParticle: 3,
  autoGb: true,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};
test.each([6, 12, 24, 48, 96])(
  "regular stack ny=%s reaches the periodic brick-layer density",
  (ny) => {
    const s = filled(6, ny),
      finite = macroscopic(s, p),
      corrected = macroscopic(s, { ...p, endCorrection: true });
    expect(finite.rGb).toBeCloseTo(100 * (1 - 3 / ny), 6);
    expect(corrected.rGb).toBeCloseTo(100, 6);
    expect(corrected.rBulk).toBeCloseTo(finite.rBulk, 6);
    expect(corrected.gbInterfaceFraction).toBe(finite.gbInterfaceFraction);
  },
);
test("correction adds one δ RC in series across the two bulk end half layers", () => {
  const ny = 12,
    s = filled(6, ny),
    f = [1, 1e3, 1e6, 1e9];
  const a = simulate(s, p, f),
    b = simulate(s, { ...p, endCorrection: true }, f);
  const R =
    (p.thickness * p.delta) / (ny * (p.particleSize / p.cellsPerParticle) * p.sigmaGb * p.area);
  const C =
    (8.8541878128e-12 * p.epsGb * p.area) /
    ((p.thickness * p.delta) / (ny * (p.particleSize / p.cellsPerParticle)));
  f.forEach((freq, i) => {
    const x = 2 * Math.PI * freq * R * C;
    expect(b.re[i] - a.re[i]).toBeCloseTo(R / (1 + x * x), 7);
    expect(b.im[i] - a.im[i]).toBeCloseTo((-R * x) / (1 + x * x), 7);
  });
});
test("no virtual end GB is added next to a void", () => {
  const s = filled(3, 6);
  s.cells[0] = VOID;
  const net = buildNetwork(s, { ...p, endCorrection: true });
  const counts = Array.from(net.topClass, (ci) => net.classes[ci][7]);
  expect(counts).toEqual([0, 1, 1]);
});
test("incomplete grains, legacy cells, physical contacts and disabled autoGB reject correction", () => {
  const legacy = filled(3, 6);
  legacy.cells[0] = GB;
  const invalid = [
    () => buildNetwork(filled(3, 5), { ...p, endCorrection: true }),
    () => buildNetwork(legacy, { ...p, endCorrection: true }),
    () => buildNetwork(filled(3, 6), { ...p, autoGb: false, endCorrection: true }),
    () =>
      buildNetwork(filled(3, 6), {
        ...p,
        endCorrection: true,
        electrodes: {
          top: { mask: [1, 0, 1], gap: 1e-7, eps: 1 },
          bottom: { mask: [1, 1, 1], gap: 1e-7, eps: 1 },
        },
      }),
  ];
  invalid.forEach((fn) => expect(fn).toThrow("Invalid representative end correction"));
});

test("full-contact electrodes (or zero gaps) allow the correction and change nothing", () => {
  const s = filled(3, 6);
  const f = [1e-2, 1e3, 1e7];
  const plain = simulate(s, { ...p, endCorrection: true }, f);
  for (const electrodes of [
    { top: { mask: [1, 1, 1], gap: 1e-7, eps: 1 }, bottom: { mask: [1, 1, 1], gap: 1e-7, eps: 1 } },
    { top: { mask: [0, 0, 1], gap: 0, eps: 1 }, bottom: { mask: [1, 1, 1], gap: 1e-7, eps: 1 } },
  ]) {
    expect(endCorrectionBlocker(s, { ...p, electrodes })).toBeNull();
    // The end half GB must be converted to sample units like every internal element.
    const z = simulate(s, { ...p, endCorrection: true, electrodes }, f);
    f.forEach((_, i) => {
      expect(z.re[i] / plain.re[i]).toBeCloseTo(1, 9);
      expect(z.im[i] / plain.im[i]).toBeCloseTo(1, 9);
    });
  }
});

test("the blocker names why the correction cannot apply", () => {
  const legacy = filled(3, 6);
  legacy.cells[0] = GB;
  expect(endCorrectionBlocker(filled(3, 6), { ...p, autoGb: false })).toBe("autoGb");
  expect(endCorrectionBlocker(filled(3, 5), p)).toBe("rows");
  expect(endCorrectionBlocker(legacy, p)).toBe("legacy");
  const gap = { mask: [1, 0, 1], gap: 1e-7, eps: 1 };
  expect(endCorrectionBlocker(filled(3, 6), { ...p, electrodes: { top: gap, bottom: gap } })).toBe(
    "contacts",
  );
  expect(endCorrectionBlocker(filled(3, 6), p)).toBeNull();
});
