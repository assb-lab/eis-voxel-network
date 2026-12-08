import { ComplexBand } from "./band.ts";
import { hasBoundary, hasCrack } from "./edges.ts";
import {
  BULK,
  DEFAULT_CRACK,
  EPS0,
  GB,
  VOID,
  type ModelParams,
  type Structure,
  type ContactSurface,
  type ElectrodeContacts,
  voxelSize,
  canCorrectEnds,
  inContact,
} from "./model.ts";

/*
 * Nodal network following Eckhardt et al., J. Electrochem. Soc. 168, 090516 (2021):
 * one node per voxel centre; the branch between two neighbouring nodes is the
 * series connection of the two half-voxel elements (plus a δ-thick grain
 * boundary when the voxels belong to different particles, or on a flagged
 * bulk–void face, and the opening of a crack on a cracked face). Each element is an
 * RC element with R = L/(σ a) and C = ε a / L; voids are pure capacitors
 * (Eckhardt et al., ACS Appl. Mater. Interfaces 2022).
 *
 * GB cells model a δ-thick boundary layer drawn one voxel wide. A link that
 * crosses the layer sees thickness δ/2 per half; a link running along the
 * layer sees length d/2 through a cross-section δ·d.
 */

/** Element kinds a branch can be built from. */
const K_BULK = 0; // half bulk voxel: L = d/2, a = d²
const K_GB_CROSS = 1; // half GB voxel crossed: L = δ/2, a = d²
const K_GB_ALONG = 2; // half GB voxel along the layer: L = d/2, a = δ·d
const K_VOID = 3; // half void voxel: capacitor, L = d/2, a = d²
const K_GB_IFACE = 4; // implicit particle boundary: L = δ, a = d²
const K_GAP_TOP = 5;
const K_GAP_BOTTOM = 6;
const K_GB_END = 7; // representative-volume end correction only: L = δ/2
const K_CRACK = 8; // crack opening on a face: L = w, a = d² (thin layer, in series)
// Electrode interface layers per contact patch, in physical units (area A/nx).
const K_INT_TOP = 9;
const K_INT_BOTTOM = 10;
const K_CT_TOP = 11;
const K_CT_BOTTOM = 12;
const N_KINDS = 13;
/** Kinds added in physical units after the grid has been scaled to the sample. */
const PHYSICAL = new Set([K_GAP_TOP, K_GAP_BOTTOM, K_INT_TOP, K_INT_BOTTOM, K_CT_TOP, K_CT_BOTTOM]);

export interface Network {
  nx: number;
  ny: number;
  n: number;
  bw: number;
  /** Node index of cell (x, y). */
  index: Int32Array;
  /** Internal branches: node a, node b, class id. */
  linkA: Int32Array;
  linkB: Int32Array;
  linkClass: Int32Array;
  /** Electrode branches: node, class id. */
  topNode: Int32Array;
  topClass: Int32Array;
  botNode: Int32Array;
  botClass: Int32Array;
  /** classes[c] = element-kind multiplicities (length N_KINDS). */
  classes: Int32Array[];
  /** Faces between two bulk voxels, and how many of them carry a grain boundary. */
  solidLinks: number;
  gbLinks: number;
  /** Effective height / width of the drawn grid in units of d and δ: H = hD·d + hDelta·δ. */
  hD: number;
  hDelta: number;
  wD: number;
  wDelta: number;
}

function cellAt(s: Structure, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= s.nx || y >= s.ny) return -1;
  return s.cells[y * s.nx + x];
}

/** Half-element kind for a link through cell (x, y) in the vertical (v) or horizontal direction. */
function halfKind(s: Structure, x: number, y: number, vertical: boolean): number {
  const c = cellAt(s, x, y);
  if (c === VOID) return K_VOID;
  if (c === GB) {
    const along = vertical
      ? cellAt(s, x, y - 1) === GB || cellAt(s, x, y + 1) === GB
      : cellAt(s, x - 1, y) === GB || cellAt(s, x + 1, y) === GB;
    return along ? K_GB_ALONG : K_GB_CROSS;
  }
  return K_BULK;
}

/** Build the network topology for a structure. Numeric values are applied per frequency. */
export function buildNetwork(
  s: Structure,
  opts: {
    cellsPerParticle: number;
    autoGb: boolean;
    electrodes?: ElectrodeContacts;
    endCorrection?: boolean;
  },
  /** Original voxel coordinates when solving a cropped window. */
  origin: { x: number; y: number } = { x: 0, y: 0 },
): Network {
  const { nx, ny } = s;
  if (opts.endCorrection && !canCorrectEnds(s, opts))
    throw new Error("Invalid representative end correction");
  const n = nx * ny;
  const rowMajor = nx <= ny;
  const bw = rowMajor ? nx : ny;
  const index = new Int32Array(n);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) index[y * nx + x] = rowMajor ? y * nx + x : x * ny + y;

  const k = Math.max(1, Math.round(opts.cellsPerParticle));
  const classKey = new Map<string, number>();
  const classes: Int32Array[] = [];
  const classOf = (kinds: number[]): number => {
    const counts = new Int32Array(N_KINDS);
    for (const kd of kinds) counts[kd]++;
    const key = counts.join(",");
    let id = classKey.get(key);
    if (id === undefined) {
      id = classes.length;
      classes.push(counts);
      classKey.set(key, id);
    }
    return id;
  };

  let solidLinks = 0;
  let gbLinks = 0;
  const la: number[] = [];
  const lb: number[] = [];
  const lc: number[] = [];
  const addLink = (x1: number, y1: number, x2: number, y2: number, vertical: boolean) => {
    const kinds = [halfKind(s, x1, y1, vertical), halfKind(s, x2, y2, vertical)];
    const c1 = cellAt(s, x1, y1);
    const c2 = cellAt(s, x2, y2);
    const solid = c1 === BULK && c2 === BULK;
    if (solid) solidLinks++;
    // A boundary on a pore surface sits between the bulk half and the void capacitor.
    if (
      ((c1 === BULK && c2 === VOID) || (c1 === VOID && c2 === BULK)) &&
      hasBoundary(s, x1, y1, x2, y2)
    )
      kinds.push(K_GB_IFACE);
    // δ-thick boundary on the shared face: drawn on the face, or between k×k particles.
    if (
      solid &&
      (hasBoundary(s, x1, y1, x2, y2) ||
        (opts.autoGb &&
          (Math.floor((x1 + origin.x) / k) !== Math.floor((x2 + origin.x) / k) ||
            Math.floor((y1 + origin.y) / k) !== Math.floor((y2 + origin.y) / k))))
    ) {
      kinds.push(K_GB_IFACE);
      gbLinks++;
    }
    // A crack adds its opening in series; on a GB face the GB element stays
    // (the boundary material on both sides of the opening).
    if (hasCrack(s, x1, y1, x2, y2)) kinds.push(K_CRACK);
    la.push(index[y1 * nx + x1]);
    lb.push(index[y2 * nx + x2]);
    lc.push(classOf(kinds));
  };
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      if (x + 1 < nx) addLink(x, y, x + 1, y, false);
      if (y + 1 < ny) addLink(x, y, x, y + 1, true);
    }
  }

  const topNode = new Int32Array(nx);
  const topClass = new Int32Array(nx);
  const botNode = new Int32Array(nx);
  const botClass = new Int32Array(nx);
  // A contact patch carries the interphase and charge transfer; a gap is a capacitor
  // (with the interphase in series only when it is kept under the gaps).
  const terminal = (
    side: ContactSurface | undefined,
    x: number,
    gap: number,
    int: number,
    ct: number,
  ): number[] => {
    if (!side) return [];
    const contact = inContact(side, x);
    return [
      ...(contact ? [] : [gap]),
      ...(side.interphase && (contact || side.interphaseUnderGap) ? [int] : []),
      ...(side.chargeTransfer && contact ? [ct] : []),
    ];
  };
  for (let x = 0; x < nx; x++) {
    topNode[x] = index[x];
    topClass[x] = classOf([
      halfKind(s, x, 0, true),
      ...(opts.endCorrection && s.cells[x] === BULK ? [K_GB_END] : []),
      ...terminal(opts.electrodes?.top, x, K_GAP_TOP, K_INT_TOP, K_CT_TOP),
    ]);
    botNode[x] = index[(ny - 1) * nx + x];
    botClass[x] = classOf([
      halfKind(s, x, ny - 1, true),
      ...(opts.endCorrection && s.cells[(ny - 1) * nx + x] === BULK ? [K_GB_END] : []),
      ...terminal(opts.electrodes?.bottom, x, K_GAP_BOTTOM, K_INT_BOTTOM, K_CT_BOTTOM),
    ]);
  }

  // Physical extent: GB voxels crossed by the transport direction are δ thick.
  let hD = 0;
  let hDelta = 0;
  for (let x = 0; x < nx; x++)
    for (let y = 0; y < ny; y++) {
      if (halfKind(s, x, y, true) === K_GB_CROSS) hDelta++;
      else hD++;
    }
  let wD = 0;
  let wDelta = 0;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      if (halfKind(s, x, y, false) === K_GB_CROSS) wDelta++;
      else wD++;
    }

  return {
    nx,
    ny,
    n,
    bw,
    index,
    linkA: Int32Array.from(la),
    linkB: Int32Array.from(lb),
    linkClass: Int32Array.from(lc),
    topNode,
    topClass,
    botNode,
    botClass,
    classes,
    solidLinks,
    gbLinks,
    hD: hD / nx,
    hDelta: hDelta / nx,
    wD: wD / ny,
    wDelta: wDelta / ny,
  };
}

/** Whether any branch of the network contains a grain-boundary element. */
export function hasGbElements(net: Network): boolean {
  return net.classes.some((k) => k[K_GB_CROSS] + k[K_GB_ALONG] + k[K_GB_IFACE] + k[K_GB_END] > 0);
}

/**
 * Per-kind element values for given parameters. With `idealGb` the grain
 * boundaries are removed from the transport problem: crossing a boundary costs
 * nothing and no current flows along it (used for the apparent bulk resistance).
 */
function elementValues(
  p: ModelParams,
  idealGb = false,
  net?: Network,
): { r: Float64Array; c: Float64Array } {
  const d = voxelSize(p);
  const a = d * d;
  const r = new Float64Array(N_KINDS);
  const c = new Float64Array(N_KINDS);
  const set = (kind: number, L: number, area: number, sigma: number, eps: number) => {
    r[kind] = sigma > 0 ? L / (sigma * area) : Infinity;
    c[kind] = (EPS0 * eps * area) / L;
  };
  set(K_BULK, d / 2, a, p.sigmaBulk, p.epsBulk);
  set(K_GB_CROSS, p.delta / 2, a, p.sigmaGb, p.epsGb);
  set(K_GB_ALONG, d / 2, p.delta * d, p.sigmaGb, p.epsGb);
  set(K_VOID, d / 2, a, 0, p.epsVoid);
  set(K_GB_IFACE, p.delta, a, p.sigmaGb, p.epsGb);
  set(K_GB_END, p.delta / 2, a, p.sigmaGb, p.epsGb);
  // Width 0 is the no-crack limit: the element stays a short circuit (r = c = 0).
  const crack = p.crack ?? DEFAULT_CRACK;
  if (crack.width > 0) set(K_CRACK, crack.width, a, crack.sigma, crack.eps);
  if (idealGb) {
    const tiny = 1e-12 * r[K_BULK];
    r[K_GB_CROSS] = r[K_GB_IFACE] = tiny;
    r[K_GB_END] = tiny / 2;
    // Effectively insulating, but finite so GB junction nodes stay connected.
    r[K_GB_ALONG] = 1e12 * r[K_BULK];
    c[K_GB_ALONG] = 0;
  }
  if (p.electrodes && net) {
    // Convert only internal elements to physical sample units. Interface gaps,
    // interphases and charge transfer are then added in physical units on each
    // column's patch (A/nx) and never multiplied by the sample L/H.
    const scale = scaleFactor(net, p);
    for (let k = 0; k < N_KINDS; k++) {
      if (PHYSICAL.has(k)) continue;
      r[k] *= scale;
      c[k] /= scale;
    }
    const patch = p.area / net.nx;
    for (const [side, gap, int, ct] of [
      [p.electrodes.top, K_GAP_TOP, K_INT_TOP, K_CT_TOP],
      [p.electrodes.bottom, K_GAP_BOTTOM, K_INT_BOTTOM, K_CT_BOTTOM],
    ] as const) {
      r[gap] = side.gap > 0 ? Infinity : 0;
      c[gap] = side.gap > 0 ? (EPS0 * side.eps * patch) / side.gap : 0;
      if (side.interphase) {
        const l = side.interphase;
        set(int, l.thickness, patch, l.sigma, l.eps);
      }
      if (side.chargeTransfer) {
        r[ct] = side.chargeTransfer.r / patch;
        c[ct] = side.chargeTransfer.c * patch;
      }
    }
  }
  return { r, c };
}

/** Geometric factor that scales the drawn grid (a representative volume) to the sample A, L. */
export function scaleFactor(net: Network, p: ModelParams): number {
  const d = voxelSize(p);
  const H = net.hD * d + net.hDelta * p.delta;
  const W = net.wD * d + net.wDelta * p.delta;
  // Grid depth is one voxel (d), as in the 2D model of Eckhardt et al.
  return (p.thickness / H) * ((W * d) / p.area);
}

/** Workspace reused across frequencies to avoid allocations. */
class Workspace {
  readonly band: ComplexBand;
  /** Potentials with the top electrode at 1 V and the bottom at 0 V. */
  readonly vRe: Float64Array;
  readonly vIm: Float64Array;
  /** The mirrored problem (top 0 V, bottom 1 V); u = 1 − v in exact arithmetic. */
  readonly uRe: Float64Array;
  readonly uIm: Float64Array;
  readonly yRe: Float64Array;
  readonly yIm: Float64Array;
  constructor(net: Network) {
    this.band = new ComplexBand(net.n, net.bw);
    this.vRe = new Float64Array(net.n);
    this.vIm = new Float64Array(net.n);
    this.uRe = new Float64Array(net.n);
    this.uIm = new Float64Array(net.n);
    this.yRe = new Float64Array(net.classes.length);
    this.yIm = new Float64Array(net.classes.length);
  }
}

/** Admittance of each branch class at angular frequency w. */
function classAdmittances(
  net: Network,
  ev: { r: Float64Array; c: Float64Array },
  w: number,
  outRe: Float64Array,
  outIm: Float64Array,
): void {
  // Impedance of each element kind.
  const zRe = new Float64Array(N_KINDS);
  const zIm = new Float64Array(N_KINDS);
  for (let kd = 0; kd < N_KINDS; kd++) {
    const R = ev.r[kd];
    const C = ev.c[kd];
    if (!Number.isFinite(R)) {
      // Pure capacitor (or an open circuit when C = 0).
      zRe[kd] = C > 0 ? 0 : Infinity;
      zIm[kd] = C > 0 ? -1 / (w * C) : 0;
    } else {
      // R / (1 + jωRC)
      const x = w * R * C;
      const den = 1 + x * x;
      zRe[kd] = R / den;
      zIm[kd] = (-R * x) / den;
    }
  }
  for (let ci = 0; ci < net.classes.length; ci++) {
    const counts = net.classes[ci];
    let re = 0;
    let im = 0;
    for (let kd = 0; kd < N_KINDS; kd++) {
      if (counts[kd]) {
        re += counts[kd] * zRe[kd];
        im += counts[kd] * zIm[kd];
      }
    }
    if (!Number.isFinite(re) || !Number.isFinite(im)) {
      outRe[ci] = outIm[ci] = 0; // open circuit
      continue;
    }
    const den = re * re + im * im;
    outRe[ci] = re / den;
    outIm[ci] = -im / den;
  }
}

/**
 * Voltage drop v_a − v_b of an internal branch. Potentials close to 1 V lose
 * their small differences to rounding, so the drop is taken from whichever of
 * the two mirrored solutions has the smaller potentials at the branch.
 */
function branchDrop(ws: Workspace, a: number, b: number): [number, number] {
  const { vRe, vIm, uRe, uIm } = ws;
  const mv = Math.max(vRe[a] ** 2 + vIm[a] ** 2, vRe[b] ** 2 + vIm[b] ** 2);
  const mu = Math.max(uRe[a] ** 2 + uIm[a] ** 2, uRe[b] ** 2 + uIm[b] ** 2);
  return mu < mv ? [uRe[b] - uRe[a], uIm[b] - uIm[a]] : [vRe[a] - vRe[b], vIm[a] - vIm[b]];
}

/**
 * Solve node potentials (top electrode at 1 V, bottom at 0 V) and return the
 * grid current. The current follows from Tellegen's theorem, I = Σ y |ΔV|² over
 * all branches: every term has a non-negative real part, so a tiny conduction
 * current next to a large displacement current (e.g. a blocking void layer)
 * is not lost to cancellation as it is in Σ y_top (1 − V).
 */
function solveAt(
  net: Network,
  ev: { r: Float64Array; c: Float64Array },
  w: number,
  ws: Workspace,
): { iRe: number; iIm: number } {
  const { band, vRe, vIm, uRe, uIm, yRe, yIm } = ws;
  classAdmittances(net, ev, w, yRe, yIm);
  band.clear();
  vRe.fill(0);
  vIm.fill(0);
  uRe.fill(0);
  uIm.fill(0);
  const { linkA, linkB, linkClass } = net;
  for (let l = 0; l < linkA.length; l++) {
    const a = linkA[l];
    const b = linkB[l];
    const c = linkClass[l];
    const gr = yRe[c];
    const gi = yIm[c];
    band.add(a, a, gr, gi);
    band.add(b, b, gr, gi);
    band.add(a, b, -gr, -gi);
  }
  for (let x = 0; x < net.nx; x++) {
    const t = net.topNode[x];
    const tc = net.topClass[x];
    band.add(t, t, yRe[tc], yIm[tc]);
    vRe[t] += yRe[tc];
    vIm[t] += yIm[tc];
    const b = net.botNode[x];
    const bc = net.botClass[x];
    band.add(b, b, yRe[bc], yIm[bc]);
    uRe[b] += yRe[bc];
    uIm[b] += yIm[bc];
  }
  band.factor();
  band.solve(vRe, vIm);
  band.solve(uRe, uIm);
  let iRe = 0;
  let iIm = 0;
  const add = (c: number, dr: number, di: number) => {
    const m = dr * dr + di * di;
    iRe += yRe[c] * m;
    iIm += yIm[c] * m;
  };
  for (let l = 0; l < linkA.length; l++) {
    const [dr, di] = branchDrop(ws, linkA[l], linkB[l]);
    add(linkClass[l], dr, di);
  }
  for (let x = 0; x < net.nx; x++) {
    // Top branch drop 1 − v_t = u_t; bottom branch drop v_b.
    const t = net.topNode[x];
    add(net.topClass[x], uRe[t], uIm[t]);
    const b = net.botNode[x];
    add(net.botClass[x], vRe[b], vIm[b]);
  }
  return { iRe, iIm };
}

export interface Spectrum {
  freq: Float64Array;
  re: Float64Array;
  im: Float64Array;
}

/**
 * Impedance of the sample alone (no series resistance or electrode element),
 * scaled to area A and thickness L.
 */
export function sampleImpedance(
  net: Network,
  p: ModelParams,
  freq: ArrayLike<number>,
  opts: { idealGb?: boolean } = {},
): Spectrum {
  const ev = elementValues(p, opts.idealGb, net);
  const ws = new Workspace(net);
  const scale = p.electrodes ? 1 : scaleFactor(net, p);
  const out: Spectrum = {
    freq: Float64Array.from(freq),
    re: new Float64Array(freq.length),
    im: new Float64Array(freq.length),
  };
  for (let i = 0; i < freq.length; i++) {
    const { iRe, iIm } = solveAt(net, ev, 2 * Math.PI * freq[i], ws);
    const den = iRe * iRe + iIm * iIm;
    out.re[i] = (scale * iRe) / den;
    out.im[i] = (-scale * iIm) / den;
  }
  return out;
}

/** Lumped series wiring/electrode impedance, evaluated at one frequency. */
export function seriesImpedance(
  p: Pick<ModelParams, "rs" | "cpeQ" | "cpeN">,
  f: number,
): { re: number; im: number } {
  if (!(p.cpeQ > 0)) return { re: p.rs, im: 0 };
  const mag = 1 / (p.cpeQ * Math.pow(2 * Math.PI * f, p.cpeN));
  const phase = (-Math.PI / 2) * p.cpeN;
  return { re: p.rs + mag * Math.cos(phase), im: mag * Math.sin(phase) };
}

/** Total impedance: Rs + Z_sample + Z_CPE (electrode), with Z_CPE = 1 / (Q (jω)^n). */
export function totalImpedance(net: Network, p: ModelParams, freq: ArrayLike<number>): Spectrum {
  const z = sampleImpedance(net, p, freq);
  for (let i = 0; i < freq.length; i++) {
    const external = seriesImpedance(p, freq[i]);
    z.re[i] += external.re;
    z.im[i] += external.im;
  }
  return z;
}

/** Convenience: build the network and compute the total impedance. */
export function simulate(s: Structure, p: ModelParams, freq: ArrayLike<number>): Spectrum {
  return totalImpedance(buildNetwork(s, p), p, freq);
}

/** Frequency of the DC solve; it only keeps pure capacitors (voids, gaps) as weak links. */
const F_DC = 1e-7;

/**
 * DC resistance of the sample alone (no Rs / CPE) [Ω]. Every element with a finite
 * resistance is taken with its capacitor open, so slow relaxations (e.g. charge
 * transfer with r·c ≫ 1/F_DC) reach their DC limit. Pure capacitors (voids, gaps,
 * blocking layers) carry no DC current; they stay in the solve as tiny admittances
 * at F_DC only so that islands behind them keep a solvable potential. Infinity when
 * no resistive path joins the electrodes.
 */
export function dcResistance(net: Network, p: ModelParams, idealGb = false): number {
  if (!hasDcPath(net, p, idealGb)) return Infinity;
  const ev = elementValues(p, idealGb, net);
  for (let k = 0; k < N_KINDS; k++) if (Number.isFinite(ev.r[k])) ev.c[k] = 0;
  const { iRe, iIm } = solveAt(net, ev, 2 * Math.PI * F_DC, new Workspace(net));
  const scale = p.electrodes ? 1 : scaleFactor(net, p);
  return (scale * iRe) / (iRe * iRe + iIm * iIm);
}

/** Whether a resistive path joins the electrodes with all capacitors open. */
export function hasDcPath(net: Network, p: ModelParams, idealGb = false): boolean {
  const ev = elementValues(p, idealGb, net);
  const parent = Int32Array.from({ length: net.n + 2 }, (_, i) => i);
  const root = (node: number): number => {
    while (parent[node] !== node) {
      parent[node] = parent[parent[node]];
      node = parent[node];
    }
    return node;
  };
  const join = (a: number, b: number, c: number) => {
    const counts = net.classes[c];
    if (
      counts.some(
        (count, kind) =>
          count > 0 && (!Number.isFinite(ev.r[kind]) || (idealGb && kind === K_GB_ALONG)),
      )
    )
      return;
    parent[root(a)] = root(b);
  };
  for (let i = 0; i < net.linkA.length; i++) join(net.linkA[i], net.linkB[i], net.linkClass[i]);
  for (let x = 0; x < net.nx; x++) {
    join(net.n, net.topNode[x], net.topClass[x]);
    join(net.n + 1, net.botNode[x], net.botClass[x]);
  }
  return root(net.n) === root(net.n + 1);
}

/**
 * Local current density magnitude at each cell (normalised to the maximum),
 * e.g. to visualise percolation paths as in Eckhardt et al. 2021, Fig. 3c/d.
 */
export function currentMap(s: Structure, p: ModelParams, f: number): Float64Array {
  const net = buildNetwork(s, p);
  const ev = elementValues(p, false, net);
  const ws = new Workspace(net);
  solveAt(net, ev, 2 * Math.PI * f, ws);
  const { vRe, vIm, uRe, uIm, yRe, yIm } = ws;
  const jx = new Float64Array(net.n);
  const jy = new Float64Array(net.n);
  const jxIm = new Float64Array(net.n);
  const jyIm = new Float64Array(net.n);
  // Accumulate half of each branch current onto both end nodes, per direction.
  const { nx, ny, index } = net;
  const addBranch = (a: number, b: number, c: number, vertical: boolean) => {
    const [dr, di] = branchDrop(ws, a, b);
    const ir = yRe[c] * dr - yIm[c] * di;
    const ii = yRe[c] * di + yIm[c] * dr;
    const tr = vertical ? jy : jx;
    const ti = vertical ? jyIm : jxIm;
    tr[a] += ir / 2;
    ti[a] += ii / 2;
    tr[b] += ir / 2;
    ti[b] += ii / 2;
  };
  for (let l = 0; l < net.linkA.length; l++) {
    const a = net.linkA[l];
    const b = net.linkB[l];
    // Vertical neighbours differ by nx in row-major order and by 1 in column-major order.
    const vertical = Math.abs(a - b) === (nx <= ny ? nx : 1);
    addBranch(a, b, net.linkClass[l], vertical);
  }
  for (let x = 0; x < nx; x++) {
    const t = net.topNode[x];
    const tc = net.topClass[x];
    const dr = uRe[t];
    const di = uIm[t];
    jy[t] += (yRe[tc] * dr - yIm[tc] * di) / 2;
    jyIm[t] += (yRe[tc] * di + yIm[tc] * dr) / 2;
    const b = net.botNode[x];
    const bc = net.botClass[x];
    jy[b] += (yRe[bc] * vRe[b] - yIm[bc] * vIm[b]) / 2;
    jyIm[b] += (yRe[bc] * vIm[b] + yIm[bc] * vRe[b]) / 2;
  }
  const out = new Float64Array(net.n);
  let max = 0;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const i = index[y * nx + x];
      const m = Math.hypot(jx[i], jxIm[i], jy[i], jyIm[i]);
      out[y * nx + x] = m;
      if (m > max) max = m;
    }
  if (max > 0) for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
}
