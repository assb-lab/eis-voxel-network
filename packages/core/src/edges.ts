import { BULK, GB, type Edges, type Structure } from "./model.ts";

/*
 * Grain boundaries as voxel faces. A flagged face between two bulk voxels
 * puts a δ-thick boundary element in series with the two half-voxel elements.
 */

export function emptyEdges(nx: number, ny: number): Edges {
  return {
    h: new Uint8Array(Math.max(0, nx - 1) * ny),
    v: new Uint8Array(nx * Math.max(0, ny - 1)),
  };
}

/** The structure's edges, or empty ones of the right size. */
export function edgesOf(s: Structure): Edges {
  return s.edges ?? emptyEdges(s.nx, s.ny);
}

export function copyEdges(e: Edges): Edges {
  return { h: Uint8Array.from(e.h), v: Uint8Array.from(e.v) };
}

/** Face between (x, y) and (x+1, y). */
export function hIndex(nx: number, x: number, y: number): number {
  return y * (nx - 1) + x;
}

/** Face between (x, y) and (x, y+1). */
export function vIndex(nx: number, x: number, y: number): number {
  return y * nx + x;
}

/** Whether the face between two 4-neighbouring cells carries a grain boundary. */
export function hasBoundary(s: Structure, x1: number, y1: number, x2: number, y2: number): boolean {
  const e = s.edges;
  if (!e) return false;
  if (y1 === y2) return e.h[hIndex(s.nx, Math.min(x1, x2), y1)] === 1;
  return e.v[vIndex(s.nx, x1, Math.min(y1, y2))] === 1;
}

/** Set (value 1) or clear (0) every face on the outline of the cell rectangle. */
export function outlineRect(
  s: Structure,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  value: number,
): Edges {
  const e = copyEdges(edgesOf(s));
  const [xa, xb] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)];
  for (let y = ya; y <= yb; y++) {
    if (xa > 0) e.h[hIndex(s.nx, xa - 1, y)] = value;
    if (xb < s.nx - 1) e.h[hIndex(s.nx, xb, y)] = value;
  }
  for (let x = xa; x <= xb; x++) {
    if (ya > 0) e.v[vIndex(s.nx, x, ya - 1)] = value;
    if (yb < s.ny - 1) e.v[vIndex(s.nx, x, yb)] = value;
  }
  return e;
}

/** Set or clear every face inside the cell rectangle (each voxel its own grain). */
export function fillRectEdges(
  s: Structure,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  value: number,
): Edges {
  const e = copyEdges(edgesOf(s));
  const [xa, xb] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)];
  for (let y = ya; y <= yb; y++)
    for (let x = xa; x <= xb; x++) {
      if (x < xb) e.h[hIndex(s.nx, x, y)] = value;
      if (y < yb) e.v[vIndex(s.nx, x, y)] = value;
    }
  return e;
}

/**
 * Convert legacy GB voxels (one-voxel-wide lines) to bulk voxels with a
 * boundary face. Each line yields one boundary: on the face towards the
 * non-GB neighbour above (horizontal lines) or to the left (vertical lines).
 */
export function convertGbCells(s: Structure): Structure {
  const { nx, ny } = s;
  const cells = Uint8Array.from(s.cells);
  const e = copyEdges(edgesOf(s));
  const isGb = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < nx && y < ny && s.cells[y * nx + x] === GB;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      if (!isGb(x, y)) continue;
      cells[y * nx + x] = BULK;
      const up = y > 0 && !isGb(x, y - 1);
      const down = y < ny - 1 && !isGb(x, y + 1);
      const left = x > 0 && !isGb(x - 1, y);
      const right = x < nx - 1 && !isGb(x + 1, y);
      // At a crossing all four neighbours are GB. Continue both lines there
      // rather than opening a bulk-only shortcut through the converted junction.
      const horizontal = isGb(x - 1, y) && isGb(x + 1, y);
      const vertical = isGb(x, y - 1) && isGb(x, y + 1);
      // Part of a horizontal line (bulk above or below): boundary on the upper face.
      if (up || (down && y === 0) || horizontal) {
        if (y > 0) e.v[vIndex(nx, x, y - 1)] = 1;
        else if (ny > 1) e.v[vIndex(nx, x, y)] = 1;
      }
      // Part of a vertical line (bulk left or right): boundary on the left face.
      if (left || (right && x === 0) || vertical) {
        if (x > 0) e.h[hIndex(nx, x - 1, y)] = 1;
        else if (nx > 1) e.h[hIndex(nx, x, y)] = 1;
      }
    }
  return { nx, ny, cells, edges: e };
}

/** "0"/"1" string per face, h faces followed by v faces. */
export function encodeEdges(e: Edges): string {
  let out = "";
  for (const a of [e.h, e.v]) for (let i = 0; i < a.length; i++) out += a[i] ? "1" : "0";
  return out;
}

export function decodeEdges(text: string, nx: number, ny: number): Edges {
  const e = emptyEdges(nx, ny);
  for (let i = 0; i < e.h.length; i++) e.h[i] = text[i] === "1" ? 1 : 0;
  for (let i = 0; i < e.v.length; i++) e.v[i] = text[e.h.length + i] === "1" ? 1 : 0;
  return e;
}

export function edgeStringLength(nx: number, ny: number): number {
  return Math.max(0, nx - 1) * ny + nx * Math.max(0, ny - 1);
}
