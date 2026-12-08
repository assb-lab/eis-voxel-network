import {
  PARAM_KEYS,
  filled,
  fitImpedance,
  logFrequencies,
  simulate,
  toModelParams,
  type ParamSpecs,
} from "@eis/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { runSimulate, type FitRequest } from "./compute.ts";

// Workers cannot start in the test environment: the pool must fall back to the main thread.
const mock = vi.hoisted(() => ({ created: 0 }));
vi.mock("./compute.worker.ts?worker&inline", () => ({
  default: class {
    constructor() {
      mock.created++;
      throw new Error("blocked worker");
    }
  },
}));

const values = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-4,
  epsGb: 100,
  delta: 1e-8,
  epsVoid: 1,
  area: 1e-4,
  thickness: 5e-4,
  particleSize: 2e-6,
  rs: 3,
  cpeQ: 1e-6,
  cpeN: 0.9,
};
const opts = { cellsPerParticle: 1, autoGb: true, useCpe: true };
const structure = filled(4, 6);
const freq = Array.from(logFrequencies(1e7, 0.1, 6));
const truth = simulate(structure, toModelParams(values, opts), freq);
function specs(): ParamSpecs {
  const s = {} as ParamSpecs;
  for (const k of PARAM_KEYS) {
    const v = k === "sigmaGb" ? values[k] * 3 : values[k];
    s[k] = {
      value: v,
      fit: k === "sigmaGb" || k === "sigmaBulk",
      min: v / 100,
      max: v * 100,
    };
  }
  return s;
}
const request: Omit<FitRequest, "type"> = {
  structure,
  specs: specs(),
  opts,
  data: { freq, re: Array.from(truth.re), im: Array.from(truth.im) },
  settings: { weighting: "modulus", fMin: 0, fMax: Infinity, maxIterations: 30 },
};

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("worker pool fallback", () => {
  test("a pooled fit gives exactly the single-thread result", async () => {
    const { fitAsync } = await import("./client.ts");
    const progress = vi.fn();
    const job = fitAsync(request, progress);
    await vi.runAllTimersAsync();
    const done = await job.promise;
    const direct = fitImpedance(structure, specs(), opts, request.data, request.settings);
    expect(done.result).toEqual(direct);
    expect(done.result.values.sigmaGb / values.sigmaGb).toBeCloseTo(1, 4);
    expect(progress).toHaveBeenCalled();
    expect(done.metrics.rTotal).toBeGreaterThan(0);
    expect(mock.created).toBeGreaterThan(0);
  });

  test("a pooled simulation equals the single-thread one", async () => {
    const { simulateAsync } = await import("./client.ts");
    const req = {
      structure,
      params: toModelParams(values, opts),
      freq,
      measured: request.data,
      lambda: 1e-3,
      currentAt: 1e3,
      drtMode: "sample" as const,
    };
    const pending = simulateAsync(req);
    await vi.runAllTimersAsync();
    expect(await pending).toEqual(runSimulate({ type: "simulate", ...req }));
  });

  test("cancelling before the first evaluation rejects without a result", async () => {
    const { fitAsync } = await import("./client.ts");
    const job = fitAsync(request, vi.fn());
    const rejected = expect(job.promise).rejects.toThrow("cancelled");
    job.cancel();
    await rejected;
    await vi.runAllTimersAsync();
  });

  test("cancelling during a fit stops it and drops queued work", async () => {
    const { fitAsync } = await import("./client.ts");
    const progress = vi.fn();
    const job = fitAsync(request, progress);
    const rejected = expect(job.promise).rejects.toThrow("cancelled");
    // Let a few tasks run, then cancel.
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    job.cancel();
    await rejected;
    await vi.runAllTimersAsync();
    const calls = progress.mock.calls.length;
    await vi.runAllTimersAsync();
    expect(progress.mock.calls.length).toBe(calls);
  });
});

describe("degradation scenarios on the pool", () => {
  afterEach(() => {
    vi.doUnmock("./compute.ts");
  });

  test("a cancel during the scenario task schedules no spectra or DRTs afterwards", async () => {
    const seen: string[] = [];
    vi.doMock("./compute.ts", async (importOriginal) => {
      const m = await importOriginal<typeof import("./compute.ts")>();
      return {
        ...m,
        runTask: (t: Parameters<typeof m.runTask>[0], c: Parameters<typeof m.runTask>[1]) => {
          seen.push(t.type);
          return m.runTask(t, c);
        },
      };
    });
    const { scenariosAsync } = await import("./client.ts");
    const s = filled(6, 6);
    const params = toModelParams(values, opts);
    const job = scenariosAsync(s, params, { increase: 0.3, seed: 1 }, freq, 1e-3);
    const rejected = expect(job.promise).rejects.toThrow("cancelled");
    // Start the job, then run the scenario task; its continuation waits in the
    // microtask queue until this test yields.
    vi.runOnlyPendingTimers();
    vi.runOnlyPendingTimers();
    expect(seen).toEqual(["scenarios"]);
    job.cancel();
    await rejected;
    await vi.runAllTimersAsync();
    expect(seen).toEqual(["scenarios"]);
  });

  test("without a cancel the sample spectra and DRTs follow", async () => {
    const { scenariosAsync } = await import("./client.ts");
    const params = toModelParams(values, opts);
    const job = scenariosAsync(filled(6, 6), params, { increase: 0.3, seed: 1 }, freq, 1e-3);
    await vi.runAllTimersAsync();
    const run = await job.promise;
    expect(run.scenarios).toHaveLength(6);
    expect(run.spectra.map((z) => z.re.length)).toEqual(Array(6).fill(freq.length));
    expect(run.drt).toHaveLength(6);
  });
});
