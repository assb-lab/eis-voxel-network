import { describe, expect, test } from "vite-plus/test";
import {
  activeMechanisms,
  counterfactualCases,
  counterfactuals,
  emptyEdges,
  filled,
  generateGrains,
  macroscopic,
  vIndex,
  withoutMechanisms,
  type ContactSurface,
  type ElectrodeContacts,
  type Mechanism,
  type ModelParams,
  type Structure,
} from "../src/index.ts";

/*
 * Counterfactual separation (#76 Phase 2): DC resistance with each subset of the
 * mechanisms removed, single-removal / single-presence changes and Shapley shares.
 */

const p: ModelParams = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-4,
  epsGb: 100,
  delta: 1e-8,
  epsVoid: 1,
  area: 1e-4,
  thickness: 5e-4,
  particleSize: 2e-6,
  cellsPerParticle: 1,
  autoGb: false,
  rs: 0,
  cpeQ: 0,
  cpeN: 1,
};
const int = { thickness: 2e-8, sigma: 1e-5, eps: 20 };
const ct = { r: 3e-4, c: 0.2 };

function side(nx: number, extra: Partial<ContactSurface> = {}): ContactSurface {
  return { mask: Array(nx).fill(1), gap: 1e-7, eps: 1, ...extra };
}
function contacts(
  nx: number,
  top: Partial<ContactSurface>,
  bottom: Partial<ContactSurface> = {},
): ElectrodeContacts {
  return { top: side(nx, top), bottom: side(nx, bottom) };
}
function close(a: number, b: number, tol = 1e-9) {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1e-30, Math.abs(b)));
}
function withCracks(s: Structure, row: number, xs: number[]): Structure {
  const cracks = emptyEdges(s.nx, s.ny);
  for (const x of xs) cracks.v[vIndex(s.nx, x, row)] = 1;
  return { ...s, cracks };
}
/** Shapley values by enumerating every order in which the mechanisms are added. */
function bruteShapley(byPresent: number[], n: number): number[] {
  const out = Array(n).fill(0);
  let orders = 0;
  const permute = (order: number[], rest: number[]) => {
    if (!rest.length) {
      orders++;
      let mask = 0;
      for (const i of order) {
        out[i] += byPresent[mask | (1 << i)] - byPresent[mask];
        mask |= 1 << i;
      }
      return;
    }
    rest.forEach((i, j) => permute([...order, i], [...rest.slice(0, j), ...rest.slice(j + 1)]));
  };
  permute(
    [],
    Array.from({ length: n }, (_, i) => i),
  );
  return out.map((v) => v / orders);
}

describe("counterfactual separation", () => {
  test("nothing to remove: the clean and total resistances agree", () => {
    const s = filled(5, 9);
    const cf = counterfactuals(s, p);
    expect(cf.mechanisms).toEqual([]);
    expect(cf.rClean).toBe(cf.rTotal);
    close(cf.rTotal, macroscopic(s, p).rTotal, 1e-12);
    expect(cf.interaction).toBe(0);
  });

  test("uniform full contact: interface layers add up without interaction", () => {
    const s = filled(5, 9);
    const params = {
      ...p,
      electrodes: contacts(s.nx, { interphase: int, chargeTransfer: ct }, { chargeTransfer: ct }),
    };
    const cf = counterfactuals(s, params);
    expect(cf.mechanisms).toEqual(["interphase", "chargeTransfer"]);
    const shares: [Mechanism, number][] = [
      ["interphase", int.thickness / int.sigma / p.area],
      ["chargeTransfer", (2 * ct.r) / p.area],
    ];
    for (const [m, r] of shares) {
      const sh = cf.shares[m]!;
      for (const v of [sh.removeOne, sh.alone, sh.shapley, sh.min, sh.max]) close(v, r, 1e-6);
    }
    expect(Math.abs(cf.interaction)).toBeLessThan(1e-6 * cf.rTotal);
    close(cf.rTotal - cf.rClean, shares[0][1] + shares[1][1], 1e-6);
  });

  test("contact loss and an interphase reinforce each other", () => {
    const s = filled(6, 9);
    const mask = [1, 1, 1, 0, 0, 0];
    const params = { ...p, electrodes: contacts(s.nx, { mask, interphase: int }) };
    const cf = counterfactuals(s, params);
    expect(cf.mechanisms).toEqual(["contact", "interphase"]);
    const i = cf.shares.interphase!;
    const c = cf.shares.contact!;
    const rInt = int.thickness / int.sigma;
    // On full contact the interphase costs r/A; on half the patches at least r/(A/2).
    close(i.alone, rInt / p.area, 1e-6);
    expect(i.removeOne).toBeGreaterThanOrEqual((rInt / (p.area / 2)) * (1 - 1e-9));
    expect(cf.interaction).toBeGreaterThan(0);
    close(cf.interaction, i.removeOne - i.alone, 1e-9);
    close(cf.interaction, c.removeOne - c.alone, 1e-9);
    // Two mechanisms: Shapley = mean of the two orders; the range spans both.
    for (const sh of [i, c]) {
      close(sh.shapley, (sh.alone + sh.removeOne) / 2, 1e-12);
      close(sh.min, sh.alone, 1e-12);
      close(sh.max, sh.removeOne, 1e-12);
    }
    close(i.shapley + c.shapley, cf.rTotal - cf.rClean, 1e-12);
  });

  test("Shapley shares match all removal orders and add up to the total change", () => {
    const g = generateGrains({
      nx: 12,
      ny: 12,
      grain: 3,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 3,
    });
    const s = withCracks(g, 5, [2, 3, 4, 5, 6]);
    const mask = Array.from({ length: s.nx }, (_, x) => (x < 4 ? 0 : 1));
    const params = {
      ...p,
      electrodes: contacts(s.nx, { mask, interphase: int }, { chargeTransfer: ct }),
    };
    const cf = counterfactuals(s, params);
    expect(cf.mechanisms).toEqual(["gb", "crack", "contact", "interphase", "chargeTransfer"]);
    const n = cf.mechanisms.length;
    expect(cf.byPresent).toHaveLength(1 << n);
    const brute = bruteShapley(cf.byPresent, n);
    let sum = 0;
    cf.mechanisms.forEach((m, i) => {
      const sh = cf.shares[m]!;
      close(sh.shapley, brute[i], 1e-9);
      expect(sh.min).toBeLessThanOrEqual(sh.shapley * (1 + 1e-12));
      expect(sh.max).toBeGreaterThanOrEqual(sh.shapley * (1 - 1e-12));
      // Removing a resistive mechanism never lowers the resistance it adds.
      expect(sh.min).toBeGreaterThan(0);
      sum += sh.shapley;
    });
    close(sum, cf.rTotal - cf.rClean, 1e-9);
    close(cf.rTotal, macroscopic(s, params).rTotal, 1e-12);
    // Cases with the cracks closed share one structure (one worker upload).
    const { cases } = counterfactualCases(s, params);
    const closed = cases.filter((c) => !(c.present & 0b10)).map((c) => c.structure);
    expect(new Set(closed).size).toBe(1);
    expect(closed[0].cracks).toBeUndefined();
    expect(cases.filter((c) => c.present & 0b10).every((c) => c.structure === s)).toBe(true);
    // R_iface of the macroscopic split removes the interphase and charge transfer together.
    const noLayers = cf.byPresent[0b00111];
    close(macroscopic(s, params).rInterface, cf.rTotal - noLayers, 1e-9);
  });

  test("with grain boundaries alone, removing them gives the apparent R_GB", () => {
    const s = generateGrains({
      nx: 12,
      ny: 12,
      grain: 3,
      gbLines: true,
      voidFraction: 0.1,
      voidCluster: 2,
      seed: 5,
    });
    const cf = counterfactuals(s, p);
    const m = macroscopic(s, p);
    expect(cf.mechanisms).toEqual(["gb"]);
    close(cf.shares.gb!.removeOne, m.rGb, 1e-9);
    close(cf.rClean, m.rBulk, 1e-9);
  });

  test("a crack across the whole section blocks DC only while it is present", () => {
    const s = withCracks(filled(5, 9), 4, [0, 1, 2, 3, 4]);
    const cf = counterfactuals(s, p);
    expect(cf.mechanisms).toEqual(["crack"]);
    expect(cf.rTotal).toBe(Infinity);
    expect(Number.isFinite(cf.rClean)).toBe(true);
    expect(cf.shares.crack!.alone).toBe(Infinity);
    // A closed crack (w = 0) is no mechanism.
    expect(activeMechanisms(s, { ...p, crack: { width: 0, sigma: 0, eps: 1 } })).toEqual([]);
  });

  test("removal leaves the inputs and the other mechanisms untouched", () => {
    const s = withCracks(filled(4, 6), 2, [1]);
    const mask = [1, 0, 1, 1];
    const e = contacts(
      s.nx,
      { mask, interphase: int, interphaseUnderGap: true, chargeTransfer: ct },
      { mask },
    );
    const params = { ...p, electrodes: e };
    const before = JSON.stringify(e);
    const a = withoutMechanisms(s, params, ["contact", "interphase"]);
    expect(JSON.stringify(e)).toBe(before);
    expect(a.structure).toBe(s);
    expect(a.idealGb).toBe(false);
    expect(a.params.electrodes!.top).toEqual({
      mask: [1, 1, 1, 1],
      gap: 1e-7,
      eps: 1,
      chargeTransfer: ct,
    });
    expect(a.params.electrodes!.bottom.mask).toEqual([1, 1, 1, 1]);
    const b = withoutMechanisms(s, params, ["crack", "gb"]);
    expect(b.structure.cracks).toBeUndefined();
    expect(b.params).toBe(params);
    expect(b.idealGb).toBe(true);
  });
});
