import { edgesOf, hIndex, vIndex } from "./edges.ts";
import {
  BULK,
  DEFAULT_CRACK,
  EPS0,
  VOID,
  canCorrectEnds,
  contactFraction,
  countCells,
  crackStats,
  voxelSize,
  type ChargeTransfer,
  type CrackProps,
  type InterphaseLayer,
  type ModelParams,
  type Structure,
} from "./model.ts";
import { buildNetwork, scaleFactor } from "./solver.ts";

/*
 * Numbers that explain how the drawn grid stands for the sample: its physical
 * size, how many copies of it the sample conversion stacks in series and in
 * parallel, and the value of every element kind (as built by the solver).
 */

export type ElementId =
  | "bulkHalf"
  | "gbFace"
  | "voidHalf"
  | "gbEnd"
  | "legacyCross"
  | "legacyAlong"
  | "gapTop"
  | "gapBottom"
  | "crack"
  | "interphaseTop"
  | "interphaseBottom"
  | "ctTop"
  | "ctBottom";

export interface ElementInfo {
  id: ElementId;
  /** Length along the current [m] (NaN for charge transfer) and cross-section [m²]. */
  length: number;
  area: number;
  /** Resistance [Ω] (Infinity for a pure capacitor) and capacitance [F]. */
  r: number;
  c: number;
  /** Relaxation frequency 1/(2πRC) [Hz]; NaN for a pure capacitor. */
  fc: number;
  /** In grid units (multiplied by the sample factor S) or already physical (electrode patches). */
  scaled: boolean;
}

export interface ContactInfo {
  side: "top" | "bottom";
  /** Fraction of columns in contact (a zero-depth gap counts as contact). */
  contact: number;
  gap: number;
  eps: number;
  interphase: InterphaseLayer | null;
  chargeTransfer: ChargeTransfer | null;
  interphaseUnderGap: boolean;
}

export interface ModelDescription {
  /** Voxel edge d = D_p / k [m]. */
  d: number;
  nx: number;
  ny: number;
  /** Physical grid width W, height H (transport direction) and depth d [m]. */
  width: number;
  height: number;
  depth: number;
  /** Copies of the grid the conversion stacks in series (L/H) and in parallel (A/(W·d)). */
  series: number;
  parallel: number;
  /** Z_sample = S · Z_grid. */
  scale: number;
  /** Rows needed to draw the whole thickness at this voxel size (L/d). */
  rowsForThickness: number;
  cells: { bulk: number; void: number; legacyGb: number };
  /** Faces between bulk voxels / between bulk and void, and how many carry a boundary. */
  faces: { solid: number; solidGb: number; pore: number; poreGb: number };
  /** Grains stacked between the electrodes with automatic k×k boundaries (ny/k), else null. */
  grainsAcross: number | null;
  endCorrection: "on" | "off" | "blocked";
  /** Crack faces and their opening (null without cracks). */
  cracks: (ReturnType<typeof crackStats> & CrackProps) | null;
  contacts: ContactInfo[] | null;
  elements: ElementInfo[];
}

function element(
  id: ElementId,
  length: number,
  area: number,
  sigma: number,
  eps: number,
  scaled = true,
): ElementInfo {
  const r = sigma > 0 ? length / (sigma * area) : Infinity;
  const c = (EPS0 * eps * area) / length;
  return { id, length, area, r, c, fc: sigma > 0 ? 1 / (2 * Math.PI * r * c) : NaN, scaled };
}

export function describeModel(s: Structure, p: ModelParams): ModelDescription {
  const net = buildNetwork(s, { ...p, endCorrection: p.endCorrection && canCorrectEnds(s, p) });
  const d = voxelSize(p);
  const width = net.wD * d + net.wDelta * p.delta;
  const height = net.hD * d + net.hDelta * p.delta;
  const counts = countCells(s);
  const e = edgesOf(s);
  const k = Math.max(1, Math.round(p.cellsPerParticle));
  const faces = { solid: 0, solidGb: 0, pore: 0, poreGb: 0 };
  const face = (a: number, b: number, flagged: boolean, particle: boolean) => {
    if (a === BULK && b === BULK) {
      faces.solid++;
      if (flagged || (p.autoGb && particle)) faces.solidGb++;
    } else if ((a === BULK && b === VOID) || (a === VOID && b === BULK)) {
      faces.pore++;
      if (flagged) faces.poreGb++;
    }
  };
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      const c = s.cells[y * s.nx + x];
      if (x + 1 < s.nx)
        face(c, s.cells[y * s.nx + x + 1], e.h[hIndex(s.nx, x, y)] === 1, (x + 1) % k === 0);
      if (y + 1 < s.ny)
        face(c, s.cells[(y + 1) * s.nx + x], e.v[vIndex(s.nx, x, y)] === 1, (y + 1) % k === 0);
    }

  const elements: ElementInfo[] = [
    element("bulkHalf", d / 2, d * d, p.sigmaBulk, p.epsBulk),
    element("gbFace", p.delta, d * d, p.sigmaGb, p.epsGb),
    element("voidHalf", d / 2, d * d, 0, p.epsVoid),
  ];
  const end = p.endCorrection ? (canCorrectEnds(s, p) ? "on" : "blocked") : "off";
  if (end === "on") elements.push(element("gbEnd", p.delta / 2, d * d, p.sigmaGb, p.epsGb));
  const stats = crackStats(s);
  const crack = p.crack ?? DEFAULT_CRACK;
  if (stats.faces && crack.width > 0)
    elements.push(element("crack", crack.width, d * d, crack.sigma, crack.eps));
  if (counts.gb > 0)
    elements.push(
      element("legacyCross", p.delta / 2, d * d, p.sigmaGb, p.epsGb),
      element("legacyAlong", d / 2, p.delta * d, p.sigmaGb, p.epsGb),
    );
  let contacts: ContactInfo[] | null = null;
  if (p.electrodes) {
    contacts = (["top", "bottom"] as const).map((side) => {
      const c = p.electrodes![side];
      return {
        side,
        contact: contactFraction(c),
        gap: c.gap,
        eps: c.eps,
        interphase: c.interphase ?? null,
        chargeTransfer: c.chargeTransfer ?? null,
        interphaseUnderGap: !!c.interphaseUnderGap,
      };
    });
    // One column's patch A/nx, in physical units like the solver.
    const patch = p.area / s.nx;
    for (const c of contacts) {
      const top = c.side === "top";
      if (c.contact < 1)
        elements.push(element(top ? "gapTop" : "gapBottom", c.gap, patch, 0, c.eps, false));
      const l = c.interphase;
      if (l)
        elements.push(
          element(
            top ? "interphaseTop" : "interphaseBottom",
            l.thickness,
            patch,
            l.sigma,
            l.eps,
            false,
          ),
        );
      const ct = c.chargeTransfer;
      if (ct) {
        const r = ct.r / patch;
        const cap = ct.c * patch;
        elements.push({
          id: top ? "ctTop" : "ctBottom",
          length: NaN,
          area: patch,
          r,
          c: cap,
          fc: cap > 0 ? 1 / (2 * Math.PI * r * cap) : NaN,
          scaled: false,
        });
      }
    }
  }

  return {
    d,
    nx: s.nx,
    ny: s.ny,
    width,
    height,
    depth: d,
    series: p.thickness / height,
    parallel: p.area / (width * d),
    scale: scaleFactor(net, p),
    rowsForThickness: p.thickness / d,
    cells: { bulk: counts.bulk, void: counts.void, legacyGb: counts.gb },
    faces,
    grainsAcross: p.autoGb ? s.ny / k : null,
    endCorrection: end,
    cracks: stats.faces ? { ...stats, ...crack } : null,
    contacts,
    elements,
  };
}
