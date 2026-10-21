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
