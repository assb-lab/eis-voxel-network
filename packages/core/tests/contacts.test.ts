import { expect, test } from "vite-plus/test";
import {
  EPS0,
  filled,
  simulate,
  macroscopic,
  structuralDegeneracies,
  logFrequencies,
  contactFraction,
  hasGaps,
  type ModelParams,
  type ElectrodeContacts,
} from "../src/index.ts";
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
const f = [0.001, 1, 1e3, 1e6, 1e9];
const s = filled(5, 9);
function contacts(nx: number, mask = 1, gap = 1e-7, eps = 1): ElectrodeContacts {
  return {
    top: { mask: Array(nx).fill(mask), gap, eps },
    bottom: { mask: Array(nx).fill(1), gap, eps },
  };
}
function close(a: number, b: number, tol = 1e-8) {
  expect(Math.abs(a - b)).toBeLessThan(tol * Math.max(1e-20, Math.abs(b)));
}

test("all contact keeps the original finite-grid impedance", () => {
  const base = simulate(s, p, f),
    actual = simulate(s, { ...p, electrodes: contacts(s.nx) }, f);
  f.forEach((_, i) => {
    close(actual.re[i], base.re[i]);
    close(actual.im[i], base.im[i]);
  });
});
test.each([1, 2])(
  "%s full electrode gaps equal independent plane capacitors in series",
  (count) => {
    const electrodes = contacts(s.nx, 0);
    if (count === 2) electrodes.bottom.mask.fill(0);
    const z = simulate(s, { ...p, electrodes }, f);
    f.forEach((freq, i) => {
      const w = 2 * Math.PI * freq,
        b = w * EPS0 * p.epsBulk;
      const g = p.thickness / p.area,
        den = p.sigmaBulk ** 2 + b ** 2;
      close(z.re[i], (g * p.sigmaBulk) / den, 1e-6);
      close(z.im[i], (-g * b) / den - (count * electrodes.top.gap) / (w * EPS0 * p.area));
    });
    expect(macroscopic(s, { ...p, electrodes }).rTotal).toBe(Infinity);
  },
);
test("gap impedance is independent of sample L and scales with gap depth / permittivity", () => {
  const electrodes = contacts(s.nx, 0);
  const gapIm = (thickness: number, multiplier: number, eps: number) => {
    const params = {
      ...p,
      thickness,
      electrodes: { ...electrodes, top: { ...electrodes.top, gap: 1e-7 * multiplier, eps } },
    };
    const total = simulate(s, params, [1e4]),
      bulk = simulate(s, { ...p, thickness }, [1e4]);
    return total.im[0] - bulk.im[0];
  };
  close(gapIm(p.thickness * 2, 1, 1), gapIm(p.thickness, 1, 1));
  close(gapIm(p.thickness, 2, 1), gapIm(p.thickness, 1, 1) * 2);
  close(gapIm(p.thickness, 1, 2), gapIm(p.thickness, 1, 1) / 2);
});
test("a zero-depth gap reduces to full contact", () => {
  const a = simulate(s, p, f),
    b = simulate(s, { ...p, electrodes: contacts(s.nx, 0, 0) }, f);
  f.forEach((_, i) => {
    close(a.re[i], b.re[i]);
    close(a.im[i], b.im[i]);
  });
});
test("fixed electrode gaps break the L/A scaling invariance", () => {
  const free = ["area", "thickness"] as const;
  expect(structuralDegeneracies(free, s)).toHaveLength(1);
  expect(structuralDegeneracies(free, s, { electrodes: contacts(s.nx, 0) })).toEqual([]);
});

test("Fig.6 qualitative trend in a 2D strip: centered and finer contacts reduce constriction", () => {
  const n = 24,
    grid = filled(n, n);
  const resistance = (columns: number[]) => {
    const e = contacts(n);
    e.top.mask = Array.from({ length: n }, (_, x) => (columns.includes(x) ? 1 : 0));
    return macroscopic(grid, { ...p, electrodes: e }).rTotal;
  };
  const center = resistance([9, 10, 11, 12, 13, 14]);
  const edge = resistance([0, 1, 2, 3, 4, 5]);
  const fine = resistance([1, 5, 9, 13, 17, 21]);
  expect(edge).toBeGreaterThan(center);
  expect(center).toBeGreaterThan(fine);
});

test("Fig.7 qualitative trend: permittivity and gap depth shift the constriction time", () => {
  const n = 24,
    grid = filled(n, n),
    freq = Array.from(logFrequencies(1e8, 1, 10));
  const params = { ...p, sigmaBulk: 0.046, epsBulk: 150 };
  const bare = simulate(grid, params, freq);
  const peak = (gap: number, eps: number) => {
    const e = contacts(n, 0, gap, eps);
    e.top.mask = Array.from({ length: n }, (_, x) => (x >= 9 && x < 15 ? 1 : 0));
    const z = simulate(grid, { ...params, electrodes: e }, freq);
    const loss = Array.from(z.im, (im, i) => bare.im[i] - im);
    const i = loss.indexOf(Math.max(...loss));
    return { f: freq[i], r: z.re.at(-1)! };
  };
  const a = peak(1e-7, 1),
    dielectric = peak(1e-7, 10),
    thin = peak(1e-8, 1),
    thick = peak(1e-6, 1);
  close(a.r, dielectric.r, 1e-7);
  close(a.r, thick.r, 1e-7);
  expect(dielectric.f).toBeLessThan(a.f);
  expect(thick.f).toBeGreaterThan(a.f);
  close(dielectric.f, thin.f);
});

// docs/contact-validation.md quotes these values; keep the document and the solver in step.
test("Fig.6 table values (24×24, 25 % top contact)", () => {
  const n = 24,
    grid = filled(n, n);
  const resistance = (columns: number[]) => {
    const e = contacts(n);
    e.top.mask = Array.from({ length: n }, (_, x) => (columns.includes(x) ? 1 : 0));
    return macroscopic(grid, { ...p, electrodes: e }).rTotal;
  };
  expect(resistance([0, 1, 2, 3, 4, 5])).toBeCloseTo(164.62, 2);
  expect(resistance([9, 10, 11, 12, 13, 14])).toBeCloseTo(134.327, 2);
  expect(resistance([1, 5, 9, 13, 17, 21])).toBeCloseTo(110.257, 2);
});

test("Fig.7 loss-peak frequencies quoted in the validation note", () => {
  const n = 24,
    grid = filled(n, n),
    freq = Array.from(logFrequencies(1e8, 1, 10));
  const params = { ...p, sigmaBulk: 0.046, epsBulk: 150 };
  const bare = simulate(grid, params, freq);
  const peak = (gap: number, eps: number) => {
    const e = contacts(n, 0, gap, eps);
    e.top.mask = Array.from({ length: n }, (_, x) => (x >= 9 && x < 15 ? 1 : 0));
    const z = simulate(grid, { ...params, electrodes: e }, freq);
    const loss = Array.from(z.im, (im, i) => bare.im[i] - im);
    return freq[loss.indexOf(Math.max(...loss))];
  };
  // On the 10-per-decade grid: 10^5.5, 10^4.5, 10^4.5 and 10^6.3 Hz.
  expect(peak(1e-7, 1) / 316228).toBeCloseTo(1, 3);
  expect(peak(1e-7, 10) / 31623).toBeCloseTo(1, 3);
  expect(peak(1e-8, 1) / 31623).toBeCloseTo(1, 3);
  expect(peak(1e-6, 1) / 1995262).toBeCloseTo(1, 3);
});

test("a zero-depth gap counts as contact in the rate and the gap test", () => {
  const side = { mask: [0, 0, 1, 1], gap: 0, eps: 1 };
  expect(contactFraction(side)).toBe(1);
  expect(hasGaps({ top: side, bottom: side })).toBe(false);
  expect(contactFraction({ ...side, gap: 1e-7 })).toBe(0.5);
  expect(hasGaps({ top: { ...side, gap: 1e-7 }, bottom: side })).toBe(true);
});
