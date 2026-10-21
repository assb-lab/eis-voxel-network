import { describe, expect, test } from "vite-plus/test";
import {
  addProcess,
  addTab,
  deserialize,
  getProject,
  newProject,
  removeTab,
  serialize,
  setProject,
  sortTabsByPressure,
  tabsOf,
} from "./project.ts";

describe("processes", () => {
  test("version 1 projects migrate into a single first loading", () => {
    const v2 = newProject();
    const v1 = JSON.parse(serialize(v2));
    v1.version = 1;
    delete v1.processes;
    delete v1.activeProcess;
    for (const t of v1.tabs) delete t.processId;
    const p = deserialize(JSON.stringify(v1));
    expect(p.version).toBe(2);
    expect(p.processes).toHaveLength(1);
    expect(p.processes[0]).toMatchObject({ kind: "load", cycle: 1 });
    expect(p.tabs.every((t) => t.processId === p.processes[0].id)).toBe(true);
  });

  test("processes follow loading → unloading → next loading and round-trip", () => {
    setProject(newProject());
    addProcess();
    addProcess();
    const p = getProject();
    expect(p.processes.map((x) => [x.kind, x.cycle])).toEqual([
      ["load", 1],
      ["unload", 1],
      ["load", 2],
    ]);
    // The new process starts from the previous process's last tab.
    expect(tabsOf(p, p.processes[2].id)[0].pressure).toBe(100);
    const back = deserialize(serialize(p));
    expect(back.processes).toEqual(p.processes);
    expect(back.tabs.map((t) => t.processId)).toEqual(p.tabs.map((t) => t.processId));
  });

  test("unloading steps down and sorts descending; the last tab of a process stays", () => {
    setProject(newProject());
    addProcess();
    addTab();
    addTab();
    const p = getProject();
    const unload = p.processes[1];
    expect(tabsOf(p, unload.id).map((t) => t.pressure)).toEqual([100, 50, 0]);
    // Shuffle, then sort.
    setProject({ ...p, tabs: [p.tabs[0], p.tabs[2], p.tabs[3], p.tabs[1]] });
    sortTabsByPressure();
    expect(tabsOf(getProject(), unload.id).map((t) => t.pressure)).toEqual([100, 50, 0]);
    const loadTab = tabsOf(getProject(), getProject().processes[0].id)[0];
    removeTab(loadTab.id);
    expect(getProject().tabs.some((t) => t.id === loadTab.id)).toBe(true);
  });

  test("rejects processes without tabs and tabs of unknown processes", () => {
    const p = JSON.parse(serialize(newProject()));
    p.processes.push({ id: "pX", kind: "unload", cycle: 1, label: "" });
    expect(() => deserialize(JSON.stringify(p))).toThrow();
    const q = JSON.parse(serialize(newProject()));
    q.tabs[0].processId = "nope";
    expect(() => deserialize(JSON.stringify(q))).toThrow();
  });
});

describe("grain boundary faces", () => {
  test("are saved and loaded; older files without faces still load", async () => {
    const { generateGrains } = await import("@eis/core");
    const p = newProject();
    p.tabs[0].structure = generateGrains({
      nx: 8,
      ny: 6,
      grain: 2,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 1,
      seed: 1,
    });
    const back = deserialize(serialize(p));
    expect(Array.from(back.tabs[0].structure.edges!.h)).toEqual(
      Array.from(p.tabs[0].structure.edges!.h),
    );
    expect(Array.from(back.tabs[0].structure.edges!.v)).toEqual(
      Array.from(p.tabs[0].structure.edges!.v),
    );
    const old = JSON.parse(serialize(p));
    delete old.tabs[0].structure.edges;
    expect(deserialize(JSON.stringify(old)).tabs[0].structure.edges).toBeUndefined();
    const bad = JSON.parse(serialize(p));
    bad.tabs[0].structure.edges = "01";
    expect(() => deserialize(JSON.stringify(bad))).toThrow();
  });
});

test("returning from summary restores the last pressure tab of a process", async () => {
  const { SUMMARY, setActive, setActiveProcess } = await import("./project.ts");
  setProject(newProject());
  addTab();
  const { active, activeProcess } = getProject();
  setActive(SUMMARY);
  setActiveProcess(activeProcess);
  expect(getProject().active).toBe(active);
});

test("a complete process duplicates independently and preserves the active pressure", async () => {
  const { duplicateProcess, setActiveProcess, updateTab } = await import("./project.ts");
  setProject(newProject());
  addTab();
  const source = getProject();
  const sourceProcess = source.processes[0];
  updateTab(source.active, {
    data: { freq: [100, 10, 1], re: [1, 2, 3], im: [-1, -2, -3], fileName: "test.csv" },
  });
  duplicateProcess(sourceProcess.id);
  const project = getProject();
  expect(project.processes).toHaveLength(2);
  expect(project.tabs).toHaveLength(4);
  const copy = project.processes[1];
  const originals = tabsOf(project, sourceProcess.id);
  const copies = tabsOf(project, copy.id);
  expect(project.active).toBe(copies[1].id);
  expect(copy).toMatchObject({ kind: sourceProcess.kind, cycle: sourceProcess.cycle });
  expect(copies.map((t) => t.pressure)).toEqual(originals.map((t) => t.pressure));
  expect(copies[1].data).toEqual(originals[1].data);
  copies[1].data!.re[0] = 999;
  copies[1].specs.sigmaBulk.value = 123;
  const originalCell = originals[1].structure.cells[0];
  copies[1].structure.cells[0] = (originalCell + 1) % 3;
  expect(originals[1].data!.re[0]).toBe(1);
  expect(originals[1].specs.sigmaBulk.value).not.toBe(123);
  expect(originals[1].structure.cells[0]).toBe(originalCell);
  const roundTrip = deserialize(serialize(getProject()));
  expect(roundTrip.processes).toHaveLength(2);
  expect(roundTrip.tabs).toHaveLength(4);
  setActiveProcess(sourceProcess.id);
  expect(getProject().active).toBe(source.active);
});

test("adding a process also remembers the pressure left behind", async () => {
  const { setActiveProcess } = await import("./project.ts");
  setProject(newProject());
  addTab();
  const source = getProject();
  addProcess();
  setActiveProcess(source.activeProcess);
  expect(getProject().active).toBe(source.active);
});
