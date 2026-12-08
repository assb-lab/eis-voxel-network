import { edgesOf, emptyEdges, hIndex, vIndex } from "./edges.ts";
import { macroscopic, type Macroscopic } from "./metrics.ts";
import {
  canCorrectEnds,
  type Edges,
  type ElectrodeContacts,
  type ModelParams,
  type Structure,
} from "./model.ts";

/*
 * Is the drawn grid large enough to stand for the sample? Compare it with its
 * four quadrants (half of Nx and of Ny each), converted to the sample in the
 * same way. Going from a quadrant to the whole grid is the effect of doubling
 * Nx and Ny, and the spread between quadrants shows how much the result still
 * depends on which piece of microstructure was drawn. This works for drawn
 * and traced structures alike, without inventing new microstructure.
 */

/** Sub-grid with its voxel-face boundaries. */
export function cropStructure(
  s: Structure,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Structure {
  const cells = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) cells[y * w + x] = s.cells[(y0 + y) * s.nx + x0 + x];
  const crop = (src: Edges) => {
    const out = emptyEdges(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (x < w - 1) out.h[hIndex(w, x, y)] = src.h[hIndex(s.nx, x0 + x, y0 + y)];
        if (y < h - 1) out.v[vIndex(w, x, y)] = src.v[vIndex(s.nx, x0 + x, y0 + y)];
      }
    return out;
  };
  return {
    nx: w,
    ny: h,
    cells,
    edges: crop(edgesOf(s)),
    ...(s.cracks ? { cracks: crop(s.cracks) } : {}),
  };
}

function cropContacts(e: ElectrodeContacts, x0: number, w: number): ElectrodeContacts {
  const side = (c: ElectrodeContacts["top"]) => ({ ...c, mask: c.mask.slice(x0, x0 + w) });
  return { top: side(e.top), bottom: side(e.bottom) };
}

export type RveQuantity = "sigmaTotal" | "sigmaBulkApparent" | "sigmaGbApparent";

export interface RveWindow {
  /** "full" or the quadrant position. */
  id: "full" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";
  nx: number;
  ny: number;
  metrics: Macroscopic;
  /** Whether a resistive path joins the electrodes in this window. */
  connected: boolean;
}

export interface RveSummary {
  quantity: RveQuantity;
  full: number;
  quadrantMean: number;
  /** (quadrant mean − full) / full: quadrant deviation relative to the full grid. */
  change: number;
  /** Coefficient of variation between the quadrants. */
  spread: number;
  /** "na": not applicable (σ_GB without a grain-boundary resistance). */
  verdict: "ok" | "fair" | "poor" | "na";
}

export interface RveCheck {
  windows: RveWindow[];
  summary: RveSummary[];
  /** Some quadrant does not conduct although the whole grid does (percolation-limited). */
  percolation: boolean;
  /** Worst verdict over the quantities. */
  verdict: "ok" | "fair" | "poor";
}

/** Relative size of change / spread that still counts as converged, or as borderline. */
export const RVE_OK = 0.05;
export const RVE_FAIR = 0.2;

export function rveCheck(s: Structure, p: ModelParams): RveCheck {
  const w = Math.floor(s.nx / 2);
  const h = Math.floor(s.ny / 2);
  if (w < 1 || h < 1) throw new Error("The grid is too small to split into quadrants.");
  const run = (id: RveWindow["id"], sub: Structure, x0: number, y0: number): RveWindow => {
    const params: ModelParams = {
      ...p,
      ...(p.electrodes ? { electrodes: cropContacts(p.electrodes, x0, sub.nx) } : {}),
    };
    // The end correction applies to a window only where its own conditions hold.
    const k = Math.max(1, Math.round(p.cellsPerParticle));
    params.endCorrection = !!p.endCorrection && y0 % k === 0 && canCorrectEnds(sub, params);
    const metrics = macroscopic(sub, params, { x: x0, y: y0 });
    return { id, nx: sub.nx, ny: sub.ny, metrics, connected: Number.isFinite(metrics.rTotal) };
  };
  const windows: RveWindow[] = [
    run("full", s, 0, 0),
    run("topLeft", cropStructure(s, 0, 0, w, h), 0, 0),
    run("topRight", cropStructure(s, s.nx - w, 0, w, h), s.nx - w, 0),
    run("bottomLeft", cropStructure(s, 0, s.ny - h, w, h), 0, s.ny - h),
    run("bottomRight", cropStructure(s, s.nx - w, s.ny - h, w, h), s.nx - w, s.ny - h),
  ];
  const [full, ...quads] = windows;
  const rank = { ok: 0, fair: 1, poor: 2 } as const;
  const summary: RveSummary[] = (
    ["sigmaTotal", "sigmaBulkApparent", "sigmaGbApparent"] as RveQuantity[]
  ).map((q) => {
    // Without a grain-boundary resistance the apparent σ_GB is undefined.
    const noGb = (m: Macroscopic) => !(m.rGb > 1e-9 * m.rTotal) || !Number.isFinite(m.rTotal);
    if (q === "sigmaGbApparent" && noGb(full.metrics))
      return { quantity: q, full: NaN, quadrantMean: NaN, change: NaN, spread: NaN, verdict: "na" };
    const vals = quads.map((x) => x.metrics[q]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1));
    const ref = full.metrics[q];
    const change = ref > 0 && Number.isFinite(ref) ? (mean - ref) / ref : NaN;
    const spread = mean > 0 && Number.isFinite(mean) ? sd / mean : NaN;
    const worst = Math.max(Math.abs(change), spread);
    const verdict = !Number.isFinite(worst)
      ? "poor"
      : worst <= RVE_OK
        ? "ok"
        : worst <= RVE_FAIR
          ? "fair"
          : "poor";
    return { quantity: q, full: ref, quadrantMean: mean, change, spread, verdict };
  });
  const percolation = full.connected && quads.some((x) => !x.connected);
  const worst = Math.max(
    ...summary.map((x) => (x.verdict === "na" ? 0 : rank[x.verdict])),
    percolation ? 2 : 0,
  );
  return {
    windows,
    summary,
    percolation,
    verdict: (["ok", "fair", "poor"] as const)[worst],
  };
}
