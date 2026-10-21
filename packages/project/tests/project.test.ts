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
