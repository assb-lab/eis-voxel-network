/**
 * Placement of the underlay image on the grid: the cropped part of the image
 * (normalised source rectangle) fills the grid, then it is scaled per axis,
 * rotated about the grid centre and shifted (offsets as fractions of the grid).
 */
export interface ImageTransform {
  crop: { x: number; y: number; w: number; h: number };
  scaleX: number;
  scaleY: number;
  /** Degrees, clockwise. */
  rotation: number;
  offsetX: number;
  offsetY: number;
}

export const IDENTITY: ImageTransform = {
  crop: { x: 0, y: 0, w: 1, h: 1 },
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  offsetX: 0,
  offsetY: 0,
};

/** Keep an editable crop inside the image, including at its right/bottom edge. */
export function boundedCrop(crop: ImageTransform["crop"]): ImageTransform["crop"] {
  const x = Math.min(0.99, Math.max(0, crop.x));
  const y = Math.min(0.99, Math.max(0, crop.y));
  return {
    x,
    y,
    w: Math.min(1 - x, Math.max(0.01, crop.w)),
    h: Math.min(1 - y, Math.max(0.01, crop.h)),
  };
}

export function validTransform(t: unknown): t is ImageTransform {
  if (!t || typeof t !== "object") return false;
  const v = t as ImageTransform;
  const c = v.crop;
  const nums = [v.scaleX, v.scaleY, v.rotation, v.offsetX, v.offsetY];
  return (
    !!c &&
    [c.x, c.y, c.w, c.h, ...nums].every(Number.isFinite) &&
    c.x >= 0 &&
    c.y >= 0 &&
    c.w > 0 &&
    c.h > 0 &&
    c.x + c.w <= 1 + 1e-9 &&
    c.y + c.h <= 1 + 1e-9 &&
    v.scaleX > 0 &&
    v.scaleY > 0
  );
}

/** Draw the transformed image into the rectangle (x, y, w, h), clipped to it. */
export function drawTransformed(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & {
    naturalWidth?: number;
    naturalHeight?: number;
    width: number;
    height: number;
  },
  rect: { x: number; y: number; w: number; h: number },
  t: ImageTransform = IDENTITY,
): void {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.translate(rect.x + rect.w * (0.5 + t.offsetX), rect.y + rect.h * (0.5 + t.offsetY));
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scaleX, t.scaleY);
  ctx.drawImage(
    img,
    t.crop.x * iw,
    t.crop.y * ih,
    t.crop.w * iw,
    t.crop.h * ih,
    -rect.w / 2,
    -rect.h / 2,
    rect.w,
    rect.h,
  );
  ctx.restore();
}
