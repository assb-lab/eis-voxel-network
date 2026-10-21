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

test.each([
  { x: 1, y: 1, w: 1, h: 1 },
  { x: 0.9999, y: 0.9999, w: 0.1, h: 0.1 },
  { x: -0.5, y: -1, w: 2, h: 3 },
  { x: 0.5, y: 0.4, w: 0, h: -0.1 },
])("editable edge crop remains a valid serializable transform: %j", async (crop) => {
  const { boundedCrop } = await import("./transform.ts");
  const transform = { ...IDENTITY, crop: boundedCrop(crop) };
  expect(validTransform(transform)).toBe(true);
  const { newProject, serialize, deserialize } = await import("../state/project.ts");
  const project = newProject();
  project.tabs[0].underlay = {
    src: "data:image/svg+xml,<svg/>",
    name: "test.svg",
    opacity: 0.5,
    visible: true,
    front: true,
    transform,
  };
  expect(deserialize(serialize(project)).tabs[0].underlay?.transform).toEqual(transform);
});
