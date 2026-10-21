import { describeModel, specValues, toModelParams } from "@eis/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { newProject } from "../state/project.ts";
import { ModelExplain } from "./ModelExplain.tsx";
vi.mock("../i18n/index.ts", () => ({
  useT: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}${JSON.stringify(vars)}` : key,
}));

test("explains the open tab with its own numbers", () => {
  const tab = newProject().tabs[0];
  const html = renderToStaticMarkup(createElement(ModelExplain, { tab, onClose: () => {} }));
  const m = describeModel(
    tab.structure,
    toModelParams(specValues(tab.specs), {
      cellsPerParticle: tab.cellsPerParticle,
      autoGb: tab.autoGb,
      useCpe: tab.useCpe,
    }),
  );
  expect(html).toContain("explain.title");
  expect(html).toContain(`${tab.structure.nx} × ${tab.structure.ny}`);
  expect(html).toContain(String(Number(m.series.toPrecision(4))));
  expect(html).toContain("explain.el.bulkHalf");
  expect(html).toContain("µm²");
  expect(html).not.toContain("pm²");
  expect(html).toContain("explain.fullContact");
  // No legacy GB voxels in a new project: no legacy warning.
  expect(html).not.toContain("explain.limitLegacy");
});

test("contacts, legacy voxels and a ruled-out end correction are reported", () => {
  const tab = newProject().tabs[0];
  const nx = tab.structure.nx;
  tab.electrodes = {
    top: { mask: Array.from({ length: nx }, (_, x) => (x % 2 ? 0 : 1)), gap: 1e-7, eps: 1 },
    bottom: { mask: Array(nx).fill(1), gap: 1e-7, eps: 1 },
  };
  tab.structure = { ...tab.structure, cells: Uint8Array.from(tab.structure.cells) };
  tab.structure.cells[0] = 1; // a legacy GB voxel
  tab.endCorrection = true;
  tab.autoGb = true; // so the legacy voxel is the first reason
  const html = renderToStaticMarkup(createElement(ModelExplain, { tab, onClose: () => {} }));
  expect(html).toContain(
    "explain.contactSide{&quot;side&quot;:&quot;contact.top&quot;,&quot;rate&quot;:&quot;50.0&quot;",
  );
  expect(html).toContain("explain.el.gapTop");
  expect(html).toContain("explain.limitLegacy");
  expect(html).toContain(
    "explain.endBlocked{&quot;reason&quot;:&quot;param.endBlocker.legacy&quot;}",
  );
});
