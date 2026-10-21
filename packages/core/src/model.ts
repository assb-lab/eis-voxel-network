/** Vacuum permittivity [F/m]. */
export const EPS0 = 8.8541878128e-12;

/** Cell (voxel) types. */
export const BULK = 0;
export const GB = 1;
export const VOID = 2;
export type CellType = typeof BULK | typeof GB | typeof VOID;

/**
 * A 2D voxel structure. `cells[y * nx + x]`, y = 0 is the top row (next to the
 * top electrode), y = ny - 1 the bottom row.
 */
export interface Structure {
  nx: number;
  ny: number;
  cells: Uint8Array;
  /**
   * Grain boundaries on voxel faces (Eckhardt et al. 2021, Fig. 1c/d):
   * h[y·(nx−1)+x] separates (x, y)|(x+1, y), v[y·nx+x] separates (x, y)|(x, y+1).
   */
  edges?: Edges;
}

export interface Edges {
  h: Uint8Array;
  v: Uint8Array;
}

/** Electrode contact is independent of the internal void voxels. */
export interface ContactSurface {
  /** 1 = contact, 0 = capacitive gap; one equal-area column per entry. */
  mask: number[];
  gap: number;
  eps: number;
}
export interface ElectrodeContacts {
  top: ContactSurface;
  bottom: ContactSurface;
}

export function resizeContacts(e: ElectrodeContacts, nx: number): ElectrodeContacts {
  const side = (s: ContactSurface): ContactSurface => ({
    ...s,
    mask: Array.from({ length: nx }, (_, x) => s.mask[x] ?? 1),
  });
  return { top: side(e.top), bottom: side(e.bottom) };
}

export function validContacts(e: unknown, nx: number): e is ElectrodeContacts {
  if (!e || typeof e !== "object") return false;
  return ["top", "bottom"].every((key) => {
    const side = (e as Record<string, ContactSurface>)[key];
    return (
      side &&
      Array.isArray(side.mask) &&
      side.mask.length === nx &&
      side.mask.every((v) => v === 0 || v === 1) &&
      Number.isFinite(side.gap) &&
      side.gap >= 0 &&
      Number.isFinite(side.eps) &&
      side.eps > 0
    );
  });
}

/** Physical model parameters, all in SI units. */
export interface ModelParams {
  /** Add a half GB at each bulk end face of a complete regular-grain stack. */
  endCorrection?: boolean;
  electrodes?: ElectrodeContacts;
  /** Bulk (grain interior) conductivity [S/m]. */
  sigmaBulk: number;
  /** Bulk relative permittivity [-]. */
  epsBulk: number;
  /** Grain boundary conductivity [S/m]. */
  sigmaGb: number;
  /** Grain boundary relative permittivity [-]. */
  epsGb: number;
  /** Grain boundary thickness δ [m]. */
  delta: number;
  /** Void (pore) relative permittivity [-], ~1 for gas/vacuum. */
  epsVoid: number;
  /** Electrode area A [m²]. */
  area: number;
  /** Sample thickness L [m]. */
  thickness: number;
  /** Edge length of one square particle [m]. */
  particleSize: number;
  /** Grid cells per particle edge (k). The voxel edge is d = particleSize / k. */
  cellsPerParticle: number;
  /** Insert a δ-thick grain boundary between adjacent bulk cells of different k×k particles. */
  autoGb: boolean;
  /** Series resistance (leads, contacts) [Ω]. */
  rs: number;
  /** Electrode CPE Q [F·s^(n-1)]; 0 disables the electrode element. */
  cpeQ: number;
  /** Electrode CPE exponent n [-]. */
  cpeN: number;
}

/** Voxel edge length d [m]. */
export function voxelSize(p: Pick<ModelParams, "particleSize" | "cellsPerParticle">): number {
  return p.particleSize / Math.max(1, Math.round(p.cellsPerParticle));
}

export function countCells(s: Structure): { bulk: number; gb: number; void: number } {
  let bulk = 0;
  let gb = 0;
  let voids = 0;
  for (let i = 0; i < s.nx * s.ny; i++) {
    const c = s.cells[i];
    if (c === GB) gb++;
    else if (c === VOID) voids++;
    else bulk++;
  }
  return { bulk, gb, void: voids };
}

/** Area fraction of void cells in the drawn grid. */
export function voidFraction(s: Structure): number {
  return countCells(s).void / (s.nx * s.ny);
}

/** Regular particle end correction is separate from physical electrode contacts. */
export function canCorrectEnds(
  s: Structure,
  o: { cellsPerParticle: number; autoGb: boolean; electrodes?: ElectrodeContacts },
): boolean {
  const k = Math.max(1, Math.round(o.cellsPerParticle));
  return o.autoGb && !o.electrodes && !s.cells.includes(GB) && s.ny % k === 0;
}
