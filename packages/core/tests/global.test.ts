import { describe, expect, test } from "vite-plus/test";
import {
  PARAM_KEYS,
  fitGlobal,
  fitGlobalAsync,
  fitImpedance,
  generateGrains,
  logFrequencies,
  simulate,
  toModelParams,
  totalImpedance,
  buildNetwork,
  type GlobalFitTab,
  type ParamKey,
  type ParamMode,
  type ParamSpecs,
  prepareFit,
  levenbergMarquardt,
  runLmAsync,
  type ModelParams,
} from "../src/index.ts";

const material = { sigmaBulk: 0.046, epsBulk: 150, sigmaGb: 4.6e-5, epsGb: 150 };
const base = {
  ...material,
  delta: 1e-8,
  epsVoid: 1,
  area: 0.785e-4,
  particleSize: 4e-6,
  cpeN: 0.85,
};
const opts = { cellsPerParticle: 3, autoGb: false, useCpe: true };
const freq = Array.from(logFrequencies(7e6, 0.1, 6));
const settings = { weighting: "modulus" as const, fMin: 0, fMax: Infinity, maxIterations: 60 };

/** Pressure series: fewer voids and a thinner sample at higher pressure, own electrode values. */
const series = [
  { voids: 0.2, thickness: 820e-6, rs: 4, cpeQ: 1e-6 },
  { voids: 0.1, thickness: 800e-6, rs: 3, cpeQ: 2e-6 },
  { voids: 0.03, thickness: 780e-6, rs: 2, cpeQ: 3e-6 },
];

function tabs(start: Partial<Record<ParamKey, number>> = {}): GlobalFitTab[] {
  return series.map((p, i) => {
    const structure = generateGrains({
      nx: 9,
      ny: 9,
      grain: 3,
      gbLines: true,
      voidFraction: p.voids,
      voidCluster: 2,
      seed: 10 + i,
    });
    const truth = { ...base, thickness: p.thickness, rs: p.rs, cpeQ: p.cpeQ };
    const z = simulate(structure, toModelParams(truth, opts), freq);
    const specs = {} as ParamSpecs;
    for (const k of PARAM_KEYS) {
      const v = start[k] ?? truth[k];
      specs[k] = {
        value: v,
        fit: false,
        min: k === "rs" ? 0 : k === "cpeN" ? 0.5 : v / 1e3,
        max: k === "rs" ? 100 : k === "cpeN" ? 1 : v * 1e3,
      };
    }
    return {
      structure,
      specs,
      opts,
      data: { freq, re: Array.from(z.re), im: Array.from(z.im) },
      settings,
    };
  });
}

const modes: Partial<Record<ParamKey, ParamMode>> = {
  sigmaBulk: "shared",
  epsBulk: "shared",
  sigmaGb: "shared",
  epsGb: "shared",
  rs: "individual",
  cpeQ: "individual",
};

describe("global fit across pressures", () => {
  test("long fits keep every residual needed by the current evaluation batch", async () => {
    const [t] = tabs();
    const keys = PARAM_KEYS.filter((k) => k !== "rs" && k !== "cpeN");
    keys.forEach((k, i) => {
      t.specs[k] = { value: 10 ** (i % 2 ? -4 : -3), min: 1e-5, max: 1e5, fit: true };
    });
    t.data = { freq: keys.map((_, i) => i + 1), re: keys.map(() => 0), im: keys.map(() => 0) };
    t.settings = { ...t.settings, weighting: "unit" };
    let evaluated = 0;
    const spectrum = (p: ModelParams) => {
      const x = keys.map((k) => Math.log10(p[k]));
      const re = x.map((v, i) => (i % 2 ? 1 - x[i - 1] : 1000 * (x[i + 1] - v * v)));
      return { re, im: re.map(() => 0) };
    };
    const r = await fitGlobalAsync(
      [t],
      Object.fromEntries(keys.map((k) => [k, "shared"])),
      150,
      async (_, params) =>
        params.map((p) => {
          evaluated++;
          // Independent Rosenbrock valleys in log space require many Jacobians.
          return spectrum(p);
        }),
    );
    expect(evaluated).toBeGreaterThan(400);
    const setup = prepareFit(t.specs, t.opts, t.data, t.settings);
    const reference = await runLmAsync(
      levenbergMarquardt({
        x0: setup.x0,
        lo: setup.lo,
        hi: setup.hi,
        step: setup.step,
        maxIterations: 150,
      }),
      async (points) => points.map((x) => setup.residualsOf(spectrum(setup.paramsOf(x)))),
    );
    expect(r.totalSsr).toBe(reference.cost);
    expect(r.values[0]).toEqual(setup.valuesOf(reference.x));
  });
  test("different fixed delta values give per-tab, not shared, area quantities", () => {
    const ts = tabs();
    ts[1].specs.delta.value *= 2;
    const r = fitGlobal(ts, { sigmaGb: "shared", epsGb: "shared" }, 0);
    expect(r.gbAreal).toBeUndefined();
    expect(r.gbArealByTab).toHaveLength(ts.length);
    expect(r.gbArealByTab![1].rGbA / r.gbArealByTab![0].rGbA).toBeCloseTo(2, 8);
    expect(r.gbArealByTab![1].cGbA / r.gbArealByTab![0].cGbA).toBeCloseTo(0.5, 8);
  });

  test("per-tab delta uncertainties cancel in identifiable area quantities", () => {
    const r = fitGlobal(tabs(), { sigmaGb: "shared", epsGb: "shared", delta: "individual" }, 0);
    expect(r.gbAreal).toBeUndefined();
    expect(r.stdErr.every((e) => Number.isNaN(e.delta))).toBe(true);
    for (const a of r.gbArealByTab!) {
      expect(Number.isFinite(a.rErr)).toBe(true);
      expect(Number.isFinite(a.cErr)).toBe(true);
    }
  });
  test("recovers shared material constants and per-tab electrode values", () => {
    const start = { sigmaBulk: 0.1, epsBulk: 60, sigmaGb: 1e-4, epsGb: 400, rs: 1, cpeQ: 5e-6 };
    const r = fitGlobal(tabs(start), modes, 80);
    expect(r.converged).toBe(true);
    for (const v of r.values) {
      for (const k of ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb"] as const)
        expect(v[k] / material[k]).toBeCloseTo(1, 4);
      expect(v.sigmaGb).toBe(r.values[0].sigmaGb);
    }
    r.values.forEach((v, t) => {
      expect(v.rs).toBeCloseTo(series[t].rs, 3);
      expect(v.cpeQ / series[t].cpeQ).toBeCloseTo(1, 4);
      // Fixed per tab: each keeps its own thickness.
      expect(v.thickness).toBe(series[t].thickness);
    });
    expect(r.degenerate).toEqual([]);
    expect(r.stdErr[0].sigmaBulk).toBeGreaterThan(0);
    expect(r.stdErr[1].sigmaBulk).toBe(r.stdErr[0].sigmaBulk);
    expect(r.stdErr[2].rs).toBeGreaterThan(0);
    expect(r.gbAreal!.rErr).toBeGreaterThan(0);
  });

  test("with one tab it is the ordinary fit", () => {
    const [t] = tabs({ sigmaBulk: 0.08, sigmaGb: 1e-4 });
    const m: Partial<Record<ParamKey, ParamMode>> = { sigmaBulk: "shared", sigmaGb: "shared" };
    const g = fitGlobal([t], m, 40);
    const specs = structuredClone(t.specs);
    specs.sigmaBulk.fit = true;
    specs.sigmaGb.fit = true;
    const single = fitImpedance(t.structure, specs, t.opts, t.data, {
      ...settings,
      maxIterations: 40,
    });
    expect(g.values[0]).toEqual(single.values);
    expect(g.iterations).toBe(single.iterations);
  });

  test("asynchronous evaluation gives the same result with fewer tab evaluations", async () => {
    const ts = tabs({ sigmaBulk: 0.08, sigmaGb: 1e-4, rs: 1 });
    const m: Partial<Record<ParamKey, ParamMode>> = {
      sigmaBulk: "shared",
      sigmaGb: "shared",
      rs: "individual",
    };
    const sync = fitGlobal(ts, m, 20);
    const nets = ts.map((t) => buildNetwork(t.structure, t.opts));
    let evaluations = 0;
    const async = await fitGlobalAsync(ts, m, 20, async (t, params, f) => {
      evaluations += params.length;
      return params.map((p) => totalImpedance(nets[t], p, f));
    });
    expect(async).toEqual(sync);
    // A Jacobian has 2 shared + 3 individual columns: shared probes need all 3 tabs,
    // individual ones only their own tab (2·3 + 3 = 9 tab evaluations instead of 15).
    const naive = (1 + sync.iterations * (5 + 1)) * 3;
    expect(evaluations).toBeLessThan(naive);
  });

  test("sharing δ, σ_GB and ε_GB together is flagged", () => {
    const r = fitGlobal(
      tabs({ sigmaGb: 1e-4 }),
      { sigmaGb: "shared", epsGb: "shared", delta: "shared" },
      30,
    );
    expect(r.degenerate.map((g) => [...g].sort())).toEqual([["delta", "epsGb", "sigmaGb"]]);
    expect(r.stdErr[0].delta).toBeNaN();
    expect(r.gbAreal!.rErr).toBeGreaterThan(0);
  });
});
