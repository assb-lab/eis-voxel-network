import { describe, expect, test } from "vite-plus/test";
import {
  DEFAULT_CHARGE_TRANSFER,
  SCENARIOS,
  activeMechanisms,
  buildNetwork,
  crackOrder,
  dcResistance,
  degradationScenarios,
  gapOrder,
  generateGrains,
  referenceModel,
  vIndex,
  type ModelParams,
  type Structure,
} from "../src/index.ts";

/*
 * Degradation scenarios with a matched DC resistance increase (#76 Phase 2).
 */

const p: ModelParams = {
  sigmaBulk: 0.046,
  epsBulk: 150,
  sigmaGb: 1e-4,
  epsGb: 150,
  delta: 1e-8,
  epsVoid: 1,
  area: 0.785e-4,
  thickness: 5e-4,
  particleSize: 5e-6,
  cellsPerParticle: 3,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};
const s = generateGrains({
  nx: 24,
  ny: 24,
  grain: 3,
  gbLines: true,
  voidFraction: 0.08,
  voidCluster: 3,
  seed: 1,
});
const dc = (st: Structure, q: ModelParams) => dcResistance(buildNetwork(st, q), q);
const isPermutation = (order: number[], n: number) =>
  [...order].sort((a, b) => a - b).every((v, i) => v === i) && order.length === n;

describe("growth orders", () => {
  test("gaps grow as clusters and the crack as one contiguous line; both are seeded", () => {
    const g = gapOrder(24, 3, 7);
    expect(isPermutation(g, 24)).toBe(true);
    // After the three seeds, every new gap column touches an earlier one.
    for (let i = 3; i < g.length; i++)
      expect(g.slice(0, i).some((x) => Math.abs(x - g[i]) === 1)).toBe(true);
    expect(gapOrder(24, 3, 7)).toEqual(g);
    expect(gapOrder(24, 3, 8)).not.toEqual(g);
    const c = crackOrder(24, 7);
    expect(isPermutation(c, 24)).toBe(true);
    for (let i = 1; i <= c.length; i++) {
      const xs = c.slice(0, i);
      expect(Math.max(...xs) - Math.min(...xs)).toBe(i - 1);
    }
  });
});

describe("scenarios", () => {
  const increase = 0.3;
  const sc = degradationScenarios(s, p, { increase, seed: 1 });
  const byId = Object.fromEntries(sc.map((x) => [x.id, x]));
  const ref = byId.reference;

  test("the reference: no cracks, full contact, charge transfer on both electrodes", () => {
    expect(sc.map((x) => x.id)).toEqual([...SCENARIOS]);
    expect(ref.structure.cracks).toBeUndefined();
    const e = ref.params.electrodes!;
    for (const side of [e.top, e.bottom]) {
      expect(side.mask.every((m) => m === 1)).toBe(true);
      expect(side.chargeTransfer).toEqual(DEFAULT_CHARGE_TRANSFER);
      expect(side.interphase).toBeUndefined();
    }
    expect(ref.deltaR).toBe(0);
    expect(ref.target).toBeCloseTo(increase * ref.r, 9);
    // The electrodes' own charge transfer is kept.
    const own = { r: 3e-4, c: 0.05 };
    const tab = {
      ...p,
      electrodes: {
        top: { mask: Array(24).fill(0), gap: 1e-7, eps: 2, chargeTransfer: own },
        bottom: { mask: Array(24).fill(1), gap: 1e-7, eps: 1 },
      },
    };
    const r = referenceModel(s, tab).params.electrodes!;
    expect(r.top).toEqual({ mask: Array(24).fill(1), gap: 1e-7, eps: 2, chargeTransfer: own });
    expect(r.bottom.chargeTransfer).toEqual(DEFAULT_CHARGE_TRANSFER);
  });

  test("each scenario has exactly its mechanisms on top of the reference ones", () => {
    const expected: Record<string, string[]> = {
      reference: [],
      void: ["contact"],
      crack: ["crack"],
      interphase: ["interphase"],
      voidInterphase: ["contact", "interphase"],
      voidCrackInterphase: ["crack", "contact", "interphase"],
    };
    for (const x of sc) {
      const extra = activeMechanisms(x.structure, x.params).filter(
        (m) => m !== "gb" && m !== "chargeTransfer",
      );
      expect(extra, x.id).toEqual(expected[x.id]);
      // Only the top electrode is degraded.
      expect(x.params.electrodes!.bottom).toEqual(ref.params.electrodes!.bottom);
    }
  });

  test("the interphase closes the gap exactly; discrete mechanisms take the closest count", () => {
    for (const id of ["interphase", "voidInterphase", "voidCrackInterphase"])
      expect(Math.abs(byId[id].deltaR / byId[id].target - 1), id).toBeLessThan(1e-7);
    expect(byId.interphase.interphaseRA).toBeGreaterThan(0);
    // Void only: one column more or fewer would not be closer to the target.
    const v = byId.void;
    const order = gapOrder(24, 3, 1);
    const rGaps = (k: number) => {
      const mask = Array(24).fill(1);
      for (const x of order.slice(0, k)) mask[x] = 0;
      const e = ref.params.electrodes!;
      return dc(ref.structure, { ...ref.params, electrodes: { ...e, top: { ...e.top, mask } } });
    };
    const miss = (k: number) => Math.abs(rGaps(k) - ref.r - v.target);
    expect(rGaps(v.gapColumns)).toBeCloseTo(v.r, 9);
    expect(miss(v.gapColumns)).toBeLessThanOrEqual(miss(v.gapColumns - 1));
    expect(miss(v.gapColumns)).toBeLessThanOrEqual(miss(v.gapColumns + 1));
    // Losing contact never lowers the resistance (Rayleigh monotonicity).
    for (let k = 1; k < 24; k++)
      expect(rGaps(k)).toBeGreaterThanOrEqual(rGaps(k - 1) * (1 - 1e-12));
    // Crack only: the faces lie in one row below the top electrode, mid-depth by default.
    const c = byId.crack;
    const row = 11;
    const cracked = Array.from({ length: 24 }, (_, x) => c.structure.cracks!.v[vIndex(24, x, row)]);
    expect(cracked.filter((v) => v === 1)).toHaveLength(c.crackFaces);
    expect(c.structure.cracks!.v.reduce((a, b) => a + b, 0)).toBe(c.crackFaces);
    expect(c.structure.cracks!.h.every((v) => v === 0)).toBe(true);
    expect(Math.abs(c.deltaR / c.target - 1)).toBeLessThan(0.25);
  });

  test("combinations share the increase out in order: contact loss, crack, interphase", () => {
    const vi = byId.voidInterphase;
    const vci = byId.voidCrackInterphase;
    expect(vi.gapColumns).toBeGreaterThan(0);
    expect(vi.gapColumns).toBeLessThan(byId.void.gapColumns);
    expect(vci.gapColumns).toBeLessThanOrEqual(vi.gapColumns);
    expect(vci.crackFaces).toBeGreaterThan(0);
    expect(vci.crackFaces).toBeLessThan(byId.crack.crackFaces);
    // The interphase on fewer contact patches needs a smaller r_A for its share.
    expect(vi.interphaseRA).toBeLessThan(byId.interphase.interphaseRA);
    // Every scenario has the same matched resistance where the interphase fills in.
    expect(vi.r).toBeCloseTo(byId.interphase.r, 6);
    expect(vci.r).toBeCloseTo(byId.interphase.r, 6);
  });

  test("on coarse grids the discrete steps of a combination stay below the target", () => {
    // The crack count closest to 2/3 of the target overshoots the whole target here.
    const coarse = generateGrains({
      nx: 3,
      ny: 3,
      grain: 3,
      gbLines: true,
      voidFraction: 0.2,
      voidCluster: 2,
      seed: 1,
    });
    const out = degradationScenarios(coarse, p, { increase: 0.5, seed: 2 });
    for (const id of ["interphase", "voidInterphase", "voidCrackInterphase"] as const) {
      const x = out.find((sc) => sc.id === id)!;
      expect(x.interphaseRA).toBeGreaterThan(0);
      expect(Math.abs(x.deltaR / x.target - 1)).toBeLessThan(1e-7);
    }
  });

  test("no increase gives the reference six times; invalid inputs are refused", () => {
    const zero = degradationScenarios(s, p, { increase: 0, seed: 1 });
    for (const x of zero) {
      expect(x.deltaR).toBeCloseTo(0, 9);
      expect(x.gapColumns + x.crackFaces + x.interphaseRA).toBe(0);
    }
    expect(() => degradationScenarios(s, p, { increase: -0.1, seed: 1 })).toThrow();
    expect(() => degradationScenarios(s, p, { increase: Number.NaN, seed: 1 })).toThrow();
  });
});
