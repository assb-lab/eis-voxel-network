import type { ParamKey } from "./fit.ts";
import { symmetricEigen, zeros } from "./linalg.ts";
import { anyFace } from "./edges.ts";
import {
  DEFAULT_CRACK,
  EPS0,
  GB,
  hasGaps,
  hasInterfaceLayers,
  type CrackProps,
  type ElectrodeContacts,
  type Structure,
} from "./model.ts";

/*
 * Parameter combinations the impedance cannot resolve.
 *
 * Exact invariances of the model (log scale):
 * - (δ, σ_GB, ε_GB) → a·(δ, σ_GB, ε_GB): a face boundary is δ / [d²(σ_GB + iωε₀ε_GB)].
 * - (D_p, δ) → b·(D_p, δ): every element scales as 1/b and the grid-to-sample factor as b.
 * - (L, A) → c·(L, A): the sample impedance depends on L/A only.
 * Combining the first two, (D_p, σ_GB, ε_GB) is invariant as well. Legacy GB voxels
 * break the δ invariances (their along-layer cross-section is δ·d). Open cracks
 * break the two D_p invariances: a crack face w/[d²(σ + iωε₀ε)] keeps its own w,
 * so in the sample it scales as 1/D_p (more crack layers in L at a smaller voxel).
 * Electrode gaps, interphases and charge transfer are physical (∝ 1/A, not L/A),
 * so they break the (L, A) invariance.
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
export function structuralDegeneracies(
  free: readonly ParamKey[],
  s: Structure,
  opts?: { electrodes?: ElectrodeContacts; crack?: CrackProps },
): InvariantGroup[] {
  const legacy = s.cells.includes(GB);
  const fixedGap = hasGaps(opts?.electrodes) || hasInterfaceLayers(opts?.electrodes);
  const cracks = anyFace(s.cracks) && (opts?.crack ?? DEFAULT_CRACK).width > 0;
  return GROUPS.filter(
    (g) =>
      !(g.faceGbOnly && legacy) &&
      !(g.id === "sampleScale" && fixedGap) &&
      !(cracks && g.keys.includes("particleSize")) &&
      g.keys.every((k) => free.includes(k)),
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
  /** Orthonormal null directions in column-normalized coordinates z = scale * x. */
  nulls: number[][];
  /** Column norms, with 1 for a column having zero sensitivity. */
  scale: number[];
  rank: number;
  diagnostics: Identifiability;
}

/** Singular values below this fraction of the largest are treated as zero. */
const NULL_TOL = 1e-4;
/** Relative projection tolerance, allowing numerical finite-difference noise. */
const PROJECTION_TOL = 1e-4;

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
      nulls.push(u);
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
  // The null projector is independent of the basis chosen by the eigensolver.
  // Its diagonal identifies affected parameters; its off-diagonal entries link
  // coupled parameters without depending on their units or column sensitivity.
  const projector = keys.map((_, a) =>
    keys.map((__, b) => nulls.reduce((sum, v) => sum + v[a] * v[b], 0)),
  );
  const affected = keys.map((_, j) => Math.sqrt(projector[j][j]) > PROJECTION_TOL);
  const degenerate: ParamKey[][] = [];
  const seen = new Set<number>();
  keys.forEach((_, start) => {
    if (!affected[start] || seen.has(start)) return;
    const group = [start];
    seen.add(start);
    for (let i = 0; i < group.length; i++)
      keys.forEach((__, j) => {
        const a = group[i];
        if (
          affected[j] &&
          !seen.has(j) &&
          Math.abs(projector[a][j]) > PROJECTION_TOL * Math.sqrt(projector[a][a] * projector[j][j])
        ) {
          group.push(j);
          seen.add(j);
        }
      });
    degenerate.push(keys.filter((__, j) => group.includes(j)));
  });
  return {
    cov,
    nulls,
    scale: scale.map((s) => s || 1),
    rank: p - nulls.length,
    diagnostics: { condition: smallest > 0 ? 1 / smallest : Infinity, degenerate },
  };
}

/**
 * Variance of a linear combination gᵀx of the optimiser variables, or NaN when
 * the combination is not identifiable (it has a component along a null direction).
 */
export function combinationVariance(lc: LinearizedCovariance, g: readonly number[]): number {
  // gᵀx = (g / scale)ᵀz. Test in the same coordinates as the null basis.
  const h = g.map((v, j) => v / lc.scale[j]);
  const gn = Math.hypot(...h);
  if (!(gn > 0)) return 0;
  let projection2 = 0;
  for (const v of lc.nulls) {
    let dot = 0;
    for (let j = 0; j < h.length; j++) dot += h[j] * v[j];
    projection2 += dot * dot;
  }
  if (Math.sqrt(projection2) > PROJECTION_TOL * gn) return NaN;
  let s = 0;
  for (let a = 0; a < g.length; a++)
    for (let b = 0; b < g.length; b++) s += g[a] * lc.cov[a][b] * g[b];
  return Math.max(s, 0);
}
