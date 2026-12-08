import {
  EPS0,
  countCells,
  hasInterfaceLayers,
  withoutInterfaceLayers,
  type ModelParams,
  type Structure,
} from "./model.ts";
import { buildNetwork, hasDcPath, sampleImpedance } from "./solver.ts";

export interface Macroscopic {
  /** DC resistance of the sample with its electrode interfaces (no Rs / CPE) [Ω]. */
  rTotal: number;
  /**
   * DC resistance without grain-boundary resistance (bulk + void tortuosity), and
   * without electrode interphase / charge transfer [Ω].
   */
  rBulk: number;
  /** Apparent grain-boundary resistance: (rTotal − rInterface) − rBulk [Ω]. */
  rGb: number;
  /**
   * Added by the electrode interphases and charge transfer: rTotal minus the same
   * network without them (current redistribution included) [Ω]; 0 without them.
   */
  rInterface: number;
  /** Total (effective) conductivity L / (R A) [S/m]. */
  sigmaTotal: number;
  sigmaBulkApparent: number;
  sigmaGbApparent: number;
  /** Geometric capacitance ε0 ε_bulk A / L [F]. */
  cGeo: number;
  voidFraction: number;
  /** Area fraction of legacy GB voxels. */
  gbFraction: number;
  /** Fraction of bulk–bulk voxel faces that carry a grain boundary. */
  gbInterfaceFraction: number;
}

const F_DC = 1e-7;

/** Macroscopic quantities derived from the network (as one would read them from a fit). */
export function macroscopic(
  s: Structure,
  p: ModelParams,
  origin?: { x: number; y: number },
): Macroscopic {
  const net = buildNetwork(s, p, origin);
  const dc = (n: typeof net, q: ModelParams, idealGb = false) =>
    hasDcPath(n, q, idealGb) ? sampleImpedance(n, q, [F_DC], { idealGb }).re[0] : Infinity;
  const rTotal = dc(net, p);
  // Bulk and boundaries are read from the sample without its interface layers.
  const layers = hasInterfaceLayers(p.electrodes);
  const p0 = layers ? { ...p, electrodes: withoutInterfaceLayers(p.electrodes!) } : p;
  const net0 = layers ? buildNetwork(s, p0, origin) : net;
  const rSample = layers ? dc(net0, p0) : rTotal;
  const rBulk = dc(net0, p0, true);
  const rGb =
    Number.isFinite(rSample) && Number.isFinite(rBulk) ? Math.max(0, rSample - rBulk) : NaN;
  const rInterface = !layers ? 0 : Number.isFinite(rSample) ? Math.max(0, rTotal - rSample) : NaN;
  const g = p.thickness / p.area;
  const counts = countCells(s);
  const n = s.nx * s.ny;
  return {
    rTotal,
    rBulk,
    rGb,
    rInterface,
    sigmaTotal: g / rTotal,
    sigmaBulkApparent: g / rBulk,
    sigmaGbApparent: Number.isNaN(rGb) ? NaN : rGb > 0 ? g / rGb : Infinity,
    cGeo: (EPS0 * p.epsBulk * p.area) / p.thickness,
    voidFraction: counts.void / n,
    gbFraction: counts.gb / n,
    gbInterfaceFraction: net.solidLinks ? net.gbLinks / net.solidLinks : 0,
  };
}
