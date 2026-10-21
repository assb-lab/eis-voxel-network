import type { ParamKey } from "./fit.ts";
import { symmetricEigen, zeros } from "./linalg.ts";
import { EPS0, GB, type Structure } from "./model.ts";

/*
 * Parameter combinations the impedance cannot resolve.
 *
 * Exact invariances of the model (log scale):
 * - (δ, σ_GB, ε_GB) → a·(δ, σ_GB, ε_GB): a face boundary is δ / [d²(σ_GB + iωε₀ε_GB)].
 * - (D_p, δ) → b·(D_p, δ): every element scales as 1/b and the grid-to-sample factor as b.
 * - (L, A) → c·(L, A): the sample impedance depends on L/A only.
 * Combining the first two, (D_p, σ_GB, ε_GB) is invariant as well. Legacy GB voxels
 * break the δ invariances (their along-layer cross-section is δ·d).
 */

export interface InvariantGroup {
  id: "gbScale" | "gbGeometry" | "voxelScale" | "sampleScale";
  keys: ParamKey[];
}

const GROUPS: (InvariantGroup & { faceGbOnly: boolean })[] = [
  { id: "gbScale", keys: ["delta", "sigmaGb", "epsGb"], faceGbOnly: true },
  { id: "gbGeometry", keys: ["particleSize", "sigmaGb", "epsGb"], faceGbOnly: true },
  { id: "voxelScale", keys: ["particleSize", "delta"], faceGbOnly: false },
  { id: "sampleScale", keys: ["area", "thickness"], faceGbOnly: false },
];

/** Invariant groups whose parameters are all free, so the fit cannot determine them. */
export function structuralDegeneracies(free: readonly ParamKey[], s: Structure): InvariantGroup[] {
  const legacy = s.cells.includes(GB);
  return GROUPS.filter(
    (g) => !(g.faceGbOnly && legacy) && g.keys.every((k) => free.includes(k)),
  ).map(({ id, keys }) => ({ id, keys }));
}

/** Area-specific boundary resistance δ/σ_GB [Ω m²] and capacitance ε₀ε_GB/δ [F m⁻²]. */
export function areaSpecificGb(v: { delta: number; sigmaGb: number; epsGb: number }): {
  rGbA: number;
  cGbA: number;
} {
  return { rGbA: v.delta / v.sigmaGb, cGbA: (EPS0 * v.epsGb) / v.delta };
}

export interface Identifiability {
  /** Ratio of the largest to the smallest singular value of the scaled Jacobian. */
  condition: number;
  /** Disjoint parameter sets along which the residuals do not change. */
  degenerate: ParamKey[][];
}

export interface LinearizedCovariance {
  /** Covariance of the optimiser variables (pseudo-inverse of JᵀJ, not yet scaled by χ²). */
  cov: number[][];
  /** Unit null directions in the optimiser variables. */
  nulls: number[][];
  diagnostics: Identifiability;
}

/** Singular values below this fraction of the largest are treated as zero. */
const NULL_TOL = 1e-4;
/** A parameter takes part in a null direction when its component exceeds this. */
const INVOLVED = 0.1;

/**
 * Pseudo-inverse covariance and null space of JᵀJ. The columns are scaled to
 * unit norm first so the diagnostic does not depend on parameter units.
 */
export function linearizedCovariance(
  JtJ: number[][],
  keys: readonly ParamKey[],
): LinearizedCovariance {
  const p = keys.length;
  const scale = JtJ.map((row, j) => Math.sqrt(Math.max(row[j], 0)));
  const live = scale.map((s) => s > 0);
  const N = JtJ.map((row, a) =>
    row.map((v, b) => (live[a] && live[b] ? v / (scale[a] * scale[b]) : 0)),
  );
  const { values, vectors } = symmetricEigen(N);
  const top = Math.max(values[0], 1e-300);
  const cov = Array.from({ length: p }, () => zeros(p));
  const nulls: number[][] = [];
  let smallest = Infinity;
  values.forEach((lam, i) => {
    const u = vectors[i];
    const sv = Math.sqrt(Math.max(lam, 0) / top);
    // Parameters with no sensitivity at all form their own null directions below.
    if (u.every((c, j) => !live[j] || Math.abs(c) < 1e-12)) return;
    if (sv < NULL_TOL) {
      const raw = u.map((c, j) => (live[j] ? c / scale[j] : 0));
      const norm = Math.hypot(...raw) || 1;
      nulls.push(raw.map((c) => c / norm));
      smallest = 0;
      return;
    }
    smallest = Math.min(smallest, sv);
    for (let a = 0; a < p; a++)
      for (let b = 0; b < p; b++)
        if (live[a] && live[b]) cov[a][b] += (u[a] * u[b]) / (lam * scale[a] * scale[b]);
  });
  keys.forEach((_, j) => {
    if (!live[j]) {
      nulls.push(keys.map((__, i) => +(i === j)));
      smallest = 0;
    }
  });
  // A k-dimensional null space mixes its directions, so merge overlapping sets.
  const degenerate: ParamKey[][] = [];
  for (const v of nulls) {
    let set = keys.filter((_, j) => Math.abs(v[j]) > INVOLVED);
    for (let i = degenerate.length - 1; i >= 0; i--)
      if (degenerate[i].some((k) => set.includes(k))) {
        set = keys.filter((k) => set.includes(k) || degenerate[i].includes(k));
        degenerate.splice(i, 1);
      }
    degenerate.push(set);
  }
  return {
    cov,
    nulls,
    diagnostics: { condition: smallest > 0 ? 1 / smallest : Infinity, degenerate },
  };
}

/**
 * Variance of a linear combination gᵀx of the optimiser variables, or NaN when
 * the combination is not identifiable (it has a component along a null direction).
 */
export function combinationVariance(lc: LinearizedCovariance, g: readonly number[]): number {
  const gn = Math.hypot(...g);
  if (!(gn > 0)) return 0;
  for (const v of lc.nulls) {
    let dot = 0;
    for (let j = 0; j < g.length; j++) dot += g[j] * v[j];
    if (Math.abs(dot) > INVOLVED * gn) return NaN;
  }
  let s = 0;
  for (let a = 0; a < g.length; a++)
    for (let b = 0; b < g.length; b++) s += g[a] * lc.cov[a][b] * g[b];
  return Math.max(s, 0);
}
