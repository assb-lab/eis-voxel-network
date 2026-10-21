import { buildNetwork, fillRectEdges, VOID } from "@eis/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";
import { ModelEditor } from "./ModelEditor.tsx";

vi.mock("../i18n/index.ts", () => ({ useT: () => (key: string) => key }));
vi.mock("../lib/theme.ts", () => ({ useThemePref: () => "light" }));

test.each([false, true])(
  "editor GB coverage matches the computed network (autoGb=%s)",
  (autoGb) => {
    const structure = { nx: 4, ny: 4, cells: new Uint8Array(16) };
    structure.cells[5] = VOID;
    // Some explicit faces overlap auto boundaries; void-adjacent faces are inactive.
    const s = { ...structure, edges: fillRectEdges(structure, 0, 0, 1, 3, 1) };
    const net = buildNetwork(s, { autoGb, cellsPerParticle: 2 });
    const expected = `${((100 * net.gbLinks) / net.solidLinks).toFixed(1)}%`;
    const html = renderToStaticMarkup(
      createElement(ModelEditor, {
        structure: s,
        onChange: () => {},
        autoGb,
        cellsPerParticle: 2,
        underlay: null,
        onUnderlayChange: () => {},
        name: "coverage",
      }),
    );
    // Include nested swatch markup before extracting the displayed percentage.
    expect(html.slice(html.indexOf('title="model.gbFacesHint"')).split("</span>")[1]).toContain(
      expected,
    );
  },
);
