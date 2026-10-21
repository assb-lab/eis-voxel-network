import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { newProject } from "../state/project.ts";
import { DataFitPanel } from "./DataFitPanel.tsx";
vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));

test("out-of-band warning follows the selected fit band and the free permittivity", () => {
  const tab = newProject().tabs[0];
  tab.specs.sigmaBulk.value = 0.4;
  tab.specs.epsBulk.value = 30;
  tab.specs.epsBulk.fit = true;
  tab.data = { freq: [1, 1e6, 1e9], re: [1, 1, 1], im: [-1, -1, -1], fileName: "band.csv" };
  tab.fit.fMax = 1e6;
  const render = () =>
    renderToStaticMarkup(
      createElement(DataFitPanel, {
        tab,
        busy: false,
        progress: null,
        metrics: null,
        onFit: () => {},
        onCancel: () => {},
        error: null,
      }),
    );
  expect(render()).toContain("fit.bulkOutsideBand");
  tab.fit.fMax = 1e9;
  expect(render()).not.toContain("fit.bulkOutsideBand");
  tab.fit.fMax = 1e6;
  tab.specs.epsBulk.fit = false;
  expect(render()).not.toContain("fit.bulkOutsideBand");
});

test("spectrum-file import uses the same point limit as project import", async () => {
  const { readSpectrumFile } = await import("./DataFitPanel.tsx");
  const data = Array.from({ length: 2049 }, (_, i) => `${i + 1},1,-1`).join("\n");
  await expect(readSpectrumFile(new File([data], "too-many.csv"))).rejects.toThrow("2048");
});
