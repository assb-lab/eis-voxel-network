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

/** Only self-contained image URLs may be persisted or passed to Image.src. */
export function isEmbeddedImage(src: unknown): src is string {
  return (
    typeof src === "string" &&
    /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)(?:;charset=[\w-]+)?(?:;base64)?,[\s\S]+$/i.test(
      src,
    )
  );
}

export interface Underlay {
  src: string;
  name: string;
  opacity: number;
  visible: boolean;
  front: boolean;
  /** Crop / scale / rotation / offset; identity when absent. */
  transform?: ImageTransform;
}
