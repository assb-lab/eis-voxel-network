import { EPS0, countCells, type ModelParams, type Structure } from "./model.ts";
import { buildNetwork, hasDcPath, sampleImpedance } from "./solver.ts";

export interface Macroscopic {
  /** DC resistance of the sample (no Rs / electrode) [Ω]. */
  rTotal: number;
  /** DC resistance without grain-boundary resistance (bulk + void tortuosity) [Ω]. */
  rBulk: number;
  /** rTotal − rBulk: apparent grain-boundary resistance [Ω]. */
  rGb: number;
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
  const rTotal = hasDcPath(net, p) ? sampleImpedance(net, p, [F_DC]).re[0] : Infinity;
  const rBulk = hasDcPath(net, p, true)
    ? sampleImpedance(net, p, [F_DC], { idealGb: true }).re[0]
    : Infinity;
  const rGb = Number.isFinite(rTotal) && Number.isFinite(rBulk) ? Math.max(0, rTotal - rBulk) : NaN;
  const g = p.thickness / p.area;
  const counts = countCells(s);
  const n = s.nx * s.ny;
  return {
    rTotal,
    rBulk,
    rGb,
    sigmaTotal: g / rTotal,
    sigmaBulkApparent: g / rBulk,
    sigmaGbApparent: Number.isNaN(rGb) ? NaN : rGb > 0 ? g / rGb : Infinity,
    cGeo: (EPS0 * p.epsBulk * p.area) / p.thickness,
    voidFraction: counts.void / n,
    gbFraction: counts.gb / n,
    gbInterfaceFraction: net.solidLinks ? net.gbLinks / net.solidLinks : 0,
  };
}
