import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { newProcess, newProject, newTab } from "../state/project.ts";
import type { PlotProps } from "../plot/Plot.tsx";
import { SummaryView, contactCells } from "./SummaryView.tsx";

const mock = vi.hoisted(() => ({
  plots: [] as PlotProps[],
  csv: {} as Record<string, () => string>,
}));
vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));
vi.mock("../plot/Plot.tsx", () => ({
  Plot: (props: PlotProps) => {
    mock.plots.push(props);
    return null;
  },
}));
vi.mock("../plot/PlotCard.tsx", () => ({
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
test("multi-process trend CSV contains measurements and named process/quantity columns", () => {
  const project = newProject();
  project.processes[0].label = 'Loading "A", first';
  project.tabs[0].pressure = 25;
  project.tabs.push(newTab(75, "llzo", project.processes[0].id));
  const unloading = newProcess("unload");
  unloading.label = "Unloading B";
  project.processes.push(unloading);
  project.tabs.push(newTab(50, "llzo", unloading.id));
  renderToStaticMarkup(createElement(SummaryView, { project }));
  const csv = mock.csv.summary_conductivity();
  expect(csv).toContain('Loading ""A"", first');
  expect(csv).toContain("Unloading B");
  expect(csv).toContain("sigma/mS cm-1");
  expect(csv.split("\n").filter(Boolean)).toHaveLength(3);
  const first = csv.split("\n")[1].split(",").map(Number);
  expect(first).toContain(25);
  expect(first).toContain(50);
  expect(first).toContain(project.tabs[0].specs.sigmaBulk.value * 10);
  for (const name of [
    "summary_conductivity_apparent",
    "summary_resistance",
    "summary_permittivity",
    "summary_capacitance",
    "summary_fractions",
  ]) {
    expect(mock.csv[name]().split("\n").filter(Boolean)).toHaveLength(3);
  }
});
test("a single unloading process keeps open markers and its unloading line style", () => {
  const project = newProject();
  project.processes[0].kind = "unload";
  renderToStaticMarkup(createElement(SummaryView, { project }));
  const series = mock.plots[1].series;
  expect(series.find((s) => s.kind === "marker" && s.x.length)?.filled).toBe(false);
  expect(series.find((s) => s.kind === "line" && s.x.length)?.dash).toBe("1 1.5");
});

test("summary table CSV keeps the contact arrangement and gap, not only the rate", () => {
  const project = newProject();
  const tab = project.tabs[0];
  const nx = tab.structure.nx;
  tab.electrodes = {
    top: { mask: Array.from({ length: nx }, (_, x) => (x < 2 ? 0 : 1)), gap: 1e-7, eps: 2 },
    bottom: { mask: Array(nx).fill(0), gap: 0, eps: 1 },
  };
  const top = contactCells(tab, "top");
  expect(top.rate).toBeCloseTo((100 * (nx - 2)) / nx, 10);
  expect(top).toMatchObject({ gapNm: "100", eps: "2", mask: "00" + "1".repeat(nx - 2) });
  // δ_gap = 0 is electrical contact.
  expect(contactCells(tab, "bottom").mask).toBe("1".repeat(nx));
  expect(contactCells(tab, "bottom").rate).toBe(100);
  expect(contactCells(newProject().tabs[0], "top").mask).toBe("");
  // CSV-only columns stay out of the on-screen table.
  const html = renderToStaticMarkup(createElement(SummaryView, { project }));
  expect(html).toContain("contact.top (%)");
  expect(html).not.toContain("top_contact_mask");
});
