import { computeDrt, EPS0, filled, logFrequencies, simulate, type ModelParams } from "@eis/core";
import { expect, test } from "vite-plus/test";
import { runSimulate, type SimulateRequest } from "./compute.ts";

const params: ModelParams = {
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
  rs: 12,
  cpeQ: 1e-5,
  cpeN: 0.8,
};
const freq = Array.from(logFrequencies(1e9, 0.1, 4));
const request: SimulateRequest = {
  type: "simulate",
  structure: filled(2, 3),
  params,
  freq,
  measured: null,
  lambda: 0.001,
  currentAt: null,
};

test("sample DRT preserves the analytic bulk RC and excludes a fractional CPE", () => {
  const sample = runSimulate({ ...request, drtMode: "sample" });
  const cell = runSimulate(request);
  const R = params.thickness / (params.area * params.sigmaBulk);
  const C = (EPS0 * params.epsBulk * params.area) / params.thickness;
  const x = freq.map((f) => 2 * Math.PI * f * R * C);
  const bare = { re: x.map((v) => R / (1 + v * v)), im: x.map((v) => (-R * v) / (1 + v * v)) };
  const expected = computeDrt(freq, bare.re, bare.im, { lambda: 0.001 });
  sample.drtModel.gamma.forEach((g, i) => expect(g).toBeCloseTo(expected.gamma[i], 5));
  expect(Math.max(...cell.drtModel.gamma)).toBeGreaterThan(10 * Math.max(...sample.drtModel.gamma));
  expect(sample.model).toEqual(cell.model);
  const full = simulate(request.structure, params, freq);
  expect(cell.model.re).toEqual(Array.from(full.re));
  expect(cell.model.im).toEqual(Array.from(full.im));
});

test("measured correction uses its own frequencies and does not mutate input", () => {
  const f = Array.from(logFrequencies(3e8, 0.3, 4));
  const full = simulate(request.structure, params, f);
  const data = { freq: f, re: Array.from(full.re), im: Array.from(full.im) };
  const before = structuredClone(data);
  const corrected = runSimulate({ ...request, measured: data, drtMode: "sample" });
  const bare = simulate(request.structure, { ...params, rs: 0, cpeQ: 0 }, f);
  const expected = computeDrt(f, bare.re, bare.im, { lambda: request.lambda });
  corrected.drtMeasured!.gamma.forEach((g, i) => expect(g).toBeCloseTo(expected.gamma[i], 5));
  expect(data).toEqual(before);
  expect(corrected.drtMode).toBe("sample");
});

test("without external elements both DRT modes agree, including missing measured data", () => {
  const r = { ...request, params: { ...params, rs: 0, cpeQ: 0 } };
  const sample = runSimulate({ ...r, drtMode: "sample" });
  expect(sample.drtModel).toEqual(runSimulate(r).drtModel);
  expect(sample.drtMeasured).toBeNull();
});
