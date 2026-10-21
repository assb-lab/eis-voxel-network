import { BULK, GB, VOID, type Structure } from "./model.ts";

/** Small deterministic PRNG (mulberry32) so generated structures are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function filled(nx: number, ny: number, type: number = BULK): Structure {
  return { nx, ny, cells: new Uint8Array(nx * ny).fill(type) };
}

export interface GrainOptions {
  nx: number;
  ny: number;
  /** Bulk cells per grain edge. */
  grain: number;
  /** Draw one-voxel GB lines between grains. */
  gbLines: boolean;
  /** Fraction of non-GB cells turned into voids [0, 1). */
  voidFraction: number;
  /** Void clusters are grown from seeds; larger values give larger pores. */
  voidCluster: number;
  seed: number;
}

/**
 * Square grains separated by GB lines (a brick-layer–like arrangement) with
 * randomly placed voids.
 */
export function generateGrains(o: GrainOptions): Structure {
  const { nx, ny } = o;
  const cells = new Uint8Array(nx * ny).fill(BULK);
  const period = o.grain + (o.gbLines ? 1 : 0);
  if (o.gbLines && o.grain > 0) {
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        if (x % period === o.grain || y % period === o.grain) cells[y * nx + x] = GB;
  }
  return {
    nx,
    ny,
    cells: addVoids({ nx, ny, cells }, o.voidFraction, o.voidCluster, o.seed).cells,
  };
}

/** Turn a fraction of the non-void cells into voids, grown as clusters. */
export function addVoids(s: Structure, fraction: number, cluster: number, seed: number): Structure {
  const { nx, ny } = s;
  const cells = Uint8Array.from(s.cells as ArrayLike<number>);
  const rand = rng(seed);
  const total = nx * ny;
  let target = Math.round(Math.min(0.95, Math.max(0, fraction)) * total);
  for (let i = 0; i < total; i++) if (cells[i] === VOID) target--;
  let guard = total * 20;
  while (target > 0 && guard-- > 0) {
    let x = Math.floor(rand() * nx);
    let y = Math.floor(rand() * ny);
    const size = 1 + Math.floor(rand() * Math.max(1, cluster));
    for (let k = 0; k < size && target > 0; k++) {
      const i = y * nx + x;
      if (cells[i] !== VOID) {
        cells[i] = VOID;
        target--;
      }
      // Random walk to grow a connected pore.
      const dir = Math.floor(rand() * 4);
      x = Math.min(nx - 1, Math.max(0, x + (dir === 0 ? 1 : dir === 1 ? -1 : 0)));
      y = Math.min(ny - 1, Math.max(0, y + (dir === 2 ? 1 : dir === 3 ? -1 : 0)));
    }
  }
  return { nx, ny, cells };
}

/** Resize a structure, keeping the overlapping region and filling new cells with bulk. */
export function resize(s: Structure, nx: number, ny: number): Structure {
  const cells = new Uint8Array(nx * ny).fill(BULK);
  for (let y = 0; y < Math.min(ny, s.ny); y++)
    for (let x = 0; x < Math.min(nx, s.nx); x++) cells[y * nx + x] = s.cells[y * s.nx + x];
  return { nx, ny, cells };
}

/** Compact string encoding ("0", "1", "2" per cell) for persistence. */
export function encodeCells(cells: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < cells.length; i++) s += String(cells[i]);
  return s;
}

export function decodeCells(s: string, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n && i < s.length; i++) {
    const v = s.charCodeAt(i) - 48;
    out[i] = v === GB || v === VOID ? v : BULK;
  }
  return out;
}
