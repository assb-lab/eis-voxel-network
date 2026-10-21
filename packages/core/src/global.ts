import {
  PARAM_KEYS,
  prepareFit,
  type FitSettings,
  type FitSetup,
  type ImpedanceData,
  type ModelOptions,
  type ParamKey,
  type ParamSpecs,
} from "./fit.ts";
import { areaSpecificGb, combinationVariance, linearizedCovariance } from "./identifiability.ts";
import {
  levenbergMarquardt,
  runLm,
  runLmAsync,
  type LmGenerator,
  type LmOutcome,
  type Residual,
} from "./lm.ts";
import type { ModelParams, Structure } from "./model.ts";
import { buildNetwork, totalImpedance } from "./solver.ts";

/*
 * Fit several spectra at once (e.g. the pressure tabs of a loading series)
 * with some parameters shared by all of them. Sharing the local material
 * constants and letting only the structure (and the electrode) differ tests
 * whether the structure alone explains the pressure dependence.
 */

/** "shared": one value for all tabs; "individual": one per tab; absent: fixed at each tab's value. */
export type ParamMode = "shared" | "individual";

export interface GlobalFitTab {
  structure: Structure;
  specs: ParamSpecs;
  opts: ModelOptions;
  data: ImpedanceData;
  /** Frequency range and weighting of this tab (the iteration limit is global). */
  settings: FitSettings;
}

export interface GlobalFitResult {
  /** Fitted values of every tab (shared ones equal across tabs). */
  values: Record<ParamKey, number>[];
  /** 1σ errors: shared parameters (same in every tab) and each tab's individual ones. */
  stdErr: Partial<Record<ParamKey, number>>[];
  /** Weighted residual sum of squares per tab, and in total. */
  ssr: number[];
  totalSsr: number;
  /** Total SSR / (residuals − identifiable directions). */
  chi2: number;
  iterations: number;
  converged: boolean;
  /** Labels "key" (shared) or "key@tab" (individual) along null directions. */
  degenerate: string[][];
  condition: number;
  /** Common area-specific GB values, only when σ_GB, ε_GB and δ are common. */
  gbAreal?: { rGbA: number; cGbA: number; rErr: number; cErr: number };
  /** Per-tab area quantities, including each tab's δ and its covariance. */
  gbArealByTab?: NonNullable<GlobalFitResult["gbAreal"]>[];
}

export interface GlobalFitProgress {
  iteration: number;
  chi2: number;
}

interface Layout {
  setups: FitSetup[];
  /** Global variable j: its parameter, and the tab it belongs to (-1 for shared). */
  vars: { key: ParamKey; tab: number }[];
  /** For tab t, the global index of each of its free variables. */
  map: number[][];
  x0: number[];
  lo: number[];
  hi: number[];
  labels: string[];
}

function layout(tabs: GlobalFitTab[], modes: Partial<Record<ParamKey, ParamMode>>): Layout {
  if (!tabs.length) throw new Error("Select at least one tab with data.");
  const ref = tabs[0].specs;
  const sharedKeys = PARAM_KEYS.filter((k) => modes[k] === "shared");
  // Each tab fits its individual parameters and the shared ones (with the first tab's
  // start value and bounds); everything else stays at the tab's own value.
  const setups = tabs.map((t) => {
    const specs = {} as ParamSpecs;
    for (const k of PARAM_KEYS) {
      const mode = modes[k];
      specs[k] =
        mode === "shared"
          ? { ...ref[k], fit: true }
          : { ...t.specs[k], fit: mode === "individual" };
    }
    return prepareFit(specs, t.opts, t.data, t.settings);
  });
  const vars: Layout["vars"] = [];
  const sharedIndex = new Map<ParamKey, number>();
  for (const k of sharedKeys)
    if (setups.some((s) => s.free.includes(k))) {
      sharedIndex.set(k, vars.length);
      vars.push({ key: k, tab: -1 });
    }
  const map = setups.map((s, t) =>
    s.free.map((k) => {
      const shared = sharedIndex.get(k);
      if (shared !== undefined) return shared;
      vars.push({ key: k, tab: t });
      return vars.length - 1;
    }),
  );
  // Start values and bounds from the first tab that uses each variable.
  const x0: number[] = Array.from({ length: vars.length }, () => NaN);
  const lo = [...x0];
  const hi = [...x0];
  setups.forEach((s, t) =>
    map[t].forEach((g, j) => {
      if (!Number.isNaN(x0[g])) return;
      x0[g] = s.x0[j];
      lo[g] = s.lo[j];
      hi[g] = s.hi[j];
    }),
  );
  const labels = vars.map((v) => (v.tab < 0 ? v.key : `${v.key}@${v.tab}`));
  return { setups, vars, map, x0, lo, hi, labels };
}

function generator(L: Layout, maxIterations: number, shouldStop?: () => boolean): LmGenerator {
  return levenbergMarquardt({
    x0: L.x0,
    lo: L.lo,
    hi: L.hi,
    step: (x, g) => {
      // Use the step rule of the first tab that has this variable.
      for (let t = 0; t < L.setups.length; t++) {
        const j = L.map[t].indexOf(g);
        if (j >= 0) return L.setups[t].step(tabX(L, t, x), j);
      }
      return 1e-5;
    },
    maxIterations,
    shouldStop,
  });
}

function tabX(L: Layout, t: number, x: number[]): number[] {
  return L.map[t].map((g) => x[g]);
}

/**
 * Residuals of global points, reusing tab residuals that a point leaves
 * unchanged (a probe of one tab's parameter recomputes only that tab).
 */
class ResidualCache {
  private cache: Map<string, Residual>[];
  private L: Layout;
  constructor(L: Layout) {
    this.L = L;
    this.cache = L.setups.map(() => new Map());
  }

  /** Tab points not yet evaluated, grouped per tab. */
  missing(points: number[][]): number[][][] {
    const out = this.L.setups.map(() => [] as number[][]);
    const seen = this.L.setups.map(() => new Set<string>());
    // Evict only between batches, retaining every key this batch will assemble.
    // Clearing while storing a large/long-running batch loses valid residuals
    // and turns unchanged tab points into failed model evaluations.
    const needed = this.L.setups.map(
      (_, t) => new Set(points.map((x) => tabX(this.L, t, x).join())),
    );
    this.cache.forEach((cache, t) => {
      for (const key of cache.keys()) if (!needed[t].has(key)) cache.delete(key);
    });
    for (const x of points)
      this.L.setups.forEach((_, t) => {
        const xt = tabX(this.L, t, x);
        const k = xt.join();
        if (!this.cache[t].has(k) && !seen[t].has(k)) {
          seen[t].add(k);
          out[t].push(xt);
        }
      });
    return out;
  }

  store(t: number, xt: number[], r: Residual): void {
    this.cache[t].set(xt.join(), r);
  }

  assemble(points: number[][]): Residual[] {
    return points.map((x) => {
      const parts: Float64Array[] = [];
      for (let t = 0; t < this.L.setups.length; t++) {
        const r = this.cache[t].get(tabX(this.L, t, x).join());
        if (!r) return null;
        parts.push(r);
      }
      const out = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) {
        out.set(p, o);
        o += p.length;
      }
      return out;
    });
  }
}

function finish(L: Layout, out: LmOutcome): GlobalFitResult {
  const values = L.setups.map((s, t) => s.valuesOf(tabX(L, t, out.x)));
  // Residuals per tab at the optimum.
  const ssr: number[] = [];
  let o = 0;
  for (const s of L.setups) {
    const n = 2 * s.data.freq.length;
    let sum = 0;
    for (let i = o; i < o + n; i++) sum += out.r[i] ** 2;
    ssr.push(sum);
    o += n;
  }
  const residuals = out.r.length;
  const stdErr: Partial<Record<ParamKey, number>>[] = L.setups.map(() => ({}));
  let degenerate: string[][] = [];
  let condition = 1;
  let dof = Math.max(1, residuals - L.vars.length);
  let gbAreal: GlobalFitResult["gbAreal"];
  let gbArealByTab: GlobalFitResult["gbArealByTab"];
  if (L.vars.length) {
    // Labels stand in for parameter keys: they only name the variables in the diagnostics.
    const lc = linearizedCovariance(out.jtj, L.labels as unknown as ParamKey[]);
    degenerate = lc.diagnostics.degenerate as unknown as string[][];
    condition = lc.diagnostics.condition;
    dof = Math.max(1, residuals - lc.rank);
    const s2 = out.cost / dof;
    const unit = (g: number) => L.vars.map((_, i) => +(i === g));
    L.vars.forEach((v, g) => {
      const sx = Math.sqrt(combinationVariance(lc, unit(g)) * s2);
      L.setups.forEach((s, t) => {
        if (v.tab >= 0 && v.tab !== t) return;
        if (!s.free.includes(v.key)) return;
        const linear = v.key === "rs" || v.key === "cpeN";
        stdErr[t][v.key] = linear ? sx : values[t][v.key] * Math.LN10 * sx;
      });
    });
    const shared = (k: ParamKey) => L.vars.findIndex((v) => v.key === k && v.tab < 0);
    const [is, ie] = [shared("sigmaGb"), shared("epsGb")];
    if (is >= 0 && ie >= 0) {
      const g = (w: [number, number][]) => L.vars.map((_, i) => w.find(([j]) => j === i)?.[1] ?? 0);
      const rel = (w: [number, number][]) =>
        Math.LN10 * Math.sqrt(combinationVariance(lc, g(w)) * s2);
      gbArealByTab = values.map((v, t) => {
        const id = L.vars.findIndex((x) => x.key === "delta" && (x.tab < 0 || x.tab === t));
        const a = areaSpecificGb(v);
        return {
          ...a,
          rErr:
            a.rGbA *
            rel(
              id >= 0
                ? [
                    [id, 1],
                    [is, -1],
                  ]
                : [[is, -1]],
            ),
          cErr:
            a.cGbA *
            rel(
              id >= 0
                ? [
                    [ie, 1],
                    [id, -1],
                  ]
                : [[ie, 1]],
            ),
        };
      });
      const individualDelta = L.vars.some((v) => v.key === "delta" && v.tab >= 0);
      if (!individualDelta && values.every((v) => v.delta === values[0].delta))
        gbAreal = gbArealByTab[0];
    }
  }
  return {
    values,
    stdErr,
    ssr,
    totalSsr: out.cost,
    chi2: out.cost / dof,
    iterations: out.iterations,
    converged: out.converged,
    degenerate,
    condition,
    gbAreal,
    gbArealByTab,
  };
}

function progressOf(L: Layout, iteration: number, cost: number): GlobalFitProgress {
  const n = L.setups.reduce((s, x) => s + 2 * x.data.freq.length, 0);
  return { iteration, chi2: cost / Math.max(1, n - L.vars.length) };
}

/** Global fit on one thread (tests and fallback). */
export function fitGlobal(
  tabs: GlobalFitTab[],
  modes: Partial<Record<ParamKey, ParamMode>>,
  maxIterations: number,
  hooks: { onProgress?: (p: GlobalFitProgress) => void; shouldStop?: () => boolean } = {},
): GlobalFitResult {
  const L = layout(tabs, modes);
  const nets = tabs.map((t) => buildNetwork(t.structure, t.opts));
  const cache = new ResidualCache(L);
  const out = runLm(
    generator(L, maxIterations, hooks.shouldStop),
    (points) => {
      cache.missing(points).forEach((xs, t) =>
        xs.forEach((xt) => {
          const s = L.setups[t];
          cache.store(t, xt, s.residualsOf(totalImpedance(nets[t], s.paramsOf(xt), s.data.freq)));
        }),
      );
      return cache.assemble(points);
    },
    (e) => hooks.onProgress?.(progressOf(L, e.iteration, e.cost)),
  );
  return finish(L, out);
}

/**
 * Global fit with an asynchronous evaluator: `spectra(t, params, freq)` returns the
 * total impedance of tab t for each parameter set (e.g. from a worker pool).
 */
export async function fitGlobalAsync(
  tabs: GlobalFitTab[],
  modes: Partial<Record<ParamKey, ParamMode>>,
  maxIterations: number,
  spectra: (
    tab: number,
    params: ModelParams[],
    freq: number[],
  ) => Promise<{ re: ArrayLike<number>; im: ArrayLike<number> }[]>,
  hooks: { onProgress?: (p: GlobalFitProgress) => void; shouldStop?: () => boolean } = {},
): Promise<GlobalFitResult> {
  const L = layout(tabs, modes);
  const cache = new ResidualCache(L);
  const out = await runLmAsync(
    generator(L, maxIterations, hooks.shouldStop),
    async (points) => {
      const missing = cache.missing(points);
      await Promise.all(
        missing.map(async (xs, t) => {
          if (!xs.length) return;
          const s = L.setups[t];
          const zs = await spectra(t, xs.map(s.paramsOf), s.data.freq);
          xs.forEach((xt, i) => cache.store(t, xt, s.residualsOf(zs[i])));
        }),
      );
      return cache.assemble(points);
    },
    (e) => hooks.onProgress?.(progressOf(L, e.iteration, e.cost)),
  );
  return finish(L, out);
}
