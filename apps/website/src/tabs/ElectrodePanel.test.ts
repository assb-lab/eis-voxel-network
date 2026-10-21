import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { newProject } from "../state/project.ts";
import { ElectrodePanel } from "./ElectrodePanel.tsx";
vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));
test.each([0, 1e-7])("contact buttons agree with the electrical contact rate (gap=%s)", (gap) => {
  const tab = newProject().tabs[0];
  tab.structure = { nx: 2, ny: 2, cells: new Uint8Array(4) };
  tab.electrodes = {
    top: { mask: [0, 1], gap, eps: 1 },
    bottom: { mask: [0, 0], gap: 1e-7, eps: 1 },
  };
  const html = renderToStaticMarkup(createElement(ElectrodePanel, { tab, busy: false }));
  const buttons = [
    ...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*title="([^"]*)"/g),
  ];
  expect(buttons.map((m) => [m[1], m[2]])).toEqual([
    [gap === 0 ? "true" : "false", gap === 0 ? "contact.touch" : "contact.void"],
    ["true", "contact.touch"],
    ["false", "contact.void"],
    ["false", "contact.void"],
  ]);
});
