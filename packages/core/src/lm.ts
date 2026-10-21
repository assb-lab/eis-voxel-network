import { solveLinear, zeros } from "./linalg.ts";

/*
 * Bounded Levenberg–Marquardt as a generator: it yields the parameter points
 * whose residual vectors it needs and receives them back, so the same
 * algorithm runs with a synchronous evaluator (tests, main-thread fallback)
 * or an asynchronous one that spreads the points over a worker pool. All
 * points of a Jacobian are requested in one batch.
 */

export interface LmProblem {
  x0: number[];
  lo: number[];
  hi: number[];
  /** Finite-difference step of variable j at point x. */
  step: (x: number[], j: number) => number;
  maxIterations: number;
  shouldStop?: () => boolean;
}

/** Residual vector of a point, or null when the model cannot be evaluated there. */
export type Residual = Float64Array | null;

export type LmEvent =
  | { kind: "eval"; points: number[][] }
  | { kind: "progress"; iteration: number; cost: number; x: number[] };

export interface LmOutcome {
  x: number[];
  r: Float64Array;
  cost: number;
  iterations: number;
  converged: boolean;
  /** JᵀJ at the optimum from central differences (exact invariances stay null directions). */
  jtj: number[][];
}

export type LmGenerator = Generator<LmEvent, LmOutcome, Residual[] | undefined>;

const sumSq = (r: Float64Array) => r.reduce((s, v) => s + v * v, 0);

function normal(J: Float64Array[], r: Float64Array): { JtJ: number[][]; Jtr: number[] } {
  const p = J.length;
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
  return { JtJ, Jtr };
}

export function* levenbergMarquardt(prob: LmProblem): LmGenerator {
  const { lo, hi } = prob;
  const p = prob.x0.length;
  const clamp = (x: number[]) => x.map((v, j) => Math.min(hi[j], Math.max(lo[j], v)));
  const evalPoints = function* (
    points: number[][],
  ): Generator<LmEvent, Residual[], Residual[] | undefined> {
    const res = yield { kind: "eval", points };
    if (!res || res.length !== points.length) throw new Error("Residual batch size mismatch.");
    return res;
  };

  /** Forward probe away from the nearer bound so it stays feasible. */
  const forward = (x0: number[], j: number) => {
    const h = prob.step(x0, j);
    const xs = [...x0];
    xs[j] =
      hi[j] - x0[j] >= x0[j] - lo[j] ? Math.min(hi[j], x0[j] + h) : Math.max(lo[j], x0[j] - h);
    return xs;
  };

  const jacobian = function* (
    x0: number[],
    r0: Float64Array,
    central: boolean,
  ): Generator<LmEvent, Float64Array[], Residual[] | undefined> {
    const cols = Array.from({ length: p }, () => new Float64Array(r0.length));
    const step = Array.from({ length: p }, (_, j) => prob.step(x0, j));
    const useCentral = Array.from(
      { length: p },
      (_, j) => central && x0[j] - step[j] >= lo[j] && x0[j] + step[j] <= hi[j],
    );
    const points: number[][] = [];
    for (let j = 0; j < p; j++) {
      if (useCentral[j]) {
        const xp = [...x0];
        const xm = [...x0];
        xp[j] += step[j];
        xm[j] -= step[j];
        points.push(xp, xm);
      } else points.push(forward(x0, j));
    }
    const res = yield* evalPoints(points);
    const retry: number[] = [];
    let k = 0;
    for (let j = 0; j < p; j++) {
      if (useCentral[j]) {
        const rp = res[k++];
        const rm = res[k++];
        if (rp && rm)
          for (let i = 0; i < r0.length; i++) cols[j][i] = (rp[i] - rm[i]) / (2 * step[j]);
        else retry.push(j);
      } else {
        const xs = points[k];
        const rs = res[k++];
        const h = xs[j] - x0[j];
        if (rs) for (let i = 0; i < r0.length; i++) cols[j][i] = (rs[i] - r0[i]) / h;
      }
    }
    if (retry.length) {
      const pts = retry.map((j) => forward(x0, j));
      const rr = yield* evalPoints(pts);
      retry.forEach((j, n) => {
        const rs = rr[n];
        const h = pts[n][j] - x0[j];
        if (rs) for (let i = 0; i < r0.length; i++) cols[j][i] = (rs[i] - r0[i]) / h;
      });
    }
    return cols;
  };

  let x = clamp(prob.x0);
  const [r0] = yield* evalPoints([x]);
  if (!r0) throw new Error("Model evaluation failed for the initial parameters.");
  let r = r0;
  let cost = sumSq(r);
  let lambda = 1e-2;
  let iterations = 0;
  let converged = p === 0;
  // Consecutive iterations with negligible progress (e.g. creeping along a bound).
  let stalled = 0;

  while (!converged && iterations < prob.maxIterations) {
    if (prob.shouldStop?.()) break;
    iterations++;
    const J = yield* jacobian(x, r, false);
    const { JtJ, Jtr } = normal(J, r);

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
      const [rn] = yield* evalPoints([xn]);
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
    yield { kind: "progress", iteration: iterations, cost, x };
    if (!improved) {
      converged = true;
      break;
    }
  }

  const jtj = p > 0 ? normal(yield* jacobian(x, r, true), r).JtJ : [];
  return { x, r, cost, iterations, converged, jtj };
}

/** Drive the generator with a synchronous evaluator. */
export function runLm(
  gen: LmGenerator,
  evaluate: (points: number[][]) => Residual[],
  onProgress?: (e: Extract<LmEvent, { kind: "progress" }>) => void,
): LmOutcome {
  let next = gen.next();
  while (!next.done) {
    const ev = next.value;
    if (ev.kind === "eval") next = gen.next(evaluate(ev.points));
    else {
      onProgress?.(ev);
      next = gen.next(undefined);
    }
  }
  return next.value;
}

/** Drive the generator with an asynchronous (e.g. parallel) evaluator. */
export async function runLmAsync(
  gen: LmGenerator,
  evaluate: (points: number[][]) => Promise<Residual[]>,
  onProgress?: (e: Extract<LmEvent, { kind: "progress" }>) => void,
): Promise<LmOutcome> {
  let next = gen.next();
  while (!next.done) {
    const ev = next.value;
    if (ev.kind === "eval") next = gen.next(await evaluate(ev.points));
    else {
      onProgress?.(ev);
      next = gen.next(undefined);
    }
  }
  return next.value;
}
