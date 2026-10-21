import {
  computeDrt,
  currentMap,
  fitImpedance,
  macroscopic,
  simulate,
  toModelParams,
  type DrtResult,
  type FitProgress,
  type FitResult,
  type FitSettings,
  type ImpedanceData,
  type Macroscopic,
  type ModelOptions,
  type ModelParams,
  type ParamSpecs,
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
}

export interface SimulateResult {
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

export function runSimulate(r: SimulateRequest): SimulateResult {
  const z = simulate(r.structure, r.params, r.freq);
  const model = { freq: Array.from(z.freq), re: Array.from(z.re), im: Array.from(z.im) };
  return {
    model,
    drtModel: computeDrt(model.freq, model.re, model.im, { lambda: r.lambda }),
    drtMeasured: r.measured
      ? computeDrt(r.measured.freq, r.measured.re, r.measured.im, { lambda: r.lambda })
      : null,
    metrics: macroscopic(r.structure, r.params),
    current: r.currentAt ? currentMap(r.structure, r.params, r.currentAt) : null,
  };
}

export function runFit(r: FitRequest, onProgress: (p: FitProgress) => void): FitDone {
  const result = fitImpedance(r.structure, r.specs, r.opts, r.data, r.settings, { onProgress });
  return { result, metrics: macroscopic(r.structure, toModelParams(result.values, r.opts)) };
}
