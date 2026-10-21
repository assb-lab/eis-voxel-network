/** Small dense linear algebra helpers (row-major, square matrices as number[][]). */

/** Solve A x = b by Gaussian elimination with partial pivoting. Returns null if singular. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = zeros(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/** Inverse of a symmetric positive (semi)definite matrix; null if singular. */
export function invert(A: number[][]): number[][] | null {
  const n = A.length;
  const inv: number[][] = [];
  for (let c = 0; c < n; c++) {
    const e = zeros(n);
    e[c] = 1;
    const col = solveLinear(A, e);
    if (!col) return null;
    inv.push(col);
  }
  // inv holds columns; transpose (symmetric anyway).
  return inv[0].map((_, i) => inv.map((col) => col[i]));
}

export function zeros(n: number): number[] {
  return Array.from({ length: n }, () => 0);
}
