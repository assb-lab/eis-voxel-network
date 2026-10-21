import { solveLinear, zeros } from "./linalg.ts";

export type DrtMode = "cell" | "sample";

/**
 * Non-negative least squares on the normal equations (Bro & de Jong's fast
 * NNLS): minimise ‖A x − b‖² s.t. x ≥ 0, given AtA = AᵀA and Atb = Aᵀb.
 */
export function nnls(AtA: number[][], Atb: number[], maxIter = 500): number[] {
  const n = Atb.length;
  const x = zeros(n);
  const passive = Array.from({ length: n }, () => false);
  const grad = () => Atb.map((v, i) => v - AtA[i].reduce((s, a, j) => s + a * x[j], 0));
  const solveP = (): number[] => {
    const idx = passive.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    const sub = idx.map((i) => idx.map((j) => AtA[i][j]));
    const rhs = idx.map((i) => Atb[i]);
    const zp = solveLinear(sub, rhs) ?? rhs.map(() => 0);
    const z = zeros(n);
    idx.forEach((i, k) => (z[i] = zp[k]));
    return z;
  };
  const tol = 1e-12 * Math.max(1, ...AtA.map((r, i) => Math.abs(r[i])));
  let w = grad();
  for (let outer = 0; outer < maxIter; outer++) {
    let best = -1;
    let bestW = tol;
    for (let i = 0; i < n; i++)
      if (!passive[i] && w[i] > bestW) {
        bestW = w[i];
        best = i;
      }
    if (best < 0) break;
    passive[best] = true;
    for (let inner = 0; inner < maxIter; inner++) {
      const z = solveP();
      let ok = true;
      for (let i = 0; i < n; i++) if (passive[i] && z[i] <= 0) ok = false;
      if (ok) {
        for (let i = 0; i < n; i++) x[i] = z[i];
        break;
      }
      let alpha = Infinity;
      for (let i = 0; i < n; i++)
        if (passive[i] && z[i] <= 0) alpha = Math.min(alpha, x[i] / (x[i] - z[i]));
      for (let i = 0; i < n; i++) x[i] += alpha * (z[i] - x[i]);
      for (let i = 0; i < n; i++)
        if (passive[i] && x[i] <= 1e-15) {
          passive[i] = false;
          x[i] = 0;
        }
    }
    w = grad();
  }
  return x;
}

export interface DrtOptions {
  /** Regularisation parameter λ (dimensionless). */
  lambda: number;
  pointsPerDecade: number;
  /** Decades the τ grid extends beyond the measured frequency range. */
  extend: number;
  /** Fit a series capacitor (blocking electrode) alongside the DRT. */
  seriesCapacitor: boolean;
  weighting: "modulus" | "unit";
}

export const DEFAULT_DRT: DrtOptions = {
  lambda: 1e-3,
  pointsPerDecade: 10,
  extend: 1,
  seriesCapacitor: true,
  weighting: "modulus",
};

export interface DrtResult {
  tau: Float64Array;
  /** γ(ln τ) in Ω: Z(ω) = R∞ + ∫ γ / (1 + jωτ) d ln τ. */
  gamma: Float64Array;
  rInf: number;
  /** Series capacitance [F] (Infinity if none). */
  cSeries: number;
  /** Reconstructed impedance at the input frequencies. */
  fitRe: Float64Array;
  fitIm: Float64Array;
}

/**
 * Distribution of relaxation times by Tikhonov regularisation (second
 * derivative) with non-negativity, using piecewise-constant γ on a log τ grid.
 */
export function computeDrt(
  freq: ArrayLike<number>,
  re: ArrayLike<number>,
  im: ArrayLike<number>,
  options: Partial<DrtOptions> = {},
): DrtResult {
  const o = { ...DEFAULT_DRT, ...options };
  const m = freq.length;
  let fMin = Infinity;
  let fMax = 0;
  let zScale = 0;
  for (let i = 0; i < m; i++) {
    fMin = Math.min(fMin, freq[i]);
    fMax = Math.max(fMax, freq[i]);
    zScale = Math.max(zScale, Math.hypot(re[i], im[i]));
  }
  zScale ||= 1;
  const lnTauMin = Math.log(1 / (2 * Math.PI * fMax)) - o.extend * Math.LN10;
  const lnTauMax = Math.log(1 / (2 * Math.PI * fMin)) + o.extend * Math.LN10;
  const M = Math.max(8, Math.round(((lnTauMax - lnTauMin) / Math.LN10) * o.pointsPerDecade) + 1);
  const dln = (lnTauMax - lnTauMin) / (M - 1);
  const tau = new Float64Array(M);
  for (let k = 0; k < M; k++) tau[k] = Math.exp(lnTauMin + k * dln);

  // Unknowns u (all ≥ 0, scaled by zScale): [R∞, (1/(C ω0) term), R_1..R_M]
  const off = o.seriesCapacitor ? 2 : 1;
  const n = M + off;
  const rows: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < m; i++) {
    const w = 2 * Math.PI * freq[i];
    const wt = o.weighting === "modulus" ? 1 / (Math.hypot(re[i], im[i]) || 1) : 1 / zScale;
    const rRow = zeros(n);
    const iRow = zeros(n);
    rRow[0] = zScale * wt;
    // Series capacitor: Z = −j / (ωC) with u1 = 1 / (C · zScale · 2π fMin)
    if (o.seriesCapacitor) iRow[1] = -((2 * Math.PI * fMin) / w) * zScale * wt;
    for (let k = 0; k < M; k++) {
      const x = w * tau[k];
      const den = 1 + x * x;
      rRow[off + k] = (zScale * wt) / den;
      iRow[off + k] = (-zScale * wt * x) / den;
    }
    rows.push(rRow, iRow);
    rhs.push(re[i] * wt, im[i] * wt);
  }
  const sl = Math.sqrt(o.lambda);
  for (let k = 0; k < M; k++) {
    const row = zeros(n);
    if (k === 0 || k === M - 1) {
      row[off + k] = sl;
    } else {
      row[off + k - 1] = sl;
      row[off + k] = -2 * sl;
      row[off + k + 1] = sl;
    }
    rows.push(row);
    rhs.push(0);
  }
  const AtA = Array.from({ length: n }, () => zeros(n));
  const Atb = zeros(n);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let a = 0; a < n; a++) {
      const va = row[a];
      if (va === 0) continue;
      Atb[a] += va * rhs[r];
      for (let b = 0; b < n; b++) AtA[a][b] += va * row[b];
    }
  }
  const u = nnls(AtA, Atb);

  const gamma = new Float64Array(M);
  for (let k = 0; k < M; k++) gamma[k] = (u[off + k] * zScale) / dln;
  const rInf = u[0] * zScale;
  const cInv = o.seriesCapacitor ? u[1] * zScale * 2 * Math.PI * fMin : 0;
  const fitRe = new Float64Array(m);
  const fitIm = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const w = 2 * Math.PI * freq[i];
    let zr = rInf;
    let zi = cInv > 0 ? -cInv / w : 0;
    for (let k = 0; k < M; k++) {
      const x = w * tau[k];
      const R = gamma[k] * dln;
      zr += R / (1 + x * x);
      zi -= (R * x) / (1 + x * x);
    }
    fitRe[i] = zr;
    fitIm[i] = zi;
  }
  return { tau, gamma, rInf, cSeries: cInv > 0 ? 1 / cInv : Infinity, fitRe, fitIm };
}
