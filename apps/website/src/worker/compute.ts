import {
  computeDrt,
  currentMap,
  fitImpedance,
  macroscopic,
  simulate,
  seriesImpedance,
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

export function runSimulate(r: SimulateRequest): SimulateResult {
  // Compute the sample directly: subtracting a huge CPE from the model total
  // would lose small sample features to cancellation. The network is solved once.
  const z = simulate(r.structure, { ...r.params, rs: 0, cpeQ: 0 }, r.freq);
  const model = { freq: Array.from(z.freq), re: Array.from(z.re), im: Array.from(z.im) };
  r.freq.forEach((f, i) => {
    const external = seriesImpedance(r.params, f);
    model.re[i] += external.re;
    model.im[i] += external.im;
  });
  const drtMode = r.drtMode ?? "cell";
  const drtModel = drtMode === "sample" ? z : model;
  // A measured sample spectrum is a model-dependent correction, not an
  // independently measured separation of the electrode contribution.
  const measured = r.measured && {
    freq: r.measured.freq,
    re: Array.from(r.measured.re),
    im: Array.from(r.measured.im),
  };
  if (measured && drtMode === "sample")
    Array.from(measured.freq).forEach((f, i) => {
      const external = seriesImpedance(r.params, f);
      measured.re[i] -= external.re;
      measured.im[i] -= external.im;
    });
  return {
    drtMode,
    model,
    drtModel: computeDrt(drtModel.freq, drtModel.re, drtModel.im, { lambda: r.lambda }),
    drtMeasured: measured
      ? computeDrt(measured.freq, measured.re, measured.im, { lambda: r.lambda })
      : null,
    metrics: macroscopic(r.structure, r.params),
    current: r.currentAt ? currentMap(r.structure, r.params, r.currentAt) : null,
  };
}

export function runFit(r: FitRequest, onProgress: (p: FitProgress) => void): FitDone {
  const result = fitImpedance(r.structure, r.specs, r.opts, r.data, r.settings, { onProgress });
  return { result, metrics: macroscopic(r.structure, toModelParams(result.values, r.opts)) };
}
