import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { EisFigures } from "./EisFigures.tsx";
import type { PlotProps } from "./Plot.tsx";
const mock = vi.hoisted(() => ({
  plots: [] as PlotProps[],
  csv: {} as Record<string, () => string>,
}));
vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));
vi.mock("./Plot.tsx", () => ({
  Plot: (props: PlotProps) => {
    mock.plots.push(props);
    return null;
  },
  StackedPlot: () => null,
}));
vi.mock("./PlotCard.tsx", () => ({
  PlotCard: ({
    name,
    csv,
    children,
  }: {
    name: string;
    csv: () => string;
    children: (ref: null) => ReactNode;
  }) => {
    mock.csv[name] = csv;
    return children(null);
  },
}));
beforeEach(() => {
  mock.plots.length = 0;
  mock.csv = {};
});
test.each([1, -1])("retains signed capacitance and permittivity for imaginary sign %s", (sign) => {
  const freq = [1000, 100, 10];
  const measured = { freq, re: [1, 1, 1], im: freq.map((f) => sign / (2 * Math.PI * f * 1e-6)) };
  renderToStaticMarkup(
    createElement(EisFigures, { data: { measured, area: 1e-4, thickness: 5e-4 }, name: "signed" }),
  );
  for (const label of ["$C$′", "$ε$′_{r}"]) {
    const plot = mock.plots.find((p) => p.y.label === label)!;
    expect(plot.series[0].y[0] * sign).toBeLessThan(0);
    expect(plot.y.scale).toBe(sign > 0 ? "linear" : "log");
  }
  const values = mock.csv.signed_capacitance().split("\n")[1].split(",").map(Number);
  expect(values[1] * sign).toBeLessThan(0);
});
