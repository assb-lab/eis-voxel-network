import { describe, expect, test } from "vite-plus/test";
import {
  VOID,
  filled,
  fitImpedance,
  macroscopic,
  parseImpedance,
  simulate,
  toModelParams,
  PARAM_KEYS,
  type ParamSpecs,
} from "../src/index.ts";

const values = {
  sigmaBulk: 0.05,
  epsBulk: 100,
  sigmaGb: 1e-5,
  epsGb: 100,
  delta: 1e-8,
  epsVoid: 1,
  area: 1e-4,
  thickness: 5e-4,
  particleSize: 2e-6,
  rs: 0,
  cpeQ: 1e-6,
  cpeN: 1,
};
const opts = { cellsPerParticle: 1, autoGb: false, useCpe: false };
const params = toModelParams(values, opts);
const structure = filled(3, 3);
const freq = [1e5, 1e4, 1e3];
const data = simulate(structure, params, freq);
const settings = { fMin: 0, fMax: Infinity, maxIterations: 30, weighting: "modulus" as const };
function specs(): ParamSpecs {
  return Object.fromEntries(
    PARAM_KEYS.map((k) => [
      k,
      {
        value: values[k],
        min: k === "rs" ? 0 : values[k] / 10,
        max: values[k] * 10 + 1e-10,
        fit: false,
      },
    ]),
  ) as ParamSpecs;
}

describe("review regressions", () => {
  test("missing impedance cells are skipped instead of becoming zero", () => {
    const p = parseImpedance("freq/Hz,Re(Z)/Ohm,Im(Z)/Ohm\n1000,10,-1\n100,,-2\n10,30,-3\n1,40,-4");
    expect(p.freq).toEqual([1000, 10, 1]);
    expect(p.re).toEqual([10, 30, 40]);
  });
  test("quoted, reordered CSV columns preserve an explicit imaginary sign", () => {
    const p = parseImpedance(
      '"Im(Z)/Ohm","description, text","freq/Hz","Re(Z)/Ohm"\n"1","a",1000,10\n"2","b",100,20\n"3","c",10,30',
    );
    expect(p.freq).toEqual([1000, 100, 10]);
    expect(p.re).toEqual([10, 20, 30]);
    expect(p.im).toEqual([1, 2, 3]);
    expect(p.flippedImag).toBe(false);
  });
  test.each(["empty", "two", "invalid"])(
    "rejects %s fit data rather than returning a converged zero cost",
    (kind) => {
      const input =
        kind === "empty"
          ? { freq: [], re: [], im: [] }
          : kind === "two"
            ? { freq: freq.slice(0, 2), re: data.re.slice(0, 2), im: data.im.slice(0, 2) }
            : { freq: [0, -1, Infinity], re: [1, 1, 1], im: [-1, -1, -1] };
      expect(() => fitImpedance(structure, specs(), opts, input, settings)).toThrow(/three valid/);
    },
  );
  test("rejects reversed and nonpositive logarithmic fit bounds", () => {
    const s = specs();
    s.sigmaBulk = { value: 0.05, fit: true, min: 1, max: 0.01 };
    expect(() => fitImpedance(structure, s, opts, data, settings)).toThrow(/bounds/);
    s.sigmaBulk.min = 0;
    expect(() => fitImpedance(structure, s, opts, data, settings)).toThrow(/bounds/);
  });
  test("equal bounds fix a parameter at that bound", () => {
    const s = specs();
    s.sigmaBulk = { value: 0.01, fit: true, min: 0.05, max: 0.05 };
    const fit = fitImpedance(structure, s, opts, data, settings);
    expect(fit.values.sigmaBulk).toBe(0.05);
    expect(fit.chi2).toBe(0);
    expect(fit.stdErr.sigmaBulk).toBeUndefined();
  });
  test("rejects an underdetermined fit", () => {
    const s = specs();
    for (const k of PARAM_KEYS) s[k].fit = true;
    expect(() => fitImpedance(structure, s, opts, data, settings)).toThrow(/more residuals/);
  });
  test.each(["all void", "void layer", "insulating bulk"])(
    "%s has zero DC conductivity",
    (kind) => {
      const s = filled(6, 6, kind === "all void" ? VOID : 0);
      if (kind === "void layer") s.cells.fill(VOID, 12, 18);
      const m = macroscopic(s, {
        ...params,
        sigmaBulk: kind === "insulating bulk" ? 0 : params.sigmaBulk,
      });
      expect(m.rTotal).toBe(Infinity);
      expect(m.sigmaTotal).toBe(0);
      expect(m.rBulk).toBe(Infinity);
      expect(m.rGb).toBeNaN();
    },
  );
  test("an isolated conductive island does not masquerade as a DC path", () => {
    const s = filled(6, 6, VOID);
    s.cells[14] = 0;
    expect(macroscopic(s, params).sigmaTotal).toBe(0);
  });
});
