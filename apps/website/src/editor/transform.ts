import { IDENTITY, type ImageTransform } from "@eis/project";

export { IDENTITY, validTransform, type ImageTransform } from "@eis/project";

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
