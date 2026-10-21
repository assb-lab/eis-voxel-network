import { expect, test } from "vite-plus/test";
import { filled } from "@eis/core";
import {
  newProject,
  serialize,
  deserialize,
  setProject,
  updateTab,
  getProject,
} from "./project.ts";
test("end correction persists and incompatible edits disable it", () => {
  const p = newProject(),
    t = p.tabs[0];
  t.autoGb = true;
  t.structure = filled(6, 12);
  t.cellsPerParticle = 3;
  t.endCorrection = true;
  const copy = deserialize(serialize(p));
  expect(copy.tabs[0].endCorrection).toBe(true);
  setProject(copy);
  updateTab(p.active, { autoGb: false });
  expect(getProject().tabs[0].endCorrection).toBe(false);
  setProject(copy);
  updateTab(p.active, { structure: filled(6, 11) });
  expect(getProject().tabs[0].endCorrection).toBe(false);
});
test("old files use finite ends, and invalid saved correction is rejected", () => {
  const p = newProject();
  expect(deserialize(serialize(p)).tabs[0].endCorrection).toBeUndefined();
  const data = JSON.parse(serialize(p));
  data.tabs[0].endCorrection = true;
  data.tabs[0].autoGb = false;
  expect(() => deserialize(JSON.stringify(data))).toThrow("Invalid representative end correction");
});
