import { expect, test } from "vite-plus/test";
import { csvCell, seriesCsv } from "./export.ts";
test("CSV labels with commas, quotes and newlines are escaped", () => {
  expect(csvCell('A "quoted", label\nnext')).toBe('"A ""quoted"", label\nnext"');
  const csv = seriesCsv([{ label: 'P, "first"', x: [1, 2], y: [3, 4] }], "f/Hz", "Z/Ohm");
  expect(csv.split("\n")[0]).toBe('"P, ""first"" f/Hz","P, ""first"" Z/Ohm"');
  expect(csv).toContain("1,3\n2,4\n");
});
