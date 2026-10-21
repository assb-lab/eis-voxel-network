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

test("zero apparent DC conductivity remains a visible and exported reference", () => {
  const metrics = {
    sigmaTotal: 0,
    sigmaBulkApparent: 0,
    sigmaGbApparent: NaN,
  } as import("@eis/core").Macroscopic;
  renderToStaticMarkup(
    createElement(EisFigures, {
      data: {
        model: { freq: [100, 10], re: [0, 0], im: [-1, -10] },
        area: 1e-4,
        thickness: 5e-4,
        metrics,
      },
      name: "void",
    }),
  );
  const plot = mock.plots.find((p) => p.y.label === "$σ$′")!;
  expect(plot.y.scale).toBe("linear");
  expect(plot.series.find((s) => s.label === "$σ$_{total}")?.y).toEqual([0, 0]);
  expect(mock.csv.void_conductivity()).toContain("total");
});

test("sample DRT exports its source and corrected measurement provenance", () => {
  const drt = { tau: [1, 10], gamma: [2, 3] } as unknown as import("@eis/core").DrtResult;
  renderToStaticMarkup(
    createElement(EisFigures, {
      name: "corrected",
      drtMode: "sample",
      data: { drtMeasured: drt, drtModel: drt, area: 1e-4, thickness: 5e-4 },
    }),
  );
  const csv = mock.csv.corrected_drt_sample();
  expect(csv).toContain("gamma_sample/Ohm");
  expect(csv).toContain("drt.measuredCorrected");
  expect(csv).toContain("drt.modelSample");
  expect(csv).toContain("1,2");
});
