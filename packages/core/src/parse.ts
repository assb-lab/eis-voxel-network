export interface ParsedImpedance {
  freq: number[];
  re: number[];
  /** Imaginary part Z'' (negative for capacitive behaviour). */
  im: number[];
  /** True if the file gave −Z'' and the sign was flipped. */
  flippedImag: boolean;
  columns: { freq: number; re: number; im: number };
  warnings: string[];
}

const FREQ = /^(freq|frequency|f)\b|freq\/hz|^f\s*\/|frequency\s*\(hz\)|^f\(hz\)/i;
const RE = /re\s*\(z\)|z'(?!')|z_?re(al)?|^real|zreal|re\/ohm|z\s*re|^z1$/i;
const IM = /im\s*\(z\)|z''|z"|z_?im(ag)?|^imag|zimag|im\/ohm|z\s*im|^z2$/i;
const NEG = /^-|−|minus|-\s*im|-\s*z''|-z"/i;

function splitLine(line: string): string[] {
  const t = line.trim();
  const separator = t.includes("\t") ? "\t" : t.includes(";") ? ";" : t.includes(",") ? "," : null;
  if (separator) {
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === '"' && (quoted || cell.trim() === "")) {
        if (quoted && t[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = !quoted;
      } else if (t[i] === separator && !quoted) {
        cells.push(cell.trim());
        cell = "";
      } else cell += t[i];
    }
    cells.push(cell.trim());
    return cells;
  }
  return t.split(/\s+/);
}

function isNumeric(s: string): boolean {
  return s !== "" && Number.isFinite(Number(s));
}

/**
 * Parse impedance spectra from CSV/TSV/whitespace text (also BioLogic .mpt and
 * similar exports). Columns are detected from header names, falling back to the
 * first three numeric columns as f, Z', Z''. If Z'' is mostly positive it is
 * assumed to be −Z'' and flipped.
 */
export function parseImpedance(text: string): ParsedImpedance {
  const lines = text.split(/\r?\n/);
  const warnings: string[] = [];
  let header: string[] | null = null;
  let firstData = -1;
  for (let i = 0; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    if (cells.length >= 3 && cells.filter(isNumeric).length >= 3) {
      firstData = i;
      // Header = the closest preceding non-empty line with as many columns.
      for (let j = i - 1; j >= 0; j--) {
        const h = splitLine(lines[j]);
        if (lines[j].trim() === "") continue;
        if (h.length >= 3 && h.filter(isNumeric).length === 0) header = h;
        break;
      }
      break;
    }
  }
  if (firstData < 0) throw new Error("No numeric data with at least three columns found.");

  let cf = 0;
  let cr = 1;
  let ci = 2;
  let negImag: boolean | null = null;
  if (header) {
    const find = (re: RegExp) => header!.findIndex((h) => re.test(h));
    const f = find(FREQ);
    const r = find(RE);
    const im = header.findIndex((h, idx) => idx !== r && IM.test(h));
    if (f >= 0 && r >= 0 && im >= 0) {
      cf = f;
      cr = r;
      ci = im;
      negImag = NEG.test(header[im]);
    } else {
      warnings.push("Column names not recognised; using the first three columns as f, Z', Z''.");
    }
  }

  const freq: number[] = [];
  const re: number[] = [];
  const im: number[] = [];
  for (let i = firstData; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    if (cells.length <= Math.max(cf, cr, ci)) continue;
    if (![cf, cr, ci].every((c) => isNumeric(cells[c]))) continue;
    const f = Number(cells[cf]);
    const r = Number(cells[cr]);
    const m = Number(cells[ci]);
    if (!Number.isFinite(f) || !Number.isFinite(r) || !Number.isFinite(m) || f <= 0) continue;
    freq.push(f);
    re.push(r);
    im.push(m);
  }
  if (freq.length < 3) throw new Error("Fewer than three valid data points.");

  if (negImag === null) {
    const sorted = [...im].sort((a, b) => a - b);
    negImag = sorted[Math.floor(sorted.length / 2)] > 0;
  }
  if (negImag) for (let i = 0; i < im.length; i++) im[i] = -im[i];

  // Sort by descending frequency, as usually measured.
  const order = freq.map((_, i) => i).sort((a, b) => freq[b] - freq[a]);
  return {
    freq: order.map((i) => freq[i]),
    re: order.map((i) => re[i]),
    im: order.map((i) => im[i]),
    flippedImag: negImag,
    columns: { freq: cf, re: cr, im: ci },
    warnings,
  };
}

/** Serialise spectra as CSV with f, Z', Z'' (and −Z''). */
export function toCsv(
  freq: ArrayLike<number>,
  re: ArrayLike<number>,
  im: ArrayLike<number>,
): string {
  let s = "freq/Hz,Re(Z)/Ohm,Im(Z)/Ohm,-Im(Z)/Ohm\n";
  for (let i = 0; i < freq.length; i++) s += `${freq[i]},${re[i]},${im[i]},${-im[i]}\n`;
  return s;
}
