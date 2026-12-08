import { BULK, GB, VOID, inContact, type ElectrodeContacts, type Structure } from "@eis/core";
import { drawTransformed, type ImageTransform } from "./transform.ts";

export interface Geometry {
  cs: number;
  gx: number;
  gy: number;
  width: number;
  height: number;
  electrode: number;
}

export const PAD = { l: 30, r: 10, t: 20, b: 6 };
const ELECTRODE = 10;

export function geometry(s: Structure, availWidth: number, maxHeight: number): Geometry {
  const csW = (availWidth - PAD.l - PAD.r) / s.nx;
  const csH = (maxHeight - PAD.t - PAD.b - 2 * ELECTRODE) / s.ny;
  const cs = Math.max(3, Math.floor(Math.min(csW, csH)));
  return {
    cs,
    gx: PAD.l,
    gy: PAD.t + ELECTRODE,
    width: PAD.l + PAD.r + cs * s.nx,
    height: PAD.t + PAD.b + 2 * ELECTRODE + cs * s.ny,
    electrode: ELECTRODE,
  };
}

/** Pointer position in grid units (voxel edges at integers). */
export function toGrid(g: Geometry, px: number, py: number): { u: number; v: number } {
  return { u: (px - g.gx) / g.cs, v: (py - g.gy) / g.cs };
}

export function hitCell(
  g: Geometry,
  s: Structure,
  px: number,
  py: number,
): { x: number; y: number } | null {
  const x = Math.floor((px - g.gx) / g.cs);
  const y = Math.floor((py - g.gy) / g.cs);
  if (x < 0 || y < 0 || x >= s.nx || y >= s.ny) return null;
  return { x, y };
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export interface Palette {
  bulk: string;
  gb: string;
  void: string;
  voidEdge: string;
  electrode: string;
  ink: string;
  muted: string;
  bg: string;
  accent: string;
  crack: string;
}

export function themePalette(): Palette {
  return {
    bulk: cssVar("--cell-bulk", "#5b9bd5"),
    gb: cssVar("--cell-gb", "#e69138"),
    void: cssVar("--cell-void", "#f4f4f4"),
    voidEdge: cssVar("--cell-void-edge", "#b9c0c9"),
    electrode: cssVar("--electrode", "#8a939e"),
    ink: cssVar("--text", "#1c2430"),
    muted: cssVar("--text-muted", "#5f6b7a"),
    bg: cssVar("--surface", "#ffffff"),
    accent: cssVar("--accent", "#2563eb"),
    crack: cssVar("--crack", "#9f1239"),
  };
}

/**
 * Zigzag polylines along the cracked faces (grid origin gx, gy; cell size cs),
 * as "x,y x,y …" point lists: a crack reads apart from a straight GB line.
 */
export function crackLines(s: Structure, gx: number, gy: number, cs: number): number[][] {
  const c = s.cracks;
  if (!c) return [];
  const amp = cs * 0.14;
  const zigzag = (x0: number, y0: number, dx: number, dy: number) => {
    // Four segments along the face, alternating across it.
    const pts: number[] = [];
    for (let i = 0; i <= 4; i++) {
      const off = i === 0 || i === 4 ? 0 : i % 2 ? amp : -amp;
      pts.push(x0 + (dx * i) / 4 + (dy ? off : 0), y0 + (dy * i) / 4 + (dx ? off : 0));
    }
    return pts;
  };
  const out: number[][] = [];
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      if (x + 1 < s.nx && c.h[y * (s.nx - 1) + x])
        out.push(zigzag(gx + (x + 1) * cs, gy + y * cs, 0, cs));
      if (y + 1 < s.ny && c.v[y * s.nx + x])
        out.push(zigzag(gx + x * cs, gy + (y + 1) * cs, cs, 0));
    }
  return out;
}

/** Magma-like colour map for current density (0–1). */
export function heat(t: number): string {
  const stops = [
    [0, 0, 4],
    [81, 18, 124],
    [183, 55, 121],
    [252, 137, 97],
    [252, 253, 191],
  ];
  const u = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u));
  const f = u - i;
  const c = stops[i].map((v, k) => Math.round(v + f * (stops[i + 1][k] - v)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export interface DrawOptions {
  endCorrection?: boolean;
  electrodes?: ElectrodeContacts;
  palette: Palette;
  /** Implicit particle boundaries between k×k blocks. */
  autoGb: boolean;
  cellsPerParticle: number;
  image?: HTMLImageElement | null;
  imageOpacity: number;
  imageInFront: boolean;
  imageTransform?: ImageTransform;
  current?: Float64Array | null;
  hover?: { x: number; y: number; size: number } | null;
  rect?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Face under the pointer while drawing grain boundaries. */
  hoverFace?: { dir: "h" | "v"; x: number; y: number } | null;
  labels: { area: string; thickness: string; top: string; bottom: string };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Render the voxel model (electrodes, cells, boundaries, annotations). */
export function drawModel(
  ctx: CanvasRenderingContext2D,
  s: Structure,
  g: Geometry,
  o: DrawOptions,
): void {
  const { palette: p, image } = o;
  const { cs, gx, gy } = g;
  const W = cs * s.nx;
  const H = cs * s.ny;
  ctx.clearRect(0, 0, g.width, g.height);

  // Electrodes (parallel plates, top and bottom).
  ctx.fillStyle = p.electrode;
  ctx.fillRect(gx, gy - g.electrode, W, g.electrode);
  ctx.fillRect(gx, gy + H, W, g.electrode);
  if (o.electrodes) {
    ctx.fillStyle = p.void;
    ctx.strokeStyle = "#b91c1c";
    ctx.lineWidth = 1;
    for (const [side, yy] of [
      [o.electrodes.top, gy - 3],
      [o.electrodes.bottom, gy + H],
    ] as const)
      side.mask.forEach((_, x) => {
        if (!inContact(side, x)) {
          ctx.fillRect(gx + x * cs, yy, cs, 3);
          ctx.strokeRect(gx + x * cs, yy, cs, 3);
        }
      });
  }
  ctx.fillStyle = "#fff";
  ctx.font = "600 8px Arial, Helvetica, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(o.labels.top, gx + W / 2, gy - g.electrode / 2 + 0.5);
  ctx.fillText(o.labels.bottom, gx + W / 2, gy + H + g.electrode / 2 + 0.5);

  const drawImage = () => {
    if (!image) return;
    ctx.save();
    ctx.globalAlpha = o.imageOpacity;
    drawTransformed(ctx, image, { x: gx, y: gy, w: W, h: H }, o.imageTransform);
    ctx.restore();
  };
  if (!o.imageInFront) drawImage();

  // Cells: tiles with a node dot at the centre (like the nodal network).
  const tiles = cs >= 8;
  const gap = tiles ? 1 : 0;
  const cellAlpha = image && !o.imageInFront ? Math.max(0.15, 1 - o.imageOpacity) : 1;
  ctx.save();
  ctx.globalAlpha = cellAlpha;
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      const c = s.cells[y * s.nx + x];
      const px = gx + x * cs + gap / 2;
      const py = gy + y * cs + gap / 2;
      const sz = cs - gap;
      if (o.current && c !== VOID) ctx.fillStyle = heat(Math.sqrt(o.current[y * s.nx + x]));
      else ctx.fillStyle = c === GB ? p.gb : c === VOID ? p.void : p.bulk;
      if (tiles) {
        roundRect(ctx, px, py, sz, sz, Math.min(3, cs * 0.15));
        ctx.fill();
        if (c === VOID) {
          ctx.strokeStyle = p.voidEdge;
          ctx.lineWidth = 0.75;
          ctx.stroke();
        }
      } else {
        ctx.fillRect(px, py, sz, sz);
      }
    }
  if (tiles && cs >= 12) {
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    const r = Math.max(1, cs * 0.07);
    for (let y = 0; y < s.ny; y++)
      for (let x = 0; x < s.nx; x++) {
        ctx.beginPath();
        ctx.arc(gx + (x + 0.5) * cs, gy + (y + 0.5) * cs, r, 0, Math.PI * 2);
        ctx.fill();
      }
  }
  ctx.restore();

  // Grain boundaries on voxel faces (explicit, or implicit between k×k particles).
  // Bulk–bulk and bulk–void faces carry a boundary element; other flagged faces
  // (between voids or next to legacy GB cells) do not and are drawn faded.
  const k = Math.max(1, Math.round(o.cellsPerParticle));
  const e = s.edges;
  const lw = Math.max(1.5, cs * 0.14);
  const active = new Path2D();
  const inactive = new Path2D();
  const live = (a: number, b: number) =>
    (a === BULK && (b === BULK || b === VOID)) || (a === VOID && b === BULK);
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      const here = s.cells[y * s.nx + x];
      if (x + 1 < s.nx) {
        const there = s.cells[y * s.nx + x + 1];
        const explicit = e?.h[y * (s.nx - 1) + x] === 1;
        const implicit = o.autoGb && here === BULK && there === BULK && (x + 1) % k === 0;
        if (explicit || implicit) {
          const path = live(here, there) ? active : inactive;
          path.moveTo(gx + (x + 1) * cs, gy + y * cs);
          path.lineTo(gx + (x + 1) * cs, gy + (y + 1) * cs);
        }
      }
      if (y + 1 < s.ny) {
        const there = s.cells[(y + 1) * s.nx + x];
        const explicit = e?.v[y * s.nx + x] === 1;
        const implicit = o.autoGb && here === BULK && there === BULK && (y + 1) % k === 0;
        if (explicit || implicit) {
          const path = live(here, there) ? active : inactive;
          path.moveTo(gx + x * cs, gy + (y + 1) * cs);
          path.lineTo(gx + (x + 1) * cs, gy + (y + 1) * cs);
        }
      }
    }
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = lw;
  ctx.strokeStyle = p.gb;
  ctx.stroke(active);
  ctx.globalAlpha = 0.35;
  ctx.stroke(inactive);
  ctx.restore();

  // Cracks on faces (drawn over the grain boundaries they may share a face with).
  const cracks = crackLines(s, gx, gy, cs);
  if (cracks.length) {
    const path = new Path2D();
    for (const pts of cracks) {
      path.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1]);
    }
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.5, cs * 0.12);
    ctx.strokeStyle = p.crack;
    ctx.stroke(path);
    ctx.restore();
  }

  if (o.imageInFront) drawImage();

  // Outline.
  ctx.strokeStyle = p.muted;
  ctx.lineWidth = 1;
  ctx.strokeRect(gx - 0.5, gy - 0.5, W + 1, H + 1);

  // Annotations: A (electrode area) above, L (thickness) on the left.
  ctx.fillStyle = p.ink;
  ctx.strokeStyle = p.muted;
  ctx.lineWidth = 0.8;
  ctx.font = "italic 10px Arial, Helvetica, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(o.labels.area, gx + W / 2, gy - g.electrode - 6);
  if (o.endCorrection) {
    ctx.textAlign = "right";
    ctx.fillText("½GB", gx + W, gy - g.electrode - 6);
    ctx.textAlign = "center";
  }
  const ax = gx - 14;
  ctx.beginPath();
  ctx.moveTo(ax, gy - g.electrode);
  ctx.lineTo(ax, gy + H + g.electrode);
  ctx.moveTo(ax - 3, gy - g.electrode + 4);
  ctx.lineTo(ax, gy - g.electrode);
  ctx.lineTo(ax + 3, gy - g.electrode + 4);
  ctx.moveTo(ax - 3, gy + H + g.electrode - 4);
  ctx.lineTo(ax, gy + H + g.electrode);
  ctx.lineTo(ax + 3, gy + H + g.electrode - 4);
  ctx.stroke();
  ctx.save();
  ctx.translate(ax - 6, gy + H / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.fillText(o.labels.thickness, 0, 0);
  ctx.restore();

  // Brush / rectangle preview.
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 1.5;
  if (o.rect) {
    const x = Math.min(o.rect.x0, o.rect.x1);
    const y = Math.min(o.rect.y0, o.rect.y1);
    const w = Math.abs(o.rect.x1 - o.rect.x0) + 1;
    const h = Math.abs(o.rect.y1 - o.rect.y0) + 1;
    ctx.strokeRect(gx + x * cs, gy + y * cs, w * cs, h * cs);
  } else if (o.hoverFace) {
    const f = o.hoverFace;
    ctx.lineWidth = Math.max(2.5, cs * 0.2);
    ctx.lineCap = "round";
    ctx.beginPath();
    if (f.dir === "h") {
      ctx.moveTo(gx + (f.x + 1) * cs, gy + f.y * cs);
      ctx.lineTo(gx + (f.x + 1) * cs, gy + (f.y + 1) * cs);
    } else {
      ctx.moveTo(gx + f.x * cs, gy + (f.y + 1) * cs);
      ctx.lineTo(gx + (f.x + 1) * cs, gy + (f.y + 1) * cs);
    }
    ctx.stroke();
  } else if (o.hover) {
    const r0 = -Math.floor((o.hover.size - 1) / 2);
    ctx.strokeRect(
      gx + (o.hover.x + r0) * cs,
      gy + (o.hover.y + r0) * cs,
      o.hover.size * cs,
      o.hover.size * cs,
    );
  }
}
