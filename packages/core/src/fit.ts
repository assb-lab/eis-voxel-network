import { invert, solveLinear, zeros } from "./linalg.ts";
import type { ModelParams, Structure } from "./model.ts";
import { buildNetwork, totalImpedance } from "./solver.ts";

/** Numeric model parameters that can be fitted. */
export const PARAM_KEYS = [
  "sigmaBulk",
  "epsBulk",
  "sigmaGb",
  "epsGb",
  "delta",
  "epsVoid",
  "area",
  "thickness",
  "particleSize",
  "rs",
  "cpeQ",
  "cpeN",
] as const;
export type ParamKey = (typeof PARAM_KEYS)[number];

/** Parameters optimised on a linear scale; all others are optimised as log10. */
const LINEAR: ReadonlySet<ParamKey> = new Set<ParamKey>(["rs", "cpeN"]);

export interface ParamSpec {
  value: number;
  fit: boolean;
  min: number;
  max: number;
}
export type ParamSpecs = Record<ParamKey, ParamSpec>;

export interface ModelOptions {
  cellsPerParticle: number;
  autoGb: boolean;
  /** Include the electrode CPE (otherwise Q is forced to 0). */
  useCpe: boolean;
}

export type Weighting = "modulus" | "proportional" | "unit";

export interface FitSettings {
  weighting: Weighting;
  fMin: number;
  fMax: number;
  maxIterations: number;
}

export interface ImpedanceData {
  freq: ArrayLike<number>;
  re: ArrayLike<number>;
  im: ArrayLike<number>;
}

export interface FitResult {
  values: Record<ParamKey, number>;
  /** 1σ standard errors of fitted parameters (absolute, same unit as the value). */
  stdErr: Partial<Record<ParamKey, number>>;
  /** Weighted sum of squared residuals divided by degrees of freedom. */
  chi2: number;
  iterations: number;
  converged: boolean;
  points: number;
}

export interface FitProgress {
  iteration: number;
  chi2: number;
  values: Record<ParamKey, number>;
}

export function toModelParams(values: Record<ParamKey, number>, opts: ModelOptions): ModelParams {
  return {
    ...values,
    cpeQ: opts.useCpe ? values.cpeQ : 0,
    cellsPerParticle: opts.cellsPerParticle,
    autoGb: opts.autoGb,
  };
}

export function specValues(specs: ParamSpecs): Record<ParamKey, number> {
  const out = {} as Record<ParamKey, number>;
  for (const k of PARAM_KEYS) out[k] = specs[k].value;
  return out;
}

function toX(k: ParamKey, v: number): number {
  return LINEAR.has(k) ? v : Math.log10(Math.max(v, 1e-300));
}

function fromX(k: ParamKey, x: number): number {
  return LINEAR.has(k) ? x : Math.pow(10, x);
}

/** Select the data points inside [fMin, fMax]. */
export function selectRange(data: ImpedanceData, fMin: number, fMax: number): ImpedanceData {
  const f: number[] = [];
  const re: number[] = [];
  const im: number[] = [];
  for (let i = 0; i < data.freq.length; i++) {
    const fi = data.freq[i];
    if (
      Number.isFinite(fi) &&
      fi > 0 &&
      fi >= fMin &&
      fi <= fMax &&
      Number.isFinite(data.re[i]) &&
      Number.isFinite(data.im[i])
    ) {
      f.push(fi);
      re.push(data.re[i]);
      im.push(data.im[i]);
    }
  }
  return { freq: f, re, im };
}

/**
 * Complex non-linear least squares fit of the voxel network to impedance data
 * (Levenberg–Marquardt, bounded, forward-difference Jacobian).
 */
export function fitImpedance(
  structure: Structure,
  specs: ParamSpecs,
  opts: ModelOptions,
  data: ImpedanceData,
  settings: FitSettings,
  hooks: { onProgress?: (p: FitProgress) => void; shouldStop?: () => boolean } = {},
): FitResult {
  const d = selectRange(data, settings.fMin, settings.fMax);
  const m = d.freq.length;
  if (m < 3) throw new Error("At least three valid data points are required in the fit range.");
  if (!Number.isInteger(settings.maxIterations) || settings.maxIterations < 1)
    throw new Error("The iteration limit must be a positive integer.");
  for (const k of PARAM_KEYS) {
    const s = specs[k];
    if (!Number.isFinite(s.value)) throw new Error(`Invalid value for ${k}.`);
    if (!s.fit || (!opts.useCpe && (k === "cpeQ" || k === "cpeN"))) continue;
    if (
      !Number.isFinite(s.min) ||
      !Number.isFinite(s.max) ||
      s.min > s.max ||
      (!LINEAR.has(k) && s.min <= 0)
    )
      throw new Error(`Invalid fit bounds for ${k}.`);
  }
  // The CPE parameters are meaningless when the electrode element is disabled.
  const free = PARAM_KEYS.filter(
    (k) =>
      specs[k].fit &&
      specs[k].min < specs[k].max &&
      (opts.useCpe || (k !== "cpeQ" && k !== "cpeN")),
  );
  if (2 * m <= free.length) throw new Error("The fit needs more residuals than free parameters.");
  const values = specValues(specs);
  for (const k of PARAM_KEYS)
    if (
      specs[k].fit &&
      specs[k].min === specs[k].max &&
      (opts.useCpe || (k !== "cpeQ" && k !== "cpeN"))
    )
      values[k] = specs[k].min;
  const net = buildNetwork(structure, opts);

  // Weights per residual component.
  const wRe = new Float64Array(m);
  const wIm = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const mod = Math.hypot(d.re[i], d.im[i]) || 1;
    if (settings.weighting === "unit") {
      wRe[i] = wIm[i] = 1;
    } else if (settings.weighting === "proportional") {
      wRe[i] = 1 / Math.max(Math.abs(d.re[i]), 1e-3 * mod);
      wIm[i] = 1 / Math.max(Math.abs(d.im[i]), 1e-3 * mod);
    } else {
      wRe[i] = wIm[i] = 1 / mod;
    }
  }

  const lo = free.map((k) => toX(k, specs[k].min));
  const hi = free.map((k) => toX(k, specs[k].max));
  const clamp = (x: number[]) => x.map((v, j) => Math.min(hi[j], Math.max(lo[j], v)));

  const residuals = (x: number[]): Float64Array | null => {
    const v = { ...values };
    free.forEach((k, j) => (v[k] = fromX(k, x[j])));
    const z = totalImpedance(net, toModelParams(v, opts), d.freq);
    const r = new Float64Array(2 * m);
    for (let i = 0; i < m; i++) {
      r[2 * i] = (z.re[i] - d.re[i]) * wRe[i];
      r[2 * i + 1] = (z.im[i] - d.im[i]) * wIm[i];
      if (!Number.isFinite(r[2 * i]) || !Number.isFinite(r[2 * i + 1])) return null;
    }
    return r;
  };
  const sumSq = (r: Float64Array) => r.reduce((s, v) => s + v * v, 0);
  const valuesOf = (x: number[]) => {
    const v = { ...values };
    free.forEach((k, j) => (v[k] = fromX(k, x[j])));
    return v;
  };

  let x = clamp(free.map((k) => toX(k, specs[k].value)));
  let r = residuals(x);
  if (!r) throw new Error("Model evaluation failed for the initial parameters.");
  let cost = sumSq(r);
  const dof = Math.max(1, 2 * m - free.length);
  const p = free.length;
  let lambda = 1e-2;
  let iterations = 0;
  let converged = p === 0;
  let J: Float64Array[] = [];
  // Consecutive iterations with negligible progress (e.g. creeping along a bound).
  let stalled = 0;

  const jacobian = (x0: number[], r0: Float64Array): Float64Array[] => {
    const cols: Float64Array[] = [];
    for (let j = 0; j < p; j++) {
      const k = free[j];
      const h = LINEAR.has(k)
        ? 1e-6 * Math.max(Math.abs(x0[j]), (hi[j] - lo[j]) * 1e-3, 1e-9)
        : 1e-5;
      const xs = [...x0];
      // Step away from the nearer bound so the probe stays feasible.
      xs[j] =
        hi[j] - x0[j] >= x0[j] - lo[j] ? Math.min(hi[j], x0[j] + h) : Math.max(lo[j], x0[j] - h);
      const step = xs[j] - x0[j];
      const rs = residuals(xs);
      const col = new Float64Array(r0.length);
      if (rs) for (let i = 0; i < r0.length; i++) col[i] = (rs[i] - r0[i]) / step;
      cols.push(col);
    }
    return cols;
  };

  while (!converged && iterations < settings.maxIterations) {
    if (hooks.shouldStop?.()) break;
    iterations++;
    J = jacobian(x, r);
    const JtJ: number[][] = [];
    const Jtr: number[] = [];
    for (let a = 0; a < p; a++) {
      JtJ.push(zeros(p));
      let s = 0;
      for (let i = 0; i < r.length; i++) s += J[a][i] * r[i];
      Jtr.push(s);
      for (let b = 0; b <= a; b++) {
        let t = 0;
        for (let i = 0; i < r.length; i++) t += J[a][i] * J[b][i];
        JtJ[a][b] = t;
      }
    }
    for (let a = 0; a < p; a++) for (let b = a + 1; b < p; b++) JtJ[a][b] = JtJ[b][a];

    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = JtJ.map((row, a) =>
        row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-12) : v)),
      );
      const delta = solveLinear(
        A,
        Jtr.map((v) => -v),
      );
      if (!delta) {
        lambda *= 10;
        continue;
      }
      const xn = clamp(x.map((v, j) => v + delta[j]));
      const rn = residuals(xn);
      const cn = rn ? sumSq(rn) : Infinity;
      if (rn && cn < cost) {
        const rel = (cost - cn) / Math.max(cost, 1e-300);
        const stepSize = Math.max(...xn.map((v, j) => Math.abs(v - x[j])));
        x = xn;
        r = rn;
        cost = cn;
        lambda = Math.max(lambda / 3, 1e-9);
        improved = true;
        // Relative cost decrease / step tolerances (cf. MINPACK ftol, xtol).
        stalled = rel < 1e-5 ? stalled + 1 : 0;
        if (rel < 1e-8 || stepSize < 1e-8 || stalled >= 4) converged = true;
        break;
      }
      lambda *= 4;
      if (lambda > 1e12) break;
    }
    hooks.onProgress?.({ iteration: iterations, chi2: cost / dof, values: valuesOf(x) });
    if (!improved) {
      converged = true;
      break;
    }
  }

  // Standard errors from the covariance at the optimum.
  const stdErr: Partial<Record<ParamKey, number>> = {};
  if (p > 0) {
    J = jacobian(x, r);
    const JtJ = Array.from({ length: p }, (_, a) =>
      Array.from({ length: p }, (_, b) => {
        let t = 0;
        for (let i = 0; i < r.length; i++) t += J[a][i] * J[b][i];
        return t;
      }),
    );
    const cov = invert(JtJ);
    const s2 = cost / dof;
    free.forEach((k, j) => {
      const varX = cov ? cov[j][j] * s2 : NaN;
      const sx = varX >= 0 ? Math.sqrt(varX) : NaN;
      stdErr[k] = LINEAR.has(k) ? sx : fromX(k, x[j]) * Math.LN10 * sx;
    });
  }

  return {
    values: valuesOf(x),
    stdErr,
    chi2: cost / dof,
    iterations,
    converged,
    points: m,
  };
}
