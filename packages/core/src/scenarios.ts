import { emptyEdges, vIndex } from "./edges.ts";
import { rng } from "./generate.ts";
import {
  DEFAULT_CHARGE_TRANSFER,
  DEFAULT_CRACK,
  DEFAULT_INTERPHASE,
  type ContactSurface,
  type CrackProps,
  type ModelParams,
  type Structure,
} from "./model.ts";
import { buildNetwork, dcResistance } from "./solver.ts";

/*
 * Synthetic degradation scenarios (#76 Phase 2): the same sample with contact
 * loss (voids at the top electrode), a crack, a top interphase, or their
 * combinations, each scaled so that the DC resistance rises by about the same
 * amount over a reference with full contact. Spectra that share a DC increase
 * show what the mechanisms do differently over frequency.
 *
 * Contact loss and cracks are discrete (whole columns, whole faces): they grow
 * in a fixed seeded order, so the resistance never falls as they grow
 * (Rayleigh monotonicity), and the count closest to the target is chosen. The
 * interphase r_A is continuous and is solved to the target. In combinations the
 * target is shared out: contact loss takes 1/2 (or 1/3), the crack the next
 * 1/3, and the interphase fills the rest. A discrete step in a combination
 * never passes the goal of the step after it, so the interphase (which can
 * only add resistance) always has something left to fill.
 */

export const SCENARIOS = [
  "reference",
  "void",
  "crack",
  "interphase",
  "voidInterphase",
  "voidCrackInterphase",
] as const;
export type ScenarioId = (typeof SCENARIOS)[number];

export interface ScenarioOptions {
  /** DC resistance increase over the reference, relative to it (0.3 = +30 %). */
  increase: number;
  seed: number;
  /** Separate gap clusters on the top electrode (default 3). */
  voidClusters?: number;
  /** Depth of the crack row below the top electrode, as a fraction of the height (default 0.5). */
  crackDepth?: number;
  /** Opening of the crack faces (default DEFAULT_CRACK: 1 µm, empty). */
  crack?: CrackProps;
  /** Interphase thickness and permittivity; σ = d / r_A (default DEFAULT_INTERPHASE). */
  interphase?: { thickness: number; eps: number };
}

export interface Scenario {
  id: ScenarioId;
  structure: Structure;
  params: ModelParams;
  /** DC resistance of the sample (no Rs / CPE) [Ω]. */
  r: number;
  /** r minus the reference's r [Ω]. */
  deltaR: number;
  /** The increase aimed at [Ω]. */
  target: number;
  /** Top-electrode columns without contact. */
  gapColumns: number;
  /** Cracked faces in the crack row. */
  crackFaces: number;
  /** Area-specific interphase resistance d/σ at the top contacts [Ω m²] (0 without). */
  interphaseRA: number;
}

/**
 * Where a scenario's degradation sits: top-electrode columns without contact
 * (0-based x) and the cracked faces, all in one row (faces between rows y and
 * y + 1, y from the top).
 */
export function scenarioLayout(sc: Scenario): {
  lostColumns: number[];
  crack: { row: number; columns: number[] } | null;
} {
  const { nx } = sc.structure;
  const mask = sc.params.electrodes?.top.mask ?? [];
  const v = sc.structure.cracks?.v ?? [];
  const cracked: number[] = [];
  for (let i = 0; i < v.length; i++) if (v[i]) cracked.push(i);
  return {
    lostColumns: Array.from(mask.keys()).filter((x) => !mask[x]),
    crack: cracked.length
      ? { row: Math.floor(cracked[0] / nx), columns: cracked.map((i) => i % nx) }
      : null,
  };
}

/** Columns in the order they lose contact: seeded clusters that grow sideways. */
export function gapOrder(nx: number, clusters: number, seed: number): number[] {
  const rand = rng(seed);
  const taken = new Uint8Array(nx);
  const order: number[] = [];
  const take = (x: number) => {
    taken[x] = 1;
    order.push(x);
  };
  const k = Math.max(1, Math.min(Math.round(clusters), nx));
  while (order.length < k) {
    const x = Math.floor(rand() * nx);
    if (!taken[x]) take(x);
  }
  while (order.length < nx) {
    // Free columns next to a gap; one of them joins its cluster.
    const next: number[] = [];
    for (let x = 0; x < nx; x++)
      if (!taken[x] && ((x > 0 && taken[x - 1]) || (x < nx - 1 && taken[x + 1]))) next.push(x);
    take(next[Math.floor(rand() * next.length)]);
  }
  return order;
}

/** Faces of the crack row in the order they open: one crack growing from a seeded start. */
export function crackOrder(nx: number, seed: number): number[] {
  const rand = rng(seed ^ 0x5bd1e995);
  let lo = Math.floor(rand() * nx);
  let hi = lo;
  const order = [lo];
  while (order.length < nx) {
    const left = lo > 0;
    const right = hi < nx - 1;
    if (left && (!right || rand() < 0.5)) order.push(--lo);
    else order.push(++hi);
  }
  return order;
}

/** The reference: the sample without cracks, every column in contact and the electrodes' own charge transfer. */
export function referenceModel(
  s: Structure,
  p: ModelParams,
): { structure: Structure; params: ModelParams } {
  const side = (c: ContactSurface | undefined): ContactSurface => ({
    mask: Array(s.nx).fill(1),
    gap: c?.gap ?? p.thickness / 5000,
    eps: c?.eps ?? 1,
    chargeTransfer: c?.chargeTransfer ?? DEFAULT_CHARGE_TRANSFER,
  });
  const { endCorrection: _, ...rest } = p;
  return {
    structure: { ...s, cracks: undefined },
    params: {
      ...rest,
      electrodes: { top: side(p.electrodes?.top), bottom: side(p.electrodes?.bottom) },
    },
  };
}

function dc(s: Structure, p: ModelParams): number {
  return dcResistance(buildNetwork(s, p), p);
}

/**
 * The count k in [0, max] whose resistance f(k) is closest to `goal`, for a
 * non-decreasing f (∞ when the path is cut), with f(k) ≤ cap (cap ≥ goal).
 */
function closestCount(
  eval_: (k: number) => number,
  max: number,
  goal: number,
  cap = Infinity,
): number {
  const memo = new Map<number, number>();
  const f = (k: number) => {
    let v = memo.get(k);
    if (v === undefined) memo.set(k, (v = eval_(k)));
    return v;
  };
  if (f(max) < goal) return max;
  let lo = 0;
  let hi = max;
  // Smallest k with f(k) ≥ goal.
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (f(mid) >= goal) hi = mid;
    else lo = mid + 1;
  }
  if (lo === 0) return 0;
  const above = f(lo);
  const below = f(lo - 1);
  // f(lo − 1) < goal ≤ cap, so the step below is always allowed.
  return !Number.isFinite(above) || above > cap || goal - below <= above - goal ? lo - 1 : lo;
}

/** r_A of the top interphase that brings the resistance to `goal` (0 if it is already there). */
function solveInterphase(
  s: Structure,
  p: ModelParams,
  layer: { thickness: number; eps: number },
  goal: number,
): number {
  const r0 = dc(s, p);
  const need = goal - r0;
  if (!(need > 0) || !Number.isFinite(r0)) return 0;
  const withLayer = (rA: number): ModelParams => ({
    ...p,
    electrodes: {
      ...p.electrodes!,
      top: { ...p.electrodes!.top, interphase: { ...layer, sigma: layer.thickness / rA } },
    },
  });
  const net = buildNetwork(s, withLayer(1));
  const g = (rA: number) => dcResistance(net, withLayer(rA)) - goal;
  // A layer r_A on the contacts adds at least r_A / A_contact (Thomson), so
  // need · A_contact reaches the goal.
  const top = p.electrodes!.top;
  const contact = (p.area * top.mask.filter((m) => m === 1).length) / s.nx;
  // Illinois regula falsi on [0, need · A_contact]; g(0) = −need without the layer.
  let a = 0;
  let fa = -need;
  let b = need * contact;
  let fb = g(b);
  for (let i = 0; i < 100 && Math.abs(fb) > 1e-9 * goal; i++) {
    const c = b - (fb * (b - a)) / (fb - fa);
    const fc = g(c);
    if (fc * fb < 0) {
      a = b;
      fa = fb;
    } else fa /= 2;
    b = c;
    fb = fc;
  }
  return b;
}

/** The six scenarios with their DC resistance increases matched as closely as the grid allows. */
export function degradationScenarios(
  s: Structure,
  p: ModelParams,
  opts: ScenarioOptions,
): Scenario[] {
  if (!(opts.increase >= 0) || !Number.isFinite(opts.increase))
    throw new Error("The resistance increase must be a finite number ≥ 0.");
  const ref = referenceModel(s, p);
  const rRef = dc(ref.structure, ref.params);
  if (!Number.isFinite(rRef)) throw new Error("The reference sample has no DC path.");
  const target = opts.increase * rRef;
  const { nx, ny } = s;
  const gaps = gapOrder(nx, opts.voidClusters ?? 3, opts.seed);
  const faces = crackOrder(nx, opts.seed);
  const row = Math.min(ny - 2, Math.max(0, Math.round((opts.crackDepth ?? 0.5) * ny) - 1));
  const crackProps = opts.crack ?? DEFAULT_CRACK;
  const layer = opts.interphase ?? DEFAULT_INTERPHASE;

  const withGaps = (q: ModelParams, k: number): ModelParams => {
    const mask = Array<number>(nx).fill(1);
    for (const x of gaps.slice(0, k)) mask[x] = 0;
    return { ...q, electrodes: { ...q.electrodes!, top: { ...q.electrodes!.top, mask } } };
  };
  const withCrack = (st: Structure, k: number): Structure => {
    if (k === 0 || ny < 2) return st;
    const cracks = emptyEdges(nx, ny);
    for (const x of faces.slice(0, k)) cracks.v[vIndex(nx, x, row)] = 1;
    return { ...st, cracks };
  };
  const crackParams = (q: ModelParams): ModelParams => ({ ...q, crack: crackProps });
  const withInterphase = (q: ModelParams, rA: number): ModelParams =>
    rA > 0
      ? {
          ...q,
          electrodes: {
            ...q.electrodes!,
            top: { ...q.electrodes!.top, interphase: { ...layer, sigma: layer.thickness / rA } },
          },
        }
      : q;

  const build = (id: ScenarioId, parts: { gaps: number; crack: number; rA: number }): Scenario => {
    const structure = withCrack(ref.structure, parts.crack);
    let params = withGaps(ref.params, parts.gaps);
    if (parts.crack > 0) params = crackParams(params);
    params = withInterphase(params, parts.rA);
    const r = dc(structure, params);
    return {
      id,
      structure,
      params,
      r,
      deltaR: r - rRef,
      target,
      gapColumns: parts.gaps,
      crackFaces: parts.crack,
      interphaseRA: parts.rA,
    };
  };
  const gapsFor = (goal: number, cap?: number) =>
    closestCount((k) => dc(ref.structure, withGaps(ref.params, k)), nx - 1, goal, cap);
  const crackFor = (gapCount: number, goal: number, cap?: number) =>
    closestCount(
      (k) => dc(withCrack(ref.structure, k), crackParams(withGaps(ref.params, gapCount))),
      ny < 2 ? 0 : nx - 1,
      goal,
      cap,
    );
  const fill = (gapCount: number, crack: number) => {
    const st = withCrack(ref.structure, crack);
    let q = withGaps(ref.params, gapCount);
    if (crack > 0) q = crackParams(q);
    return solveInterphase(st, q, layer, rRef + target);
  };

  // Each discrete step stays within the goal of the next one.
  const g2 = gapsFor(rRef + target / 2, rRef + target);
  const g3 = gapsFor(rRef + target / 3, rRef + (2 * target) / 3);
  const c3 = crackFor(g3, rRef + (2 * target) / 3, rRef + target);
  return [
    build("reference", { gaps: 0, crack: 0, rA: 0 }),
    build("void", { gaps: gapsFor(rRef + target), crack: 0, rA: 0 }),
    build("crack", { gaps: 0, crack: crackFor(0, rRef + target), rA: 0 }),
    build("interphase", { gaps: 0, crack: 0, rA: fill(0, 0) }),
    build("voidInterphase", { gaps: g2, crack: 0, rA: fill(g2, 0) }),
    build("voidCrackInterphase", { gaps: g3, crack: c3, rA: fill(g3, c3) }),
  ];
}
