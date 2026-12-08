import { combineCounterfactuals } from "@eis/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { CounterfactualTable } from "./CounterfactualTable.tsx";
vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));

const cells = (html: string) =>
  [...html.matchAll(/<td>(.*?)<\/td>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, "").replaceAll("\u00a0", " "),
  );

test("one row per mechanism with its shares, the totals and the interaction", () => {
  // R with nothing, contact loss, interphase, both: 10, 14, 13, 19 Ω.
  const cf = combineCounterfactuals(["contact", "interphase"], [10, 14, 13, 19]);
  const html = renderToStaticMarkup(createElement(CounterfactualTable, { cf, stale: false }));
  expect(html).toContain("cf.m.contact");
  expect(html).toContain("cf.m.interphase");
  expect(html).not.toContain('aria-busy="true"');
  // contact: remove only 19 − 13, alone 14 − 10, Shapley (6 + 4)/2 of 9 Ω.
  expect(cells(html).slice(0, 8)).toEqual([
    "6 Ω",
    "4 Ω",
    "5 Ω (56 %)",
    "4 Ω – 6 Ω",
    "5 Ω",
    "3 Ω",
    "4 Ω (44 %)",
    "3 Ω – 5 Ω",
  ]);
  expect(cells(html).slice(8)).toEqual(["19 Ω", "10 Ω", "2 Ω"]);
});

test("a blocked path shows ∞ and no percentages; stale results are marked", () => {
  const cf = combineCounterfactuals(["crack"], [10, Infinity]);
  const html = renderToStaticMarkup(createElement(CounterfactualTable, { cf, stale: true }));
  expect(cells(html).slice(0, 4)).toEqual(["∞", "∞", "∞", "∞ – ∞"]);
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain("counterfactuals stale");
});
