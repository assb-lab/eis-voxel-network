import { describe, expect, test } from "vite-plus/test";
import { filled, specValues, toModelParams } from "@eis/core";
import {
  DEFAULT_FREQUENCIES,
  deserialize,
  newProject,
  serialize,
  tabFrequencies,
  tabModelOptions,
  tabModelParams,
} from "../src/index.ts";

describe("project files without a browser", () => {
  test("round trip keeps structure, specs and options", () => {
    const p = newProject();
    p.tabs[0].autoGb = true;
    const back = deserialize(serialize(p));
    expect(back.tabs[0].structure.cells).toEqual(p.tabs[0].structure.cells);
    expect(back.tabs[0].specs).toEqual(p.tabs[0].specs);
    expect(back.tabs[0].autoGb).toBe(true);
  });

  test("tab model mapping applies only an end correction the structure allows", () => {
    const tab = newProject().tabs[0];
    tab.autoGb = true;
    tab.cellsPerParticle = 3;
    tab.structure = filled(6, 12);
    tab.endCorrection = true;
    expect(tabModelOptions(tab).endCorrection).toBe(true);
    tab.structure = filled(6, 11);
    expect(tabModelOptions(tab).endCorrection).toBe(false);
    expect(tabModelParams(tab)).toEqual(toModelParams(specValues(tab.specs), tabModelOptions(tab)));
  });

  test("frequencies: measured ones, else the default sweep", () => {
    const tab = newProject().tabs[0];
    expect(tabFrequencies(tab)).toEqual([...DEFAULT_FREQUENCIES]);
    tab.data = { freq: [1, 10, 100], re: [1, 1, 1], im: [0, 0, 0], fileName: "x" };
    expect(tabFrequencies(tab)).toEqual([1, 10, 100]);
  });
});

describe("crack faces in project files", () => {
  test("round trip, old files without cracks, validation and fit invalidation", async () => {
    const { emptyEdges, vIndex } = await import("@eis/core");
    const { sameFitInputs, summarizeTab } = await import("../src/index.ts");
    const p = newProject();
    const t = p.tabs[0];
    const { nx, ny } = t.structure;
    const cracks = emptyEdges(nx, ny);
    cracks.v[vIndex(nx, 3, 5)] = 1;
    t.structure = { ...t.structure, cracks };
    t.crack = { width: 2e-7, eps: 3, sigma: 0 };
    const back = deserialize(serialize(p)).tabs[0];
    expect(back.structure.cracks?.v[vIndex(nx, 3, 5)]).toBe(1);
    expect(back.crack).toEqual({ width: 2e-7, eps: 3, sigma: 0 });
    expect(summarizeTab(back, 0).model.cracks).toMatchObject({
      faces: 1,
      perpendicular: 1,
      width: 2e-7,
    });
    expect(tabModelOptions(back).crack).toEqual(back.crack);

    // A project without cracks writes no crack string and loads as before.
    const plain = newProject();
    expect(serialize(plain)).not.toContain('"cracks"');
    expect(deserialize(serialize(plain)).tabs[0].structure.cracks).toBeUndefined();
    expect(summarizeTab(plain.tabs[0], 0).model.cracks).toBeNull();

    const bad = JSON.parse(serialize(p));
    bad.tabs[0].structure.cracks = "01";
    expect(() => deserialize(JSON.stringify(bad))).toThrow("Invalid grid dimensions or cells");
    const neg = JSON.parse(serialize(p));
    neg.tabs[0].crack.width = -1;
    expect(() => deserialize(JSON.stringify(neg))).toThrow("Invalid crack properties");

    expect(sameFitInputs(t, { ...t, crack: { ...t.crack } })).toBe(false);
    expect(ny).toBeGreaterThan(5);
  });
});
