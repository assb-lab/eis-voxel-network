import { anyFace } from "./edges.ts";
import {
  DEFAULT_CRACK,
  hasGaps,
  type ContactSurface,
  type ModelParams,
  type Structure,
} from "./model.ts";
import { buildNetwork, dcResistance, hasGbElements } from "./solver.ts";

/*
 * Counterfactual separation of degradation mechanisms (#76 Phase 2): the DC
 * resistance is recomputed with each subset of the mechanisms removed. The
 * mechanisms interact (e.g. an interphase on fewer contact patches costs more),
 * so the resistance increase is not a sum of independent terms; the results
 * report the single-removal and single-presence changes, the Shapley value (the
 * marginal change averaged over every removal order), its range over the orders,
 * and the interaction left over.
 */

/** Mechanisms that can be removed from a model, in reporting order. */
export const MECHANISMS = ["gb", "crack", "contact", "interphase", "chargeTransfer"] as const;
export type Mechanism = (typeof MECHANISMS)[number];

/** The mechanisms present in a model. */
export function activeMechanisms(
  s: Structure,
  p: ModelParams,
  origin?: { x: number; y: number },
): Mechanism[] {
  const e = p.electrodes;
  const sides = e ? [e.top, e.bottom] : [];
  const present: Record<Mechanism, boolean> = {
    gb: hasGbElements(buildNetwork(s, p, origin)),
    crack: anyFace(s.cracks) && (p.crack ?? DEFAULT_CRACK).width > 0,
    contact: hasGaps(e),
    interphase: sides.some((side) => !!side.interphase),
    chargeTransfer: sides.some((side) => !!side.chargeTransfer),
  };
  return MECHANISMS.filter((m) => present[m]);
}

/**
 * The model with some mechanisms removed: grain boundaries become ideal (no
 * resistance across, none along), crack faces close, every electrode column
 * makes contact, and the interphases / charge transfer are dropped.
 */
export function withoutMechanisms(
  s: Structure,
  p: ModelParams,
  removed: Iterable<Mechanism>,
): { structure: Structure; params: ModelParams; idealGb: boolean } {
  const r = new Set(removed);
  const structure = r.has("crack") ? { ...s, cracks: undefined } : s;
  let params = p;
  const e = p.electrodes;
  if (e && (r.has("contact") || r.has("interphase") || r.has("chargeTransfer"))) {
    const side = (c: ContactSurface): ContactSurface => {
      const out: ContactSurface = { ...c };
      if (r.has("contact")) out.mask = c.mask.map(() => 1);
      if (r.has("interphase")) {
        delete out.interphase;
        delete out.interphaseUnderGap;
      }
      if (r.has("chargeTransfer")) delete out.chargeTransfer;
      return out;
    };
    params = { ...p, electrodes: { top: side(e.top), bottom: side(e.bottom) } };
  }
  return { structure, params, idealGb: r.has("gb") };
}

export interface MechanismShare {
  /** R_total minus R with only this mechanism removed [Ω]. */
  removeOne: number;
  /** R with only this mechanism present minus R with all of them removed [Ω]. */
  alone: number;
  /** Shapley value: the marginal change averaged over every removal order [Ω]. */
  shapley: number;
  /** Smallest and largest marginal change over the removal orders [Ω]. */
  min: number;
  max: number;
}

export interface Counterfactuals {
  /** The mechanisms present, in MECHANISMS order. */
  mechanisms: Mechanism[];
  /** DC resistance of the model as it is (no Rs / CPE) [Ω]. */
  rTotal: number;
  /** DC resistance with every present mechanism removed [Ω]. */
  rClean: number;
  shares: Partial<Record<Mechanism, MechanismShare>>;
  /**
   * (rTotal − rClean) − Σ alone: positive when the mechanisms reinforce each
   * other, negative when they overlap [Ω].
   */
  interaction: number;
  /** R for each subset left present: bit i set = mechanisms[i] present [Ω]. */
  byPresent: number[];
}

/** One model of a counterfactual set: mechanisms[i] present when bit i of `present` is set. */
export interface CounterfactualCase {
  present: number;
  structure: Structure;
  params: ModelParams;
  idealGb: boolean;
}

/**
 * The models with every subset of the present mechanisms removed, indexed by the
 * subset left present. Cases without cracks share one structure object.
 */
export function counterfactualCases(
  s: Structure,
  p: ModelParams,
  origin?: { x: number; y: number },
): { mechanisms: Mechanism[]; cases: CounterfactualCase[] } {
  const mechanisms = activeMechanisms(s, p, origin);
  const closed: Structure = { ...s, cracks: undefined };
  const cases = Array.from({ length: 1 << mechanisms.length }, (_, present) => {
    const removed = mechanisms.filter((_, i) => !(present & (1 << i)));
    const cf = withoutMechanisms(s, p, removed);
    return { present, ...cf, structure: removed.includes("crack") ? closed : s };
  });
  return { mechanisms, cases };
}

function factorial(n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

/** Shares of each mechanism from the resistances of every subset left present. */
export function combineCounterfactuals(
  mechanisms: Mechanism[],
  byPresent: number[],
): Counterfactuals {
  const n = mechanisms.length;
  const full = (1 << n) - 1;
  if (byPresent.length !== 1 << n) throw new Error("One resistance per subset is required.");
  const rTotal = byPresent[full];
  const rClean = byPresent[0];
  const shares: Partial<Record<Mechanism, MechanismShare>> = {};
  let aloneSum = 0;
  mechanisms.forEach((m, i) => {
    const bit = 1 << i;
    let shapley = 0;
    let min = Infinity;
    let max = -Infinity;
    // Every subset of the others is the set present before m in some order.
    for (let before = 0; before <= full; before++) {
      if (before & bit) continue;
      const delta = byPresent[before | bit] - byPresent[before];
      let k = 0;
      for (let b = before; b; b &= b - 1) k++;
      shapley += ((factorial(k) * factorial(n - k - 1)) / factorial(n)) * delta;
      // NaN (∞ − ∞) makes the range undefined.
      min = Number.isNaN(delta) || Number.isNaN(min) ? NaN : Math.min(min, delta);
      max = Number.isNaN(delta) || Number.isNaN(max) ? NaN : Math.max(max, delta);
    }
    const alone = byPresent[bit] - rClean;
    aloneSum += alone;
    shares[m] = { removeOne: rTotal - byPresent[full & ~bit], alone, shapley, min, max };
  });
  return {
    mechanisms,
    rTotal,
    rClean,
    shares,
    interaction: rTotal - rClean - aloneSum,
    byPresent: [...byPresent],
  };
}

/** DC resistances with every subset of the present mechanisms removed, and their shares. */
export function counterfactuals(
  s: Structure,
  p: ModelParams,
  origin?: { x: number; y: number },
): Counterfactuals {
  const { mechanisms, cases } = counterfactualCases(s, p, origin);
  return combineCounterfactuals(
    mechanisms,
    cases.map((c) =>
      dcResistance(buildNetwork(c.structure, c.params, origin), c.params, c.idealGb),
    ),
  );
}
