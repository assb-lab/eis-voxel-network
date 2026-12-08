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
  /**
   * Cracks on voxel faces, independent of the grain boundaries (same indexing
   * as `edges`). A cracked face adds a thin opening of width `CrackProps.width`
   * in series with the branch across it (and with a GB element on the same face).
   */
  cracks?: Edges;
}

/**
 * The opening of the cracks of a structure: area-specific impedance
 * zA = width / (σ + jωε₀ε_r) [Ω m²] per cracked face (thin-layer approximation,
 * outside the voxel thickness like a GB element).
 */
export interface CrackProps {
  /** Opening width w [m]; 0 is the no-crack limit. */
  width: number;
  /** Relative permittivity of the filling (1 for an empty crack). */
  eps: number;
  /** Conductivity of the filling [S/m] (0 for an empty crack). */
  sigma: number;
}

/** An empty 1 µm opening. */
export const DEFAULT_CRACK: CrackProps = { width: 1e-6, eps: 1, sigma: 0 };

export function validCrack(c: unknown): c is CrackProps {
  if (!c || typeof c !== "object") return false;
  const v = c as CrackProps;
  return (
    Number.isFinite(v.width) &&
    v.width >= 0 &&
    Number.isFinite(v.eps) &&
    v.eps > 0 &&
    Number.isFinite(v.sigma) &&
    v.sigma >= 0
  );
}

/**
 * Crack faces of a structure: in total, perpendicular to the current (faces
 * between rows, which block it) and parallel to it (faces between columns), and
 * the projected blocking fraction: the share of columns crossed by at least one
 * perpendicular crack face. A 2D cross-section; it says nothing directly about a
 * 3D crack area or volume fraction.
 */
export function crackStats(s: Structure): {
  faces: number;
  perpendicular: number;
  parallel: number;
  projectedBlocking: number;
} {
  const c = s.cracks;
  if (!c) return { faces: 0, perpendicular: 0, parallel: 0, projectedBlocking: 0 };
  let parallel = 0;
  for (const v of c.h) parallel += v;
  let perpendicular = 0;
  let blocked = 0;
  for (let x = 0; x < s.nx; x++) {
    let col = 0;
    for (let y = 0; y + 1 < s.ny; y++) col += c.v[y * s.nx + x];
    perpendicular += col;
    if (col) blocked++;
  }
  return {
    faces: parallel + perpendicular,
    perpendicular,
    parallel,
    projectedBlocking: s.nx ? blocked / s.nx : 0,
  };
}

export interface Edges {
  h: Uint8Array;
  v: Uint8Array;
}

/**
 * Interphase on an electrode's contact patches (e.g. a decomposition layer):
 * area-specific impedance z_A = d/(σ + jωε₀ε_r) [Ω·m²], added in physical units.
 */
export interface InterphaseLayer {
  /** Thickness d [m]. */
  thickness: number;
  /** Conductivity [S/m]; 0 blocks DC. */
  sigma: number;
  /** Relative permittivity [-]. */
  eps: number;
}

/** Charge transfer on an electrode's contact patches: z_A = 1/(1/r + jωc) [Ω·m²]. */
export interface ChargeTransfer {
  /** Area-specific charge-transfer resistance r_ct [Ω·m²]. */
  r: number;
  /** Area-specific double-layer capacitance c_dl [F/m²]. */
  c: number;
}

export const DEFAULT_INTERPHASE: InterphaseLayer = { thickness: 10e-9, sigma: 1e-4, eps: 10 };
export const DEFAULT_CHARGE_TRANSFER: ChargeTransfer = { r: 1e-4, c: 0.1 };

/** Electrode contact is independent of the internal void voxels. */
export interface ContactSurface {
  /** 1 = contact, 0 = capacitive gap; one equal-area column per entry. */
  mask: number[];
  gap: number;
  eps: number;
  /** Interphase on the contact patches (off when absent). */
  interphase?: InterphaseLayer;
  /** Charge transfer on the contact patches (off when absent). */
  chargeTransfer?: ChargeTransfer;
  /** Keep the interphase under the gaps too (left after delamination), in series with the gap. */
  interphaseUnderGap?: boolean;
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

export function validInterphase(l: unknown): l is InterphaseLayer {
  if (!l || typeof l !== "object") return false;
  const { thickness, sigma, eps } = l as Record<string, unknown>;
  return (
    typeof thickness === "number" &&
    typeof sigma === "number" &&
    typeof eps === "number" &&
    Number.isFinite(thickness) &&
    Number.isFinite(sigma) &&
    Number.isFinite(eps) &&
    thickness > 0 &&
    sigma >= 0 &&
    eps > 0
  );
}

export function validChargeTransfer(ct: unknown): ct is ChargeTransfer {
  if (!ct || typeof ct !== "object") return false;
  const { r, c } = ct as Record<string, unknown>;
  return (
    typeof r === "number" &&
    typeof c === "number" &&
    Number.isFinite(r) &&
    Number.isFinite(c) &&
    r > 0 &&
    c >= 0
  );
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
      side.eps > 0 &&
      (side.interphase === undefined || validInterphase(side.interphase)) &&
      (side.chargeTransfer === undefined || validChargeTransfer(side.chargeTransfer)) &&
      (side.interphaseUnderGap === undefined || typeof side.interphaseUnderGap === "boolean")
    );
  });
}

/** Whether either electrode has an interphase or charge transfer. */
export function hasInterfaceLayers(e: ElectrodeContacts | undefined): boolean {
  return !!e && [e.top, e.bottom].some((side) => !!side.interphase || !!side.chargeTransfer);
}

/** The same contacts without interphase and charge transfer (masks and gaps kept). */
export function withoutInterfaceLayers(e: ElectrodeContacts): ElectrodeContacts {
  const strip = ({ mask, gap, eps }: ContactSurface): ContactSurface => ({ mask, gap, eps });
  return { top: strip(e.top), bottom: strip(e.bottom) };
}

/** Physical model parameters, all in SI units. */
export interface ModelParams {
  /** Add a half GB at each bulk end face of a complete regular-grain stack. */
  endCorrection?: boolean;
  electrodes?: ElectrodeContacts;
  /** Opening of the structure's crack faces (DEFAULT_CRACK when absent). */
  crack?: CrackProps;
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

/** Column x touches the electrode: in contact, or a zero-depth gap (its electrical limit). */
export function inContact(side: ContactSurface, x: number): boolean {
  return side.mask[x] !== 0 || !(side.gap > 0);
}

/** Fraction of columns in electrical contact. */
export function contactFraction(side: ContactSurface): number {
  if (!side.mask.length) return 1;
  let n = 0;
  for (let x = 0; x < side.mask.length; x++) if (inContact(side, x)) n++;
  return n / side.mask.length;
}

/** Whether any column of either electrode has a capacitive gap. */
export function hasGaps(e: ElectrodeContacts | undefined): boolean {
  return !!e && [e.top, e.bottom].some((side) => contactFraction(side) < 1);
}

export type EndCorrectionBlocker = "autoGb" | "rows" | "legacy" | "contacts";

/**
 * Why the regular-grain end correction cannot apply, or null when it can. It
 * needs complete k×k grains in the stacking direction and full electrode contact
 * (a representative-volume approximation, not a physical interface).
 */
export function endCorrectionBlocker(
  s: Structure,
  o: { cellsPerParticle: number; autoGb: boolean; electrodes?: ElectrodeContacts },
): EndCorrectionBlocker | null {
  const k = Math.max(1, Math.round(o.cellsPerParticle));
  if (!o.autoGb) return "autoGb";
  if (s.ny % k !== 0) return "rows";
  if (s.cells.includes(GB)) return "legacy";
  if (hasGaps(o.electrodes)) return "contacts";
  return null;
}

export function canCorrectEnds(
  s: Structure,
  o: { cellsPerParticle: number; autoGb: boolean; electrodes?: ElectrodeContacts },
): boolean {
  return endCorrectionBlocker(s, o) === null;
}
