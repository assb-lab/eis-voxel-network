import { BULK, GB, VOID, inContact, type ElectrodeContacts, type Structure } from "@eis/core";
import { crackLines, type Palette } from "./draw.ts";

/**
 * Vector figure of the voxel model for publication (3.25 in wide, Arial),
 * with electrodes, cells, implicit particle boundaries and a legend.
 */
export function modelSvg(
  s: Structure,
  p: Palette,
  o: {
    endCorrection?: boolean;
    electrodes?: ElectrodeContacts;
    autoGb: boolean;
    cellsPerParticle: number;
    labels: {
      bulk: string;
      gb: string;
      void: string;
      top: string;
      bottom: string;
      area: string;
      thickness: string;
    };
  },
): string {
  const W = 234;
  const padL = 22;
  const padR = 6;
  const padT = 16;
  const E = 7;
  const legendH = 16;
  const cs = (W - padL - padR) / s.nx;
  const gw = cs * s.nx;
  const gh = cs * s.ny;
  const gx = padL;
  const gy = padT + E;
  const H = gy + gh + E + legendH + 4;
  const out: string[] = [];
  const f = (v: number) => v.toFixed(2);
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${(W / 72).toFixed(3)}in" height="${(H / 72).toFixed(3)}in" viewBox="0 0 ${W} ${f(H)}" font-family="Arial, Helvetica, sans-serif">`,
    `<rect width="${W}" height="${f(H)}" fill="#ffffff"/>`,
    `<rect x="${gx}" y="${padT}" width="${f(gw)}" height="${E}" fill="${p.electrode}"/>`,
    `<rect x="${gx}" y="${f(gy + gh)}" width="${f(gw)}" height="${E}" fill="${p.electrode}"/>`,
    `<text x="${f(gx + gw / 2)}" y="${padT + E / 2 + 2.2}" font-size="6" fill="#ffffff" text-anchor="middle">${o.labels.top}</text>`,
    `<text x="${f(gx + gw / 2)}" y="${f(gy + gh + E / 2 + 2.2)}" font-size="6" fill="#ffffff" text-anchor="middle">${o.labels.bottom}</text>`,
  );
  const gap = cs > 4 ? 0.3 : 0;
  if (o.endCorrection)
    out.push(`<text x="${W - padR}" y="12" text-anchor="end" font-size="6">½GB</text>`);
  if (o.electrodes)
    for (const [side, yy] of [
      [o.electrodes.top, gy - 2],
      [o.electrodes.bottom, gy + gh],
    ] as const)
      side.mask.forEach((_, x) => {
        if (!inContact(side, x))
          out.push(
            `<rect x="${f(gx + x * cs)}" y="${f(yy)}" width="${f(cs)}" height="2" fill="#ffffff" stroke="#b91c1c" stroke-width="0.5"/>`,
          );
      });
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      const c = s.cells[y * s.nx + x];
      const fill = c === GB ? p.gb : c === VOID ? "#ffffff" : p.bulk;
      const stroke = c === VOID ? ` stroke="#9aa3ad" stroke-width="0.3"` : "";
      out.push(
        `<rect x="${f(gx + x * cs + gap / 2)}" y="${f(gy + y * cs + gap / 2)}" width="${f(cs - gap)}" height="${f(cs - gap)}" fill="${fill}"${stroke}/>`,
      );
    }
  // Grain boundaries on voxel faces between bulk voxels (explicit or k×k particles)
  // and between bulk voxels and voids (explicit).
  {
    const k = Math.max(1, Math.round(o.cellsPerParticle));
    const e = s.edges;
    const face = (a: number, b: number, flagged: boolean, particle: boolean) =>
      (a === BULK && b === BULK && (flagged || (o.autoGb && particle))) ||
      (flagged && ((a === BULK && b === VOID) || (a === VOID && b === BULK)));
    let d = "";
    for (let y = 0; y < s.ny; y++)
      for (let x = 0; x < s.nx; x++) {
        const c = s.cells[y * s.nx + x];
        if (
          x + 1 < s.nx &&
          face(c, s.cells[y * s.nx + x + 1], e?.h[y * (s.nx - 1) + x] === 1, (x + 1) % k === 0)
        )
          d += `M${f(gx + (x + 1) * cs)},${f(gy + y * cs)}v${f(cs)}`;
        if (
          y + 1 < s.ny &&
          face(c, s.cells[(y + 1) * s.nx + x], e?.v[y * s.nx + x] === 1, (y + 1) % k === 0)
        )
          d += `M${f(gx + x * cs)},${f(gy + (y + 1) * cs)}h${f(cs)}`;
      }
    if (d)
      out.push(
        `<path d="${d}" stroke="${p.gb}" stroke-width="${f(Math.max(0.6, cs * 0.14))}" stroke-linecap="round" fill="none"/>`,
      );
  }
  // Cracks on faces, as zigzags over the grain boundaries.
  {
    const lines = crackLines(s, gx, gy, cs);
    if (lines.length)
      out.push(
        `<path d="${lines
          .map(
            (pts) =>
              `M${pts
                .map((v, i) => f(v) + (i % 2 ? " " : ","))
                .join("")
                .trim()}`,
          )
          .join(
            "",
          )}" stroke="${p.crack}" stroke-width="${f(Math.max(0.6, cs * 0.12))}" stroke-linejoin="round" stroke-linecap="round" fill="none"/>`,
      );
  }
  out.push(
    `<rect x="${gx}" y="${gy}" width="${f(gw)}" height="${f(gh)}" fill="none" stroke="#000" stroke-width="0.5"/>`,
  );
  // Dimension annotations.
  const ax = gx - 9;
  out.push(
    `<path d="M${ax},${padT}V${f(gy + gh + E)}M${ax - 2},${padT + 3}L${ax},${padT}L${ax + 2},${padT + 3}M${ax - 2},${f(gy + gh + E - 3)}L${ax},${f(gy + gh + E)}L${ax + 2},${f(gy + gh + E - 3)}" stroke="#000" stroke-width="0.5" fill="none"/>`,
    `<text transform="translate(${ax - 4},${f(gy + gh / 2)}) rotate(-90)" font-size="8" font-style="italic" text-anchor="middle">${o.labels.thickness}</text>`,
    `<text x="${f(gx + gw / 2)}" y="${padT - 4}" font-size="8" font-style="italic" text-anchor="middle">${o.labels.area}</text>`,
  );
  // Legend.
  const ly = gy + gh + E + 10;
  const items: [string, string, string, boolean][] = [
    [p.bulk, "none", o.labels.bulk, false],
    [p.gb, "none", o.labels.gb, true],
    ["#ffffff", "#9aa3ad", o.labels.void, false],
  ];
  let lx = gx;
  for (const [fill, stroke, label, line] of items) {
    out.push(
      line
        ? `<path d="M${f(lx)},${f(ly - 2)}h7" stroke="${fill}" stroke-width="1.6" stroke-linecap="round"/>`
        : `<rect x="${f(lx)}" y="${f(ly - 5)}" width="6" height="6" fill="${fill}" stroke="${stroke === "none" ? fill : stroke}" stroke-width="0.4"/>`,
      `<text x="${f(lx + 9)}" y="${f(ly)}" font-size="7">${label}</text>`,
    );
    lx += 14 + label.length * 4.2;
  }
  out.push("</svg>");
  return `<?xml version="1.0" encoding="UTF-8"?>\n${out.join("\n")}`;
}
