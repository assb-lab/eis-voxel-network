import {
  buildNetwork,
  computeDrt,
  currentMap,
  dcResistance,
  degradationScenarios,
  fitImpedance,
  macroscopic,
  sampleImpedance,
  seriesImpedance,
  totalImpedance,
  toModelParams,
  type DrtResult,
  type DrtMode,
  type FitProgress,
  type FitResult,
  type FitSettings,
  type ImpedanceData,
  type Macroscopic,
  type ModelOptions,
  type ModelParams,
  type Network,
  type ParamSpecs,
  type Scenario,
  type ScenarioOptions,
  type Structure,
} from "@eis/core";

/** Pure computations shared by the worker and the main-thread fallback. */

export interface SimulateRequest {
  type: "simulate";
  structure: Structure;
  params: ModelParams;
  freq: number[];
  /** Measured data whose DRT should be computed as well. */
  measured: ImpedanceData | null;
  lambda: number;
  /** Frequency for the current density map (null = skip). */
  currentAt: number | null;
  drtMode?: DrtMode;
}

export interface SimulateResult {
  drtMode: DrtMode;
  model: { freq: number[]; re: number[]; im: number[] };
  drtModel: DrtResult;
  drtMeasured: DrtResult | null;
  metrics: Macroscopic;
  current: Float64Array | null;
}

export interface FitRequest {
  type: "fit";
  structure: Structure;
  specs: ParamSpecs;
  opts: ModelOptions;
  data: ImpedanceData;
  settings: FitSettings;
}

export interface FitDone {
  result: FitResult;
  metrics: Macroscopic;
}

/*
 * Tasks for the worker pool. A spectrum task evaluates one parameter set at
 * some frequencies; structures travel once per worker and are cached by key,
 * together with the network built for them.
 */

export interface SpectrumTask {
  type: "spectrum";
  /** Structure cache key; `structure` is sent only when the worker lacks it. */
  key: number;
  structure?: Structure;
  params: ModelParams;
  freq: number[];
  /** Leave out the series Rs and CPE (sample impedance only). */
  sampleOnly?: boolean;
}

export interface ExtrasTask {
  type: "extras";
  key: number;
  structure?: Structure;
  params: ModelParams;
  measured: ImpedanceData | null;
  lambda: number;
  currentAt: number | null;
  drtMode: DrtMode;
}

/** DC resistance of one model, e.g. one case of a counterfactual set. */
export interface DcTask {
  type: "dc";
  key: number;
  structure?: Structure;
  params: ModelParams;
  idealGb: boolean;
}

/** The degradation scenarios of a sample (sequential DC solves). */
export interface ScenariosTask {
  type: "scenarios";
  key: number;
  structure?: Structure;
  params: ModelParams;
  options: ScenarioOptions;
}

export interface DrtTask {
  type: "drt";
  freq: number[];
  re: number[];
  im: number[];
  lambda: number;
}

export type Task = SpectrumTask | ExtrasTask | DcTask | ScenariosTask | DrtTask;

export interface SpectrumOut {
  re: number[];
  im: number[];
}

export interface ExtrasOut {
  metrics: Macroscopic;
  current: Float64Array | null;
  drtMeasured: DrtResult | null;
}

/** Per-worker caches of structures and their networks (few entries, oldest dropped first). */
export const STRUCTURE_CACHE_LIMIT = 16;

export class TaskCache {
  private structures = new Map<number, Structure>();
  private nets = new Map<string, Network>();

  structure(key: number, s?: Structure): Structure {
    if (s) {
      this.structures.set(key, s);
      if (this.structures.size > STRUCTURE_CACHE_LIMIT)
        this.structures.delete(this.structures.keys().next().value!);
    }
    const out = this.structures.get(key);
    if (!out) throw new Error("Structure missing from the worker cache.");
    return out;
  }

  network(key: number, s: Structure, p: ModelParams): Network {
    const id = `${key}|${p.cellsPerParticle}|${p.autoGb}|${p.endCorrection ?? false}|${JSON.stringify(p.electrodes ?? null)}`;
    let net = this.nets.get(id);
    if (!net) {
      net = buildNetwork(s, p);
      this.nets.set(id, net);
      if (this.nets.size > 16) this.nets.delete(this.nets.keys().next().value!);
    }
    return net;
  }
}

export function runTask(
  t: Task,
  cache: TaskCache,
): SpectrumOut | ExtrasOut | DrtResult | Scenario[] | number {
  if (t.type === "drt") return computeDrt(t.freq, t.re, t.im, { lambda: t.lambda });
  const s = cache.structure(t.key, t.structure);
  if (t.type === "dc") return dcResistance(cache.network(t.key, s, t.params), t.params, t.idealGb);
  if (t.type === "scenarios") return degradationScenarios(s, t.params, t.options);
  if (t.type === "spectrum") {
    const net = cache.network(t.key, s, t.params);
    const z = t.sampleOnly
      ? sampleImpedance(net, t.params, t.freq)
      : totalImpedance(net, t.params, t.freq);
    return { re: Array.from(z.re), im: Array.from(z.im) };
  }
  // A measured sample spectrum is a model-dependent correction, not an
  // independently measured separation of the electrode contribution.
  const measured = t.measured && {
    freq: Array.from(t.measured.freq),
    re: Array.from(t.measured.re),
    im: Array.from(t.measured.im),
  };
  if (measured && t.drtMode === "sample")
    measured.freq.forEach((f, i) => {
      const external = seriesImpedance(t.params, f);
      measured.re[i] -= external.re;
      measured.im[i] -= external.im;
    });
  return {
    metrics: macroscopic(s, t.params),
    current: t.currentAt ? currentMap(s, t.params, t.currentAt) : null,
    drtMeasured: measured
      ? computeDrt(measured.freq, measured.re, measured.im, { lambda: t.lambda })
      : null,
  };
}

/** Whole-cell model spectrum from the sample spectrum plus the series Rs and CPE. */
export function withSeries(
  params: ModelParams,
  freq: number[],
  sample: SpectrumOut,
): { freq: number[]; re: number[]; im: number[] } {
  const model = { freq: [...freq], re: [...sample.re], im: [...sample.im] };
  freq.forEach((f, i) => {
    const external = seriesImpedance(params, f);
    model.re[i] += external.re;
    model.im[i] += external.im;
  });
  return model;
}

/** Simulation of one tab on a single thread (also the reference for the pool). */
export function runSimulate(r: SimulateRequest): SimulateResult {
  const cache = new TaskCache();
  // Compute the sample directly: subtracting a huge CPE from the model total
  // would lose small sample features to cancellation. The network is solved once.
  const sample = runTask(
    {
      type: "spectrum",
      key: 0,
      structure: r.structure,
      params: r.params,
      freq: r.freq,
      sampleOnly: true,
    },
    cache,
  ) as SpectrumOut;
  const model = withSeries(r.params, r.freq, sample);
  const drtMode = r.drtMode ?? "cell";
  const drtSource = drtMode === "sample" ? { freq: r.freq, ...sample } : model;
  const extras = runTask(
    {
      type: "extras",
      key: 0,
      params: r.params,
      measured: r.measured,
      lambda: r.lambda,
      currentAt: r.currentAt,
      drtMode,
    },
    cache,
  ) as ExtrasOut;
  return {
    drtMode,
    model,
    drtModel: computeDrt(drtSource.freq, drtSource.re, drtSource.im, { lambda: r.lambda }),
    drtMeasured: extras.drtMeasured,
    metrics: extras.metrics,
    current: extras.current,
  };
}

export function runFit(r: FitRequest, onProgress: (p: FitProgress) => void): FitDone {
  const result = fitImpedance(r.structure, r.specs, r.opts, r.data, r.settings, { onProgress });
  return { result, metrics: macroscopic(r.structure, toModelParams(result.values, r.opts)) };
}
