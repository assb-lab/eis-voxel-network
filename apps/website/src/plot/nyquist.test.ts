import { describe, expect, test } from "vite-plus/test";
import { arcEndFromData, arcWindow } from "./nyquist.ts";

function rcWithTail(withTail: boolean) {
  const R = 1000;
  const C = 1e-9;
  const Cel = 1e-6;
  const freq: number[] = [];
  const re: number[] = [];
  const im: number[] = [];
  for (let e = 7; e >= -1; e -= 0.1) {
    const f = Math.pow(10, e);
    const w = 2 * Math.PI * f;
    const x = w * R * C;
    freq.push(f);
    re.push(R / (1 + x * x));
    im.push((-R * x) / (1 + x * x) - (withTail ? 1 / (w * Cel) : 0));
  }
  return { freq, re, im };
}

describe("Nyquist arc view", () => {
  test("stops at the start of the electrode tail", () => {
    const d = rcWithTail(true);
    const end = arcEndFromData(d.freq, d.re, d.im)!;
    expect(end).toBeGreaterThan(900);
    expect(end).toBeLessThan(1001);
  });

  test("uses the whole spectrum when there is no tail", () => {
    const d = rcWithTail(false);
    expect(arcEndFromData(d.freq, d.re, d.im)).toBeCloseTo(1000, 0);
  });

  test("window is square and rounded", () => {
    expect(arcWindow(960)).toEqual({ min: 0, max: 1200 });
    expect(arcWindow(null)).toBeNull();
  });
});

test("an unresolved monotonic electrode tail does not invent an arc endpoint", () => {
  expect(
    arcEndFromData([1, 10, 100, 1000], [1000, 1000, 1000, 1000], [-10000, -1000, -100, -10]),
  ).toBeNull();
});

test("the arc view spans both the model and the measured arc", async () => {
  const { selectArcEnd } = await import("./nyquist.ts");
  const data = rcWithTail(true);
  expect(selectArcEnd(2000, data)).toBe(2000);
  // An unfitted model with a smaller arc must not cut off the measured one.
  expect(selectArcEnd(300, data)).toBeGreaterThan(900);
  expect(selectArcEnd(Infinity, data)).toBeGreaterThan(900);
  expect(selectArcEnd(null, null)).toBeNull();
  expect(arcWindow(2000)!.max).toBeGreaterThanOrEqual(1.15 * 2000);
});
