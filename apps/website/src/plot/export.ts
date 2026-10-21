/** Exports always use black ink on white, independent of the screen theme. */
const EXPORT_VARS: Record<string, string> = {
  "--plot-ink": "#000000",
  "--plot-bg": "#ffffff",
};

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(name: string, text: string, type = "text/plain"): void {
  downloadBlob(name, new Blob([text], { type: `${type};charset=utf-8` }));
}

/** Standalone SVG markup sized in physical units (pt → in). */
export function svgMarkup(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.querySelectorAll('[data-export="skip"]').forEach((n) => n.remove());
  const wPt = Number(svg.dataset.widthPt ?? svg.viewBox.baseVal.width);
  const hPt = Number(svg.dataset.heightPt ?? svg.viewBox.baseVal.height);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", `${(wPt / 72).toFixed(3)}in`);
  clone.setAttribute("height", `${(hPt / 72).toFixed(3)}in`);
  clone.removeAttribute("class");
  let s = new XMLSerializer().serializeToString(clone);
  for (const [k, v] of Object.entries(EXPORT_VARS)) s = s.replaceAll(`var(${k})`, v);
  // Any remaining CSS variable (e.g. model colours) is resolved from the document.
  s = s.replace(
    /var\((--[\w-]+)\)/g,
    (_, name: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#000",
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${s}`;
}

export function exportSvg(svg: SVGSVGElement, name: string): void {
  downloadText(`${name}.svg`, svgMarkup(svg), "image/svg+xml");
}

/** Rasterise at the given resolution (ACS: ≥ 600 dpi for line art). */
export async function exportPng(svg: SVGSVGElement, name: string, dpi = 600): Promise<void> {
  const markup = svgMarkup(svg);
  const wPt = Number(svg.dataset.widthPt ?? svg.viewBox.baseVal.width);
  const hPt = Number(svg.dataset.heightPt ?? svg.viewBox.baseVal.height);
  const w = Math.round((wPt / 72) * dpi);
  const h = Math.round((hPt / 72) * dpi);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG rasterisation failed"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (blob) downloadBlob(`${name}.png`, blob);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** CSV of all series (x, y columns per series). */
export function csvCell(value: string): string {
  // Quoting alone does not stop spreadsheet formula evaluation. Keep signed
  // numeric measurements intact, but force formula-like text to a literal cell.
  const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value);
  // Control characters may precede a formula in imported labels.
  // eslint-disable-next-line no-control-regex
  const literal = !numeric && /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? `'${value}` : value;
  return `"${literal.replaceAll('"', '""')}"`;
}

export function seriesCsv(
  series: { label?: string; x: ArrayLike<number>; y: ArrayLike<number> }[],
  xName: string,
  yName: string,
): string {
  const n = Math.max(0, ...series.map((s) => s.x.length));
  const head = series
    .map((s, i) => {
      const l = (s.label ?? `series${i + 1}`).replace(/[$_{}^]/g, "");
      return `${csvCell(`${l} ${xName}`)},${csvCell(`${l} ${yName}`)}`;
    })
    .join(",");
  const rows: string[] = [head];
  for (let i = 0; i < n; i++)
    rows.push(series.map((s) => (i < s.x.length ? `${s.x[i]},${s.y[i]}` : ",")).join(","));
  return rows.join("\n") + "\n";
}
