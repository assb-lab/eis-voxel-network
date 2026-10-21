import { expect, test } from "vite-plus/test";
import { csvCell, seriesCsv } from "./export.ts";
test("CSV labels with commas, quotes and newlines are escaped", () => {
  expect(csvCell('A "quoted", label\nnext')).toBe('"A ""quoted"", label\nnext"');
  const csv = seriesCsv([{ label: 'P, "first"', x: [1, 2], y: [3, 4] }], "f/Hz", "Z/Ohm");
  expect(csv.split("\n")[0]).toBe('"P, ""first"" f/Hz","P, ""first"" Z/Ohm"');
  expect(csv).toContain("1,3\n2,4\n");
});

test.each([
  '=HYPERLINK("https://example.invalid")',
  "+SUM(1,2)",
  "-1+2",
  "@SUM(1,2)",
  " \t=1+1",
  "\r\n=1+1",
])("CSV text cannot start a spreadsheet formula: %j", (value) => {
  expect(csvCell(value)).toBe(`"'${value.replaceAll('"', '""')}"`);
});
test("CSV keeps signed numeric measurements numeric", () => {
  for (const value of ["-1", "-2.5e-8", "+1.2", "0"]) expect(csvCell(value)).toBe(`"${value}"`);
  expect(seriesCsv([{ label: "=1+1", x: [1], y: [-2.5] }], "f/Hz", "Z/Ohm")).toContain("1,-2.5\n");
});
