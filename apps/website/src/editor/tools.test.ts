import { describe, expect, test } from "vite-plus/test";
import { fillRect, floodFill, lineCells, paintBrush } from "./tools.ts";

describe("editor tools", () => {
  test("line cells are contiguous", () => {
    const l = lineCells(0, 0, 4, 2);
    expect(l[0]).toEqual([0, 0]);
    expect(l.at(-1)).toEqual([4, 2]);
    expect(l).toHaveLength(5);
  });

  test("brush clips at the border", () => {
    const c = new Uint8Array(9);
    paintBrush(c, 3, 3, 0, 0, 3, 2);
    expect(Array.from(c)).toEqual([2, 2, 0, 2, 2, 0, 0, 0, 0]);
  });

  test("rect and flood fill", () => {
    const c = new Uint8Array(16);
    fillRect(c, 4, 1, 0, 1, 3, 1);
    floodFill(c, 4, 4, 0, 0, 2);
    expect(Array.from(c)).toEqual([2, 1, 0, 0, 2, 1, 0, 0, 2, 1, 0, 0, 2, 1, 0, 0]);
  });
});

describe("boundary tools", () => {
  test("nearest face snaps to the closest grid line", async () => {
    const { nearestFace } = await import("./tools.ts");
    expect(nearestFace(1.05, 0.5, 4, 4)).toEqual({ dir: "h", x: 0, y: 0 });
    expect(nearestFace(2.5, 2.9, 4, 4)).toEqual({ dir: "v", x: 2, y: 2 });
    // Outer border is the electrode / sample edge, not a grain boundary.
    expect(nearestFace(0.02, 1.5, 4, 4)).toBeNull();
  });

  test("dragging along a grid line marks consecutive faces", async () => {
    const { facesAlong } = await import("./tools.ts");
    const f = facesAlong({ u: 0.2, v: 2 }, { u: 3.8, v: 2 }, 4, 4);
    expect(f.map((x) => `${x.dir}${x.x},${x.y}`)).toEqual(["v0,1", "v1,1", "v2,1", "v3,1"]);
  });
});
