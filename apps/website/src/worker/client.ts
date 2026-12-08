import {
  combineCounterfactuals,
  counterfactualCases,
  fitGlobalAsync,
  fitImpedanceAsync,
  toModelParams,
  type Counterfactuals,
  type DrtResult,
  type FitProgress,
  type GlobalFitProgress,
  type GlobalFitResult,
  type GlobalFitTab,
  type ModelParams,
  type ParamKey,
  type ParamMode,
  type Scenario,
  type ScenarioOptions,
  type Structure,
} from "@eis/core";
import {
  TaskCache,
  STRUCTURE_CACHE_LIMIT,
  runTask,
  withSeries,
  type DcTask,
  type ScenariosTask,
  type ExtrasOut,
  type ExtrasTask,
  type FitDone,
  type FitRequest,
  type SimulateRequest,
  type SimulateResult,
  type SpectrumOut,
  type SpectrumTask,
  type Task,
} from "./compute.ts";
import ComputeWorker from "./compute.worker.ts?worker&inline";

/*
 * A pool of compute workers. Spectra are split by frequency and fits spread
 * the points of each optimiser batch over the pool, so the work runs on as
 * many cores as the browser offers. If workers cannot start (e.g. blob
 * workers from opaque origins), tasks run on the main thread one at a time.
 */

type Job = {
  task: Task;
  group: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
};

type Slot = { worker: Worker; busy: Job | null; keys: Set<number> };

/** Stable cache keys for structure objects (structures are replaced, never mutated). */
const keys = new WeakMap<Structure, number>();
let nextKey = 1;
function keyOf(s: Structure): number {
  let k = keys.get(s);
  if (k === undefined) {
    k = nextKey++;
    keys.set(s, k);
  }
  return k;
}

export function poolSize(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  return Math.min(12, Math.max(1, cores - 1));
}

class Pool {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private broken = false;
  private inlineCache = new TaskCache();
  private inlineBusy = false;
  readonly size = poolSize();

  private start(): void {
    if (this.slots.length || this.broken) return;
    try {
      for (let i = 0; i < this.size; i++) {
        const slot: Slot = { worker: new ComputeWorker(), busy: null, keys: new Set() };
        slot.worker.onmessage = (e: MessageEvent<{ type: string; payload: unknown }>) => {
          const job = slot.busy;
          slot.busy = null;
          if (job) {
            if (e.data.type === "error") job.reject(new Error(String(e.data.payload)));
            else job.resolve(e.data.payload);
          }
          this.pump();
        };
        slot.worker.onerror = () => this.fail();
        this.slots.push(slot);
      }
    } catch {
      this.fail();
    }
  }

  /** Workers are unavailable: run everything, including running jobs, on the main thread. */
  private fail(): void {
    if (this.broken) return;
    this.broken = true;
    for (const slot of this.slots) {
      if (slot.busy) this.queue.unshift(slot.busy);
      slot.worker.terminate();
    }
    this.slots = [];
    this.pump();
  }

  private send(slot: Slot, job: Job): void {
    const t = job.task;
    // Ship the structure only the first time this worker sees it.
    let msg: Task = t;
    if (t.type !== "drt" && t.structure) {
      if (slot.keys.has(t.key)) msg = { ...t, structure: undefined };
      else {
        slot.keys.add(t.key);
        // Match the worker's FIFO eviction; an old structure must be resent
        // when revisiting a tab after many edits or pressure simulations.
        if (slot.keys.size > STRUCTURE_CACHE_LIMIT)
          slot.keys.delete(slot.keys.values().next().value!);
      }
    }
    slot.busy = job;
    slot.worker.postMessage({ id: 0, task: msg });
  }

  private pump(): void {
    if (this.broken) {
      if (this.inlineBusy || !this.queue.length) return;
      this.inlineBusy = true;
      setTimeout(() => {
        const job = this.queue.shift();
        if (job)
          try {
            job.resolve(runTask(job.task, this.inlineCache));
          } catch (err) {
            job.reject(err as Error);
          }
        this.inlineBusy = false;
        this.pump();
      }, 0);
      return;
    }
    for (const slot of this.slots) {
      if (!this.queue.length) return;
      if (!slot.busy) this.send(slot, this.queue.shift()!);
    }
  }

  run<T>(task: Task, group: number): Promise<T> {
    this.start();
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ task, group, resolve: resolve as (v: unknown) => void, reject });
      this.pump();
    });
  }

  /** Drop the queued jobs of a group; running ones finish and are ignored by the caller. */
  cancel(group: number): void {
    const keep: Job[] = [];
    for (const job of this.queue)
      if (job.group === group) job.reject(new Error("cancelled"));
      else keep.push(job);
    this.queue = keep;
  }
}

let pool: Pool | null = null;
const getPool = () => (pool ??= new Pool());
let nextGroup = 1;

/** Contiguous frequency chunks (at least two points each). */
function chunks(freq: number[], n: number): number[][] {
  const k = Math.max(1, Math.min(n, Math.ceil(freq.length / 2)));
  const size = Math.ceil(freq.length / k);
  const out: number[][] = [];
  for (let i = 0; i < freq.length; i += size) out.push(freq.slice(i, i + size));
  return out;
}

/** Spectra of several parameter sets for one structure, spread over the pool. */
async function spectra(
  structure: Structure,
  params: ModelParams[],
  freq: number[],
  group: number,
  sampleOnly = false,
): Promise<SpectrumOut[]> {
  const p = getPool();
  const key = keyOf(structure);
  // About three tasks per worker, so cores of different speed (performance /
  // efficiency) balance the load instead of waiting for the slowest chunk.
  const parts = chunks(freq, Math.max(1, Math.ceil((3 * p.size) / params.length)));
  const out = await Promise.all(
    params.map((prm) =>
      Promise.all(
        parts.map((f) =>
          p.run<SpectrumOut>(
            { type: "spectrum", key, structure, params: prm, freq: f, sampleOnly } as SpectrumTask,
            group,
          ),
        ),
      ),
    ),
  );
  return out.map((pieces) => ({
    re: pieces.flatMap((z) => z.re),
    im: pieces.flatMap((z) => z.im),
  }));
}

export async function simulateAsync(req: Omit<SimulateRequest, "type">): Promise<SimulateResult> {
  const p = getPool();
  const group = nextGroup++;
  const drtMode = req.drtMode ?? "cell";
  const extras = p.run<ExtrasOut>(
    {
      type: "extras",
      key: keyOf(req.structure),
      structure: req.structure,
      params: req.params,
      measured: req.measured,
      lambda: req.lambda,
      currentAt: req.currentAt,
      drtMode,
    } as ExtrasTask,
    group,
  );
  // Compute the sample directly: subtracting a huge CPE from the model total
  // would lose small sample features to cancellation.
  const modelTask = spectra(req.structure, [req.params], req.freq, group, true).then(
    async ([sample]) => {
      const model = withSeries(req.params, req.freq, sample);
      const source = drtMode === "sample" ? { freq: req.freq, ...sample } : model;
      const drt = await p.run<DrtResult>(
        { type: "drt", freq: source.freq, re: source.re, im: source.im, lambda: req.lambda },
        group,
      );
      return { model, drt };
    },
  );
  // Observe both branches immediately, including errors before the spectra finish.
  const [x, { model, drt }] = await Promise.all([extras, modelTask]);
  return {
    drtMode,
    model,
    drtModel: drt,
    drtMeasured: x.drtMeasured,
    metrics: x.metrics,
    current: x.current,
  };
}

/**
 * Run a job that uses the pool; `cancel` drops its queued tasks, stops the
 * optimiser at its next step and rejects at once with "cancelled".
 */
function cancellable<T>(run: (group: number, cancelled: () => boolean) => Promise<T>): {
  promise: Promise<T>;
  cancel: () => void;
} {
  const group = nextGroup++;
  let cancelled = false;
  let rejectOuter: (e: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    rejectOuter = reject;
    // Start after the caller has the handle, so a cancel right away wins.
    setTimeout(() => {
      if (cancelled) return;
      run(group, () => cancelled)
        .then((v) => !cancelled && resolve(v))
        .catch((err: Error) => !cancelled && reject(err));
    }, 0);
  });
  return {
    promise,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      getPool().cancel(group);
      rejectOuter(new Error("cancelled"));
    },
  };
}

/**
 * DC resistances with every subset of the present degradation mechanisms
 * removed (one pool task per subset), combined into their shares.
 */
export function counterfactualsAsync(
  structure: Structure,
  params: ModelParams,
): { promise: Promise<Counterfactuals>; cancel: () => void } {
  return cancellable(async (group) => {
    const { mechanisms, cases } = counterfactualCases(structure, params);
    const p = getPool();
    const r = await Promise.all(
      cases.map((c) =>
        p.run<number>(
          {
            type: "dc",
            key: keyOf(c.structure),
            structure: c.structure,
            params: c.params,
            idealGb: c.idealGb,
          } as DcTask,
          group,
        ),
      ),
    );
    return combineCounterfactuals(mechanisms, r);
  });
}

export interface ScenarioRun {
  scenarios: Scenario[];
  freq: number[];
  /** Sample spectra (no Rs / CPE) at `freq`, one per scenario. */
  spectra: SpectrumOut[];
  drt: DrtResult[];
}

/** The degradation scenarios of a sample with their sample spectra and DRTs (none without frequencies). */
export function scenariosAsync(
  structure: Structure,
  params: ModelParams,
  options: ScenarioOptions,
  freq: number[],
  lambda: number,
): { promise: Promise<ScenarioRun>; cancel: () => void } {
  return cancellable(async (group, cancelled) => {
    const p = getPool();
    // A cancel drops only queued jobs; a stage already running must not start the next.
    const stop = () => {
      if (cancelled()) throw new Error("cancelled");
    };
    const scenarios = await p.run<Scenario[]>(
      { type: "scenarios", key: keyOf(structure), structure, params, options } as ScenariosTask,
      group,
    );
    stop();
    if (!freq.length) return { scenarios, freq, spectra: [], drt: [] };
    const out = await Promise.all(
      scenarios.map((sc) => spectra(sc.structure, [sc.params], freq, group, true).then(([z]) => z)),
    );
    stop();
    const drt = await Promise.all(
      out.map((z) => p.run<DrtResult>({ type: "drt", freq, re: z.re, im: z.im, lambda }, group)),
    );
    return { scenarios, freq, spectra: out, drt };
  });
}

/** Macroscopic quantities of a structure, computed on the pool. */
function metricsOf(structure: Structure, params: ModelParams, group: number) {
  return getPool()
    .run<ExtrasOut>(
      {
        type: "extras",
        key: keyOf(structure),
        structure,
        params,
        measured: null,
        lambda: 1,
        currentAt: null,
        drtMode: "cell",
      } as ExtrasTask,
      group,
    )
    .then((x) => x.metrics);
}

/** Run a fit with its model evaluations spread over the pool; `cancel` stops it. */
export function fitAsync(
  req: Omit<FitRequest, "type">,
  onProgress: (p: FitProgress) => void,
): { promise: Promise<FitDone>; cancel: () => void } {
  return cancellable(async (group, cancelled) => {
    const result = await fitImpedanceAsync(
      req.specs,
      req.opts,
      req.data,
      req.settings,
      (params, freq) => spectra(req.structure, params, freq, group),
      { onProgress: (prog) => !cancelled() && onProgress(prog), shouldStop: cancelled },
    );
    const metrics = await metricsOf(req.structure, toModelParams(result.values, req.opts), group);
    return { result, metrics };
  });
}

export interface GlobalFitRequest {
  tabs: GlobalFitTab[];
  modes: Partial<Record<ParamKey, ParamMode>>;
  maxIterations: number;
}

/** Fit several tabs at once with shared parameters, spread over the pool. */
export function globalFitAsync(
  req: GlobalFitRequest,
  onProgress: (p: GlobalFitProgress) => void,
): { promise: Promise<GlobalFitResult>; cancel: () => void } {
  return cancellable((group, cancelled) =>
    fitGlobalAsync(
      req.tabs,
      req.modes,
      req.maxIterations,
      (t, params, freq) => spectra(req.tabs[t].structure, params, freq, group),
      { onProgress: (prog) => !cancelled() && onProgress(prog), shouldStop: cancelled },
    ),
  );
}
