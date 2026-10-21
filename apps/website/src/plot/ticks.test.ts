import { describe, expect, test } from "vite-plus/test";
import { formatTick, linearTicks, logTicks, niceRange, niceStep, siPrefix } from "./ticks.ts";

describe("ticks", () => {
  test("nice steps", () => {
    expect(niceStep(10)).toBe(2);
    expect(niceStep(1000)).toBe(200);
    expect(niceStep(0.37)).toBeCloseTo(0.05);
  });

  test("linear ticks include both ends and minor ticks between", () => {
    const t = linearTicks(0, 10, 2);
    expect(t.major).toEqual([0, 2, 4, 6, 8, 10]);
    expect(t.minor.length).toBe(15);
  });

  test("log ticks: decades as majors and 2–9 minors", () => {
    const t = logTicks(1, 1000);
    expect(t.major).toEqual([1, 10, 100, 1000]);
    expect(t.minor).toContain(20);
    expect(t.minor).toHaveLength(24);
  });

  test("ranges, prefixes and labels", () => {
    expect(niceRange(0.3, 9.4, "linear")).toEqual([0, 10]);
    expect(niceRange(3, 420, "log")).toEqual([1, 1000]);
    expect(siPrefix(4500)).toEqual({ factor: 1e3, prefix: "k" });
    expect(siPrefix(2e-11).prefix).toBe("p");
    expect(formatTick(-0.5, 0.5)).toBe("−0.5");
    expect(formatTick(2.5, 2.5)).toBe("2.5");
  });
});

test("ticks terminate when minor spacing is below floating point resolution", () => {
  const ticks = linearTicks(1e16, 1e16 + 4, 1);
  expect(ticks.major.length).toBeGreaterThan(0);
  expect(ticks.major.length).toBeLessThan(10);
  expect(new Set(ticks.major).size).toBe(ticks.major.length);
  expect(ticks.minor.length).toBeLessThan(30);
});

test("invalid tick ranges return no ticks", () => {
  expect(linearTicks(0, 1, 0)).toEqual({ major: [], minor: [] });
  expect(logTicks(0, 1)).toEqual({ major: [], minor: [] });
});
