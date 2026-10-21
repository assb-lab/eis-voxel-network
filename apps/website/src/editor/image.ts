import { BULK, GB, VOID, type Structure } from "@eis/core";
import UTIF from "utif";
import { drawTransformed, type ImageTransform } from "./transform.ts";

/** Largest edge kept for underlay images (keeps projects small enough to save). */
const MAX_EDGE = 1600;

export const IMAGE_ACCEPT =
  ".jpg,.jpeg,.png,.svg,.tif,.tiff,image/jpeg,image/png,image/svg+xml,image/tiff";

function readAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer();
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image"));
    img.src = src;
  });
}

function canvasToDataUrl(c: HTMLCanvasElement): string {
  return c.toDataURL("image/png");
}

function fitCanvas(w: number, h: number): HTMLCanvasElement {
  const s = Math.min(1, MAX_EDGE / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  return c;
}

/** Decode the first page of a TIFF (any compression UTIF supports) to a PNG data URL. */
async function tiffToDataUrl(file: File): Promise<string> {
  const buf = await readAsArrayBuffer(file);
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error("No image in TIFF");
  UTIF.decodeImage(buf, ifds[0]);
  const rgba = UTIF.toRGBA8(ifds[0]);
  const { width, height } = ifds[0];
  const src = document.createElement("canvas");
  src.width = width;
  src.height = height;
  src
    .getContext("2d")!
    .putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  const out = fitCanvas(width, height);
  out.getContext("2d")!.drawImage(src, 0, 0, out.width, out.height);
  return canvasToDataUrl(out);
}

/** Load jpg / png / svg / tiff into a (possibly downscaled) data URL. */
export async function loadImageFile(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (file.type === "image/tiff" || name.endsWith(".tif") || name.endsWith(".tiff"))
    return tiffToDataUrl(file);
  const url = await readAsDataUrl(file);
  if (file.type === "image/svg+xml" || name.endsWith(".svg")) return url;
  const img = await loadImage(url);
  if (Math.max(img.naturalWidth, img.naturalHeight) <= MAX_EDGE) return url;
  const c = fitCanvas(img.naturalWidth, img.naturalHeight);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return canvasToDataUrl(c);
}

/** Mean luminance (0–1) of the image over each grid cell. */
export async function cellLuminance(
  src: string,
  nx: number,
  ny: number,
  transform?: ImageTransform,
): Promise<Float32Array> {
  const img = await loadImage(src);
  // Draw at 4× and average to approximate an area average.
  const sub = 4;
  const c = document.createElement("canvas");
  c.width = nx * sub;
  c.height = ny * sub;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  drawTransformed(ctx, img, { x: 0, y: 0, w: c.width, h: c.height }, transform);
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = new Float32Array(nx * ny);
  for (let y = 0; y < ny * sub; y++)
    for (let x = 0; x < nx * sub; x++) {
      const i = (y * nx * sub + x) * 4;
      const l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
      out[Math.floor(y / sub) * nx + Math.floor(x / sub)] += l / (sub * sub);
    }
  return out;
}

export interface TraceOptions {
  /** Cells darker than this become voids. */
  voidBelow: number;
  /** Cells darker than this (but not void) become GB; set equal to voidBelow to disable. */
  gbBelow: number;
  invert: boolean;
}

export function traceStructure(
  lum: Float32Array,
  nx: number,
  ny: number,
  o: TraceOptions,
): Structure {
  const cells = new Uint8Array(nx * ny);
  for (let i = 0; i < cells.length; i++) {
    const l = o.invert ? 1 - lum[i] : lum[i];
    cells[i] = l < o.voidBelow ? VOID : l < o.gbBelow ? GB : BULK;
  }
  return { nx, ny, cells };
}
