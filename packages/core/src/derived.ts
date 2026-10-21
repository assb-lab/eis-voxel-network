import { EPS0 } from "./model.ts";

export interface Derived {
  /** |Z| [Ω] */
  mod: Float64Array;
  /** Phase [deg] (negative for capacitive). */
  phase: Float64Array;
  /** Real part of the complex capacitance C* = 1/(jωZ) [F]. */
  cRe: Float64Array;
  /** Loss part C'' [F] with C* = C' − jC''. */
  cIm: Float64Array;
  /** Real relative permittivity ε'_r = C' L / (ε0 A). */
  epsRe: Float64Array;
  /** Dielectric loss ε''_r. */
  epsIm: Float64Array;
  /** Real conductivity σ′ = (L/A) Re(1/Z) [S/m]. */
  sigmaRe: Float64Array;
}

/** Bode, complex capacitance, complex permittivity and conductivity representations. */
export function derive(
  freq: ArrayLike<number>,
  re: ArrayLike<number>,
  im: ArrayLike<number>,
  area: number,
  thickness: number,
): Derived {
  const n = freq.length;
  const out: Derived = {
    mod: new Float64Array(n),
    phase: new Float64Array(n),
    cRe: new Float64Array(n),
    cIm: new Float64Array(n),
    epsRe: new Float64Array(n),
    epsIm: new Float64Array(n),
    sigmaRe: new Float64Array(n),
  };
  const g = thickness / (EPS0 * area);
  for (let i = 0; i < n; i++) {
    const w = 2 * Math.PI * freq[i];
    const m2 = re[i] * re[i] + im[i] * im[i];
    out.mod[i] = Math.sqrt(m2);
    out.phase[i] = (Math.atan2(im[i], re[i]) * 180) / Math.PI;
    out.cRe[i] = -im[i] / (w * m2);
    out.cIm[i] = re[i] / (w * m2);
    out.epsRe[i] = out.cRe[i] * g;
    out.epsIm[i] = out.cIm[i] * g;
    out.sigmaRe[i] = ((thickness / area) * re[i]) / m2;
  }
  return out;
}

/** Gaussian noise (Box–Muller) from a uniform generator. */
export function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
