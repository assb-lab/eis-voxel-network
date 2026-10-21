import {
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
  model: {
    freq: number[];
    re: number[];
    im: number[];
  };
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
export interface DrtTask {
  type: "drt";
  freq: number[];
  re: number[];
  im: number[];
  lambda: number;
}
export type Task = SpectrumTask | ExtrasTask | DrtTask;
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
export declare const STRUCTURE_CACHE_LIMIT = 16;
export declare class TaskCache {
  private structures;
  private nets;
  structure(key: number, s?: Structure): Structure;
  network(key: number, s: Structure, p: ModelParams): Network;
}
export declare function runTask(t: Task, cache: TaskCache): SpectrumOut | ExtrasOut | DrtResult;
/** Whole-cell model spectrum from the sample spectrum plus the series Rs and CPE. */
export declare function withSeries(
  params: ModelParams,
  freq: number[],
  sample: SpectrumOut,
): {
  freq: number[];
  re: number[];
  im: number[];
};
/** Simulation of one tab on a single thread (also the reference for the pool). */
export declare function runSimulate(r: SimulateRequest): SimulateResult;
export declare function runFit(r: FitRequest, onProgress: (p: FitProgress) => void): FitDone;
