/**
 * In-place LDLᵀ factorisation and solve of a complex *symmetric* (not Hermitian)
 * banded matrix, as produced by nodal analysis of an RC network.
 *
 * Only the lower band is stored: entry (i, j) with 0 ≤ i − j ≤ bw lives at
 * `i * (bw + 1) + (i − j)`. No pivoting is done; nodal admittance matrices with
 * passive elements are well behaved without it.
 */
export class ComplexBand {
  readonly n: number;
  readonly bw: number;
  readonly re: Float64Array;
  readonly im: Float64Array;
  private readonly tRe: Float64Array;
  private readonly tIm: Float64Array;

  constructor(n: number, bw: number) {
    this.n = n;
    this.bw = Math.min(bw, Math.max(0, n - 1));
    const size = n * (this.bw + 1);
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.tRe = new Float64Array(this.bw + 1);
    this.tIm = new Float64Array(this.bw + 1);
  }

  clear(): void {
    this.re.fill(0);
    this.im.fill(0);
  }

  /** Add (re, im) to entry (i, j); i and j may be given in any order. */
  add(i: number, j: number, re: number, im: number): void {
    const r = i >= j ? i : j;
    const c = i >= j ? j : i;
    const k = r * (this.bw + 1) + (r - c);
    this.re[k] += re;
    this.im[k] += im;
  }

  /** Factor A = L D Lᵀ in place (L unit lower, D stored on the diagonal). */
  factor(): void {
    const { n, bw, re, im, tRe, tIm } = this;
    const w = bw + 1;
    for (let j = 0; j < n; j++) {
      const dk = j * w;
      const dRe = re[dk];
      const dIm = im[dk];
      const den = dRe * dRe + dIm * dIm;
      const invRe = dRe / den;
      const invIm = -dIm / den;
      const iMax = Math.min(n - 1, j + bw);
      // Copy column j below the diagonal (original values a_ij).
      for (let i = j + 1; i <= iMax; i++) {
        const k = i * w + (i - j);
        tRe[i - j] = re[k];
        tIm[i - j] = im[k];
      }
      // Schur complement update: a_mi -= a_mj * a_ij / d_j  for j < i ≤ m.
      for (let i = j + 1; i <= iMax; i++) {
        const aRe = tRe[i - j];
        const aIm = tIm[i - j];
        if (aRe === 0 && aIm === 0) continue;
        // l_ij = a_ij / d_j
        const lRe = aRe * invRe - aIm * invIm;
        const lIm = aRe * invIm + aIm * invRe;
        for (let m = i; m <= iMax; m++) {
          const bRe = tRe[m - j];
          const bIm = tIm[m - j];
          if (bRe === 0 && bIm === 0) continue;
          const k = m * w + (m - i);
          re[k] -= bRe * lRe - bIm * lIm;
          im[k] -= bRe * lIm + bIm * lRe;
        }
        const k = i * w + (i - j);
        re[k] = lRe;
        im[k] = lIm;
      }
    }
  }

  /** Solve A x = b using the factorisation; b is overwritten with x. */
  solve(bRe: Float64Array, bIm: Float64Array): void {
    const { n, bw, re, im } = this;
    const w = bw + 1;
    // Forward: L y = b
    for (let i = 0; i < n; i++) {
      let sRe = bRe[i];
      let sIm = bIm[i];
      const j0 = Math.max(0, i - bw);
      for (let j = j0; j < i; j++) {
        const k = i * w + (i - j);
        const lRe = re[k];
        const lIm = im[k];
        sRe -= lRe * bRe[j] - lIm * bIm[j];
        sIm -= lRe * bIm[j] + lIm * bRe[j];
      }
      bRe[i] = sRe;
      bIm[i] = sIm;
    }
    // Diagonal: z = y / d
    for (let i = 0; i < n; i++) {
      const k = i * w;
      const dRe = re[k];
      const dIm = im[k];
      const den = dRe * dRe + dIm * dIm;
      const xr = bRe[i];
      const xi = bIm[i];
      bRe[i] = (xr * dRe + xi * dIm) / den;
      bIm[i] = (xi * dRe - xr * dIm) / den;
    }
    // Backward: Lᵀ x = z
    for (let j = n - 1; j >= 0; j--) {
      let sRe = bRe[j];
      let sIm = bIm[j];
      const iMax = Math.min(n - 1, j + bw);
      for (let i = j + 1; i <= iMax; i++) {
        const k = i * w + (i - j);
        const lRe = re[k];
        const lIm = im[k];
        sRe -= lRe * bRe[i] - lIm * bIm[i];
        sIm -= lRe * bIm[i] + lIm * bRe[i];
      }
      bRe[j] = sRe;
      bIm[j] = sIm;
    }
  }
}
