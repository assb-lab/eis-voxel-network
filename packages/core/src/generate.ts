import { copyEdges, emptyEdges, hIndex, vIndex, withVoidBoundaries } from "./edges.ts";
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
  /** Separate grains by grain boundaries. */
  gbLines: boolean;
  /**
   * "edges" (default): boundaries on the voxel faces between grains, as in
   * Eckhardt et al.; "cells": legacy one-voxel-wide GB lines.
   */
  gbMode?: "edges" | "cells";
  /** Line void–bulk faces in edges mode (default true). */
  voidGb?: boolean;
  /** Target void fraction of the entire drawn grid [0, 1). */
  voidFraction: number;
  /** Void clusters are grown from seeds; larger values give larger pores. */
  voidCluster: number;
  seed: number;
}

/**
 * Square grains separated by GB lines (a brick-layer–like arrangement) with
 * randomly placed voids. In "edges" mode, void–bulk faces carry a boundary
 * unless voidGb is false (see voidBoundaries).
 */
export function generateGrains(o: GrainOptions): Structure {
  const { nx, ny } = o;
  const cells = new Uint8Array(nx * ny).fill(BULK);
  const g = Math.max(1, o.grain);
  if (o.gbLines && o.gbMode === "cells") {
    const period = g + 1;
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) if (x % period === g || y % period === g) cells[y * nx + x] = GB;
    return {
      nx,
      ny,
      cells: addVoids({ nx, ny, cells }, o.voidFraction, o.voidCluster, o.seed).cells,
    };
  }
  const edges = emptyEdges(nx, ny);
  if (o.gbLines) {
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        if (x < nx - 1 && (x + 1) % g === 0) edges.h[hIndex(nx, x, y)] = 1;
        if (y < ny - 1 && (y + 1) % g === 0) edges.v[vIndex(nx, x, y)] = 1;
      }
  }
  const structure: Structure = {
    nx,
    ny,
    cells: addVoids({ nx, ny, cells }, o.voidFraction, o.voidCluster, o.seed).cells,
    edges,
  };
  return o.voidGb === false ? structure : withVoidBoundaries(structure);
}

/** Turn a fraction of the non-void cells into voids, grown as clusters. */
export function addVoids(s: Structure, fraction: number, cluster: number, seed: number): Structure {
  const { nx, ny } = s;
  const cells = Uint8Array.from(s.cells);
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
  return {
    nx,
    ny,
    cells,
    edges: s.edges && copyEdges(s.edges),
    ...(s.cracks ? { cracks: copyEdges(s.cracks) } : {}),
  };
}

/** Resize a structure, keeping the overlapping region and filling new cells with bulk. */
export function resize(s: Structure, nx: number, ny: number): Structure {
  const cells = new Uint8Array(nx * ny).fill(BULK);
  for (let y = 0; y < Math.min(ny, s.ny); y++)
    for (let x = 0; x < Math.min(nx, s.nx); x++) cells[y * nx + x] = s.cells[y * s.nx + x];
  const faces = (src: Structure["edges"]) => {
    if (!src) return undefined;
    const out = emptyEdges(nx, ny);
    for (let y = 0; y < Math.min(ny, s.ny); y++)
      for (let x = 0; x < Math.min(nx, s.nx); x++) {
        if (x < Math.min(nx, s.nx) - 1) out.h[hIndex(nx, x, y)] = src.h[hIndex(s.nx, x, y)];
        if (y < Math.min(ny, s.ny) - 1) out.v[vIndex(nx, x, y)] = src.v[vIndex(s.nx, x, y)];
      }
    return out;
  };
  const edges = faces(s.edges);
  const cracks = faces(s.cracks);
  return { nx, ny, cells, ...(edges ? { edges } : {}), ...(cracks ? { cracks } : {}) };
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
