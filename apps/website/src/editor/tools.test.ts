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
