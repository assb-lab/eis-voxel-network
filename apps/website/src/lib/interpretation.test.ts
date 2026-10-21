import { PRESETS, EPS0 } from "@eis/core";
import { expect, test } from "vite-plus/test";
import { bulkOutsideBand } from "./interpretation.ts";

test.each(["lgps", "lpscl"])("high-conductivity preset %s warns beyond 10 MHz", (id) => {
  const preset = PRESETS.find((p) => p.id === id)!;
  expect(preset).toBeDefined();
  const f = bulkOutsideBand(preset, [0.1, 1e7]);
  expect(f).toBeGreaterThan(1e7);
  expect(bulkOutsideBand(preset, [0.1, f! * 2])).toBeNull();
});

test("compares either side of the actual band and ignores invalid frequencies", () => {
  const values = { sigmaBulk: 2 * Math.PI * EPS0 * 100 * 10, epsBulk: 100 };
  expect(bulkOutsideBand(values, [NaN, -1, 0, 1, 100])).toBeNull();
  expect(bulkOutsideBand(values, [100, 1000])).toBeCloseTo(10);
  expect(bulkOutsideBand(values, [0.1, 1])).toBeCloseTo(10);
  expect(bulkOutsideBand(values, [NaN, -1])).toBeNull();
});
