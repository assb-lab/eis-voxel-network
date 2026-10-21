import { expect, test } from "vite-plus/test";
import { filled } from "@eis/core";
import {
  newProject,
  serialize,
  deserialize,
  setProject,
  updateTab,
  getProject,
  effectiveEndCorrection,
} from "./project.ts";
test("the setting is kept while edits rule it out and applies again once they allow it", () => {
  const p = newProject(),
    t = p.tabs[0];
  t.autoGb = true;
  t.structure = filled(6, 12);
  t.cellsPerParticle = 3;
  t.endCorrection = true;
  const copy = deserialize(serialize(p));
  expect(copy.tabs[0].endCorrection).toBe(true);
  setProject(copy);
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(true);
  updateTab(p.active, { autoGb: false });
  expect(getProject().tabs[0].endCorrection).toBe(true);
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(false);
  updateTab(p.active, { autoGb: true });
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(true);
  updateTab(p.active, { structure: filled(6, 11) });
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(false);
  // A gap column rules it out; an all-contact mask does not.
  const side = (mask: number[]) => ({ mask, gap: 1e-7, eps: 1 });
  updateTab(p.active, {
    structure: filled(6, 12),
    electrodes: { top: side([1, 1, 0, 1, 1, 1]), bottom: side(Array(6).fill(1)) },
  });
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(false);
  updateTab(p.active, {
    electrodes: { top: side(Array(6).fill(1)), bottom: side(Array(6).fill(1)) },
  });
  expect(effectiveEndCorrection(getProject().tabs[0])).toBe(true);
});
test("old files use finite ends; a saved setting the structure rules out still loads", () => {
  const p = newProject();
  expect(deserialize(serialize(p)).tabs[0].endCorrection).toBeUndefined();
  const data = JSON.parse(serialize(p));
  data.tabs[0].endCorrection = true;
  data.tabs[0].autoGb = false;
  const loaded = deserialize(JSON.stringify(data)).tabs[0];
  expect(loaded.endCorrection).toBe(true);
  expect(effectiveEndCorrection(loaded)).toBe(false);
  data.tabs[0].endCorrection = "yes";
  expect(() => deserialize(JSON.stringify(data))).toThrow("Invalid representative end correction");
});
