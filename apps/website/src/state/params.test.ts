import { expect, test } from "vite-plus/test";
import { parseNum } from "./params.ts";
test("empty numeric input is invalid instead of becoming zero", () => {
  expect(parseNum("")).toBeNull();
  expect(parseNum("  ")).toBeNull();
  expect(parseNum("0")).toBe(0);
  expect(parseNum("1,25e-3")).toBe(0.00125);
});
