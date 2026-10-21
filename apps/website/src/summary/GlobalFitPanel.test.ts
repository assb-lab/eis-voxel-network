import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { newProject, newTab } from "../state/project.ts";
import {
  GlobalFitPanel,
  defaultModes,
  globalTab,
  individualSsr,
  globalResultIsCurrent,
} from "./GlobalFitPanel.tsx";
vi.mock("../i18n/index.ts", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}${JSON.stringify(vars)}` : key,
}));
vi.mock("../worker/client.ts", () => ({ globalFitAsync: vi.fn() }));

const data = { freq: [1, 10, 100], re: [1, 1, 1], im: [-1, -1, -1], fileName: "x.csv" };

test("global results belong to the input snapshot, not just reused tab IDs", () => {
  const p = newProject();
  const source = [...p.tabs];
  expect(globalResultIsCurrent(p, source)).toBe(true);
  for (const patch of [
    { structure: { ...p.tabs[0].structure, cells: p.tabs[0].structure.cells.slice() } },
    { specs: structuredClone(p.tabs[0].specs) },
    { data },
    { fit: { ...p.tabs[0].fit, fMin: 10 } },
    { cellsPerParticle: 2 },
  ])
    expect(globalResultIsCurrent({ ...p, tabs: [{ ...p.tabs[0], ...patch }] }, source)).toBe(false);
  expect(globalResultIsCurrent({ ...p, tabs: [] }, source)).toBe(false);
  expect(globalResultIsCurrent({ ...p, tabs: [{ ...p.tabs[0], label: "renamed" }] }, source)).toBe(
    true,
  );
});

test("material constants are shared, electrode terms per tab, the rest fixed", () => {
  const m = defaultModes(true);
  expect(m.sigmaBulk).toBe("shared");
  expect(m.epsGb).toBe("shared");
  expect(m.rs).toBe("individual");
  expect(m.cpeQ).toBe("individual");
  expect(m.thickness).toBe("fixed");
  expect(defaultModes(false).cpeQ).toBe("fixed");
});

test("a tab keeps its own structure, options and fit settings", () => {
  const tab = newProject().tabs[0];
  tab.data = data;
  tab.fit = { ...tab.fit, fMin: 1, fMax: 50 };
  const g = globalTab(tab);
  expect(g.structure).toBe(tab.structure);
  expect(g.settings.fMax).toBe(50);
  expect(g.opts.cellsPerParticle).toBe(tab.cellsPerParticle);
});

test("the own-fit SSR is recovered from χ² and the fitted parameter count", () => {
  const tab = newProject().tabs[0];
  expect(individualSsr(tab)).toBeNull();
  tab.result = {
    values: {} as never,
    start: {} as never,
    stdErr: { sigmaBulk: 1, sigmaGb: 1 },
    chi2: 0.5,
    iterations: 3,
    converged: true,
    points: 10,
    metrics: null,
    at: "",
  };
  expect(individualSsr(tab)).toBeCloseTo(0.5 * (20 - 2), 12);
});

test("only tabs with data are offered and two are needed", () => {
  const p = newProject();
  p.tabs[0].data = data;
  p.tabs.push(newTab(75, "llzo", p.processes[0].id));
  const one = renderToStaticMarkup(createElement(GlobalFitPanel, { project: p }));
  expect(one).toContain("global.needTwo");
  p.tabs[1].data = data;
  const two = renderToStaticMarkup(createElement(GlobalFitPanel, { project: p }));
  expect(two).not.toContain("global.needTwo");
  expect(two).toContain("global.run{&quot;n&quot;:2}");
});
