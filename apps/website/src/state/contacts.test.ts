import { expect, test } from "vite-plus/test";
import { resizeContacts } from "@eis/core";
import {
  newProject,
  serialize,
  deserialize,
  setProject,
  getProject,
  addTab,
  updateTab,
} from "./project.ts";

test("contacts persist independently of cells, copy independently, and resize new columns to contact", () => {
  const p = newProject(),
    t = p.tabs[0];
  t.electrodes = {
    top: { mask: Array(t.structure.nx).fill(0), gap: 1e-7, eps: 1 },
    bottom: { mask: Array(t.structure.nx).fill(1), gap: 0, eps: 2 },
  };
  const back = deserialize(serialize(p));
  expect(back.tabs[0].electrodes).toEqual(t.electrodes);
  const wider = resizeContacts(t.electrodes, t.structure.nx + 1);
  expect(wider.top.mask.at(-1)).toBe(1);
  expect(wider.top.mask[0]).toBe(0);
  setProject(back);
  addTab();
  const next = getProject().tabs[1];
  expect(next.electrodes).toEqual(t.electrodes);
  next.electrodes!.top.mask[0] = 1;
  expect(getProject().tabs[0].electrodes!.top.mask[0]).toBe(0);
});
test("legacy files stay without masks and malformed contact data is rejected", () => {
  const p = newProject();
  expect(deserialize(serialize(p)).tabs[0].electrodes).toBeUndefined();
  const raw = JSON.parse(serialize(p));
  raw.tabs[0].electrodes = {
    top: { mask: [0], gap: -1, eps: 1 },
    bottom: { mask: [1], gap: 0, eps: 1 },
  };
  expect(() => deserialize(JSON.stringify(raw))).toThrow("Invalid electrode contacts");
});
test("changing the contact mask invalidates a stored fit", () => {
  const p = newProject();
  setProject(p);
  const result = { dummy: true } as unknown as NonNullable<(typeof p.tabs)[0]["result"]>;
  updateTab(p.active, { result });
  updateTab(p.active, {
    electrodes: {
      top: { mask: Array(24).fill(0), gap: 1e-7, eps: 1 },
      bottom: { mask: Array(24).fill(1), gap: 1e-7, eps: 1 },
    },
  });
  expect(getProject().tabs[0].result).toBeNull();
});
