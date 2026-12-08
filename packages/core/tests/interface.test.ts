import { describe, expect, test } from "vite-plus/test";
import {
  EPS0,
  describeModel,
  filled,
  generateGrains,
  hasInterfaceLayers,
  macroscopic,
  resizeContacts,
  simulate,
  structuralDegeneracies,
  validContacts,
  withoutInterfaceLayers,
  type ChargeTransfer,
  type ContactSurface,
  type ElectrodeContacts,
  type InterphaseLayer,
  type ModelParams,
} from "../src/index.ts";

/*
 * Local electrode interface (#76 Phase 1-2): an interphase z_A = d/(σ + jωε₀ε_r)
 * and charge transfer z_A = 1/(1/r_ct + jωc_dl) on each contact patch (A/nx),
 * added in physical units like the gaps.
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
const f = [0.01, 1, 1e3, 1e5, 1e7];
const s = filled(5, 9);
const int: InterphaseLayer = { thickness: 2e-8, sigma: 1e-5, eps: 20 };
const ct: ChargeTransfer = { r: 3e-4, c: 0.2 };

function side(nx: number, extra: Partial<ContactSurface> = {}, mask = 1): ContactSurface {
  return { mask: Array(nx).fill(mask), gap: 1e-7, eps: 1, ...extra };
}
function contacts(top: Partial<ContactSurface>, bottom: Partial<ContactSurface> = {}, nx = s.nx) {
  return { top: side(nx, top), bottom: side(nx, bottom) } satisfies ElectrodeContacts;
}
/** Area-specific impedances [Ω·m²]. */
function zInt(l: InterphaseLayer, freq: number) {
  const b = 2 * Math.PI * freq * EPS0 * l.eps;
  const den = l.sigma ** 2 + b ** 2;
  return { re: (l.thickness * l.sigma) / den, im: (-l.thickness * b) / den };
}
function zCt(c: ChargeTransfer, freq: number) {
  const x = 2 * Math.PI * freq * c.r * c.c;
  return { re: c.r / (1 + x * x), im: (-c.r * x) / (1 + x * x) };
}
function close(a: number, b: number, tol = 1e-9) {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1e-30, Math.abs(b)));
}

describe("uniform full contact", () => {
  test("Z = Z_bulk + (z_int + z_ct)/A on each electrode", () => {
    const other: InterphaseLayer = { thickness: 5e-9, sigma: 3e-6, eps: 8 };
    const e = contacts({ interphase: int, chargeTransfer: ct }, { interphase: other });
    const bulk = simulate(s, p, f);
    const z = simulate(s, { ...p, electrodes: e }, f);
    f.forEach((freq, i) => {
      const a = zInt(int, freq);
      const b = zCt(ct, freq);
      const c = zInt(other, freq);
      close(z.re[i], bulk.re[i] + (a.re + b.re + c.re) / p.area);
      close(z.im[i], bulk.im[i] + (a.im + b.im + c.im) / p.area);
    });
  });

  test("macroscopic values split off the interface resistance", () => {
    const e = contacts({ interphase: int, chargeTransfer: ct }, { chargeTransfer: ct });
    const m0 = macroscopic(s, p);
    const m = macroscopic(s, { ...p, electrodes: e });
    const rInterface = (int.thickness / int.sigma + 2 * ct.r) / p.area;
    close(m.rInterface, rInterface, 1e-6);
    close(m.rTotal, m0.rTotal + rInterface, 1e-6);
    close(m.rBulk, m0.rBulk, 1e-9);
    expect(m0.rInterface).toBe(0);
  });

  test("each component is independent and one side can be degraded alone", () => {
    const bulk = simulate(s, p, f);
    for (const [top, bottom] of [
      [{ interphase: int }, {}],
      [{ chargeTransfer: ct }, {}],
      [{}, { chargeTransfer: ct }],
    ] as const) {
      const z = simulate(s, { ...p, electrodes: contacts(top, bottom) }, f);
      f.forEach((freq, i) => {
        const layer = "interphase" in top ? zInt(int, freq) : zCt(ct, freq);
        close(z.re[i], bulk.re[i] + layer.re / p.area);
        close(z.im[i], bulk.im[i] + layer.im / p.area);
      });
    }
  });

  test("a grain-boundary grid adds its own GB term unchanged", () => {
    const grains = generateGrains({
      nx: 6,
      ny: 6,
      grain: 3,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    const q = { ...p, cellsPerParticle: 3, autoGb: true };
    const e = contacts({ chargeTransfer: ct }, {}, 6);
    const bulk = simulate(grains, q, f);
    const z = simulate(grains, { ...q, electrodes: e }, f);
    f.forEach((freq, i) => close(z.re[i], bulk.re[i] + zCt(ct, freq).re / p.area, 1e-8));
    const m = macroscopic(grains, { ...q, electrodes: e });
    const m0 = macroscopic(grains, q);
    close(m.rGb, m0.rGb, 1e-6);
    close(m.rInterface, ct.r / p.area, 1e-6);
  });
});

describe("contact masks", () => {
  test("charge transfer is only on contact patches: a full gap ignores it", () => {
    const gap = (extra: Partial<ContactSurface>) => ({
      top: side(s.nx, extra, 0),
      bottom: side(s.nx),
    });
    const a = simulate(s, { ...p, electrodes: gap({}) }, f);
    const b = simulate(s, { ...p, electrodes: gap({ chargeTransfer: ct, interphase: int }) }, f);
    f.forEach((_, i) => {
      close(b.re[i], a.re[i]);
      close(b.im[i], a.im[i]);
    });
  });

  test("an interphase kept under a full gap is in series with it", () => {
    const top = side(s.nx, { interphase: int, interphaseUnderGap: true }, 0);
    const a = simulate(s, { ...p, electrodes: { top: side(s.nx, {}, 0), bottom: side(s.nx) } }, f);
    const b = simulate(s, { ...p, electrodes: { top, bottom: side(s.nx) } }, f);
    f.forEach((freq, i) => {
      close(b.re[i], a.re[i] + zInt(int, freq).re / p.area, 1e-8);
      close(b.im[i], a.im[i] + zInt(int, freq).im / p.area, 1e-8);
    });
  });

  test("mixed contact: current redistributes and the patch area sets the interface term", () => {
    const n = 12;
    const grid = filled(n, n);
    const half = (extra: Partial<ContactSurface>, r = ct.r) => {
      const top = side(n, {
        ...extra,
        ...(extra.chargeTransfer ? { chargeTransfer: { r, c: 0 } } : {}),
      });
      top.mask = Array.from({ length: n }, (_, x) => (x < n / 2 ? 1 : 0));
      return { top, bottom: side(n) };
    };
    const without = macroscopic(grid, { ...p, electrodes: half({}) }).rTotal;
    // A charge-transfer resistance much larger than the sample: the patches carry
    // equal currents, so it adds r_ct over the contact area A/2.
    const big = 1e3 * without * p.area;
    const m = macroscopic(grid, { ...p, electrodes: half({ chargeTransfer: ct }, big) });
    close(m.rInterface, big / (p.area / 2), 1e-3);
    // Smaller r_ct: by Thomson's principle the added resistance is at least
    // r_ct/(A/2) (equal patch currents minimise the patch losses), and more because
    // the patches also even out the current the sample would rather concentrate.
    const small = macroscopic(grid, { ...p, electrodes: half({ chargeTransfer: ct }) });
    expect(small.rInterface).toBeGreaterThan((ct.r / (p.area / 2)) * (1 + 1e-6));
    close(small.rTotal - small.rInterface, without, 1e-9);
    const full = macroscopic(grid, { ...p, electrodes: contacts({ chargeTransfer: ct }, {}, n) });
    expect(small.rTotal).toBeGreaterThan(full.rTotal);
  });

  test("the impedance stays passive", () => {
    const n = 10;
    const grid = generateGrains({
      nx: n,
      ny: n,
      grain: 2,
      gbLines: true,
      voidFraction: 0.15,
      voidCluster: 1,
      seed: 7,
    });
    const top = side(n, { interphase: int, chargeTransfer: ct, interphaseUnderGap: true });
    top.mask = top.mask.map((_, x) => (x % 3 === 0 ? 0 : 1));
    const bottom = side(n, { chargeTransfer: { r: 1e-5, c: 0 } });
    const freq = Array.from({ length: 41 }, (_, i) => 10 ** (-2 + i * 0.25));
    const z = simulate(
      grid,
      { ...p, cellsPerParticle: 2, autoGb: true, electrodes: { top, bottom } },
      freq,
    );
    for (const re of z.re) expect(re).toBeGreaterThanOrEqual(0);
  });
});

describe("scaling and limits", () => {
  test("interface terms do not scale with L and go as 1/A", () => {
    const e = contacts({ interphase: int, chargeTransfer: ct });
    const extra = (q: ModelParams) => {
      const z = simulate(s, { ...q, electrodes: e }, [1e3]);
      const b = simulate(s, q, [1e3]);
      return { re: z.re[0] - b.re[0], im: z.im[0] - b.im[0] };
    };
    const base = extra(p);
    const thick = extra({ ...p, thickness: p.thickness * 3 });
    const wide = extra({ ...p, area: p.area * 2 });
    close(thick.re, base.re, 1e-8);
    close(thick.im, base.im, 1e-8);
    close(wide.re, base.re / 2, 1e-8);
    close(wide.im, base.im / 2, 1e-8);
  });

  test("only d/σ and ε/d of the interphase matter", () => {
    const scaled = { thickness: int.thickness * 4, sigma: int.sigma * 4, eps: int.eps * 4 };
    const a = simulate(s, { ...p, electrodes: contacts({ interphase: int }) }, f);
    const b = simulate(s, { ...p, electrodes: contacts({ interphase: scaled }) }, f);
    f.forEach((_, i) => {
      close(b.re[i], a.re[i], 1e-10);
      close(b.im[i], a.im[i], 1e-10);
    });
  });

  test("an insulating interphase blocks DC; c_dl = 0 is a plain resistance", () => {
    const blocking = macroscopic(s, {
      ...p,
      electrodes: contacts({ interphase: { ...int, sigma: 0 } }),
    });
    expect(blocking.rTotal).toBe(Infinity);
    expect(Number.isFinite(blocking.rBulk)).toBe(true);
    const z = simulate(
      s,
      { ...p, electrodes: contacts({ chargeTransfer: { r: ct.r, c: 0 } }) },
      [1e7],
    );
    const b = simulate(s, p, [1e7]);
    close(z.re[0] - b.re[0], ct.r / p.area, 1e-8);
  });

  test("DC values reach their limit for relaxations slower than any finite frequency", () => {
    // f_ct = 1/(2π r c) ≈ 1.6e-8 Hz, and the bulk relaxes at σ/(2π ε₀ ε) ≈ 1.8e-8 Hz.
    const slow = { ...p, sigmaBulk: 1e-12, epsBulk: 1e6 };
    const m0 = macroscopic(s, slow);
    close(m0.rTotal, slow.thickness / (slow.sigmaBulk * slow.area), 1e-6);
    const slowCt: ChargeTransfer = { r: 1e4, c: 1e3 };
    const m = macroscopic(s, { ...p, electrodes: contacts({ chargeTransfer: slowCt }) });
    close(m.rInterface, slowCt.r / p.area, 1e-6);
    close(m.rTotal, macroscopic(s, p).rTotal + slowCt.r / p.area, 1e-6);
  });

  test("the layers break the (L, A) invariance like gaps do", () => {
    const free = ["area", "thickness"] as const;
    expect(structuralDegeneracies(free, s, { electrodes: contacts({}) })).toHaveLength(1);
    expect(
      structuralDegeneracies(free, s, { electrodes: contacts({ chargeTransfer: ct }) }),
    ).toEqual([]);
  });
});

describe("data", () => {
  test("validation, resizing and removal of the layers", () => {
    const e = contacts({ interphase: int, chargeTransfer: ct, interphaseUnderGap: true });
    expect(validContacts(e, s.nx)).toBe(true);
    expect(hasInterfaceLayers(e)).toBe(true);
    expect(hasInterfaceLayers(contacts({}))).toBe(false);
    expect(hasInterfaceLayers(undefined)).toBe(false);
    for (const bad of [
      { interphase: { ...int, thickness: 0 } },
      { interphase: { ...int, sigma: -1 } },
      { interphase: { ...int, eps: 0 } },
      { chargeTransfer: { ...ct, r: 0 } },
      { chargeTransfer: { ...ct, c: -1 } },
      { chargeTransfer: { r: "1", c: 0 } },
      { interphaseUnderGap: 1 },
    ])
      expect(validContacts(contacts(bad as Partial<ContactSurface>), s.nx)).toBe(false);
    const resized = resizeContacts(e, 8);
    expect(resized.top.interphase).toEqual(int);
    expect(resized.top.mask).toHaveLength(8);
    expect(withoutInterfaceLayers(e)).toEqual(contacts({}));
  });

  test("the model description lists the patch elements in physical units", () => {
    const m = describeModel(s, {
      ...p,
      electrodes: contacts({ interphase: int }, { chargeTransfer: ct }),
    });
    const patch = p.area / s.nx;
    const byId = Object.fromEntries(m.elements.map((e) => [e.id, e]));
    close(byId.interphaseTop.r, int.thickness / (int.sigma * patch));
    close(byId.interphaseTop.c, (EPS0 * int.eps * patch) / int.thickness);
    close(byId.ctBottom.r, ct.r / patch);
    close(byId.ctBottom.c, ct.c * patch);
    expect(byId.ctBottom.scaled).toBe(false);
    expect(byId.ctTop).toBeUndefined();
    expect(m.contacts?.[0].interphase).toEqual(int);
  });
});
