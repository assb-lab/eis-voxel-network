import { describe, expect, test } from "vite-plus/test";
import { IDENTITY, validTransform } from "./transform.ts";

describe("image transform validation", () => {
  test("accepts the identity and typical edits", () => {
    expect(validTransform(IDENTITY)).toBe(true);
    expect(
      validTransform({
        ...IDENTITY,
        crop: { x: 0.2, y: 0.1, w: 0.5, h: 0.8 },
        rotation: -90,
        scaleY: 2,
      }),
    ).toBe(true);
  });

  test("rejects crops outside the image and non-positive scales", () => {
    expect(validTransform({ ...IDENTITY, crop: { x: 0.6, y: 0, w: 0.6, h: 1 } })).toBe(false);
    expect(validTransform({ ...IDENTITY, scaleX: 0 })).toBe(false);
    expect(validTransform({ ...IDENTITY, rotation: Number.NaN })).toBe(false);
    expect(validTransform(null)).toBe(false);
  });
});
