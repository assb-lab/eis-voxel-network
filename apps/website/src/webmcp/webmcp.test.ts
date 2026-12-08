import {
  counterfactuals,
  degradationScenarios,
  anyFace,
  copyEdges,
  edgesOf,
  generateGrains,
  logFrequencies,
  simulate,
  specValues,
  withVoidBoundaries,
  type Structure,
} from "@eis/core";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { EditorHandle } from "../editor/bus.ts";
import {
  findTab,
  getProject,
  newProject,
  newTab,
  setActive,
  setProject,
  tabModelOptions,
  tabModelParams,
  updateTab,
} from "../state/project.ts";
import { runFit, runSimulate } from "../worker/compute.ts";
import { registerWebMcp } from "./index.ts";
import { createTools, type Deps, type ToolDef } from "./tools.ts";

/** A stand-in for the model editor: same commit rule (GB around voids) and history. */
function editorStub() {
  const past: Structure[] = [];
  const future: Structure[] = [];
  const handle = (tabId: string): EditorHandle => {
    const structure = findTab(getProject(), tabId).structure;
    const set = (s: Structure) => updateTab(tabId, { structure: s, result: null });
    return {
      tabId,
      structure,
      commit: (next) => {
        past.push(structure);
        future.length = 0;
        const s: Structure = {
          nx: structure.nx,
          ny: structure.ny,
          cells: next.cells ?? Uint8Array.from(structure.cells),
          edges: next.edges ?? copyEdges(edgesOf(structure)),
        };
        const cracks = next.cracks ?? structure.cracks;
        if (anyFace(cracks)) s.cracks = copyEdges(cracks!);
        set(withVoidBoundaries(s));
      },
      undo: () => {
        const prev = past.pop();
        if (!prev) return false;
        future.push(structure);
        set(prev);
        return true;
      },
      redo: () => {
        const next = future.pop();
        if (!next) return false;
        past.push(structure);
        set(next);
        return true;
      },
    };
  };
  return async (tabId: string, ready?: (h: EditorHandle) => boolean) => {
    if (getProject().active !== tabId) throw new Error("tab not open");
    const h = handle(tabId);
    if (ready && !ready(h)) throw new Error("editor not ready");
    return h;
  };
}

const deps: Deps = {
  getProject,
  updateTab,
  setActive,
  simulate: async (req) => runSimulate({ type: "simulate", ...req }),
  counterfactuals: (structure, params) => ({
    promise: Promise.resolve().then(() => counterfactuals(structure, params)),
    cancel: () => {},
  }),
  scenarios: (structure, params, options, freq) => ({
    promise: Promise.resolve().then(() => {
      const scenarios = degradationScenarios(structure, params, options);
      const spectra = freq.length
        ? scenarios.map((sc) => {
            const z = simulate(sc.structure, { ...sc.params, rs: 0, cpeQ: 0 }, freq);
            return { re: Array.from(z.re), im: Array.from(z.im) };
          })
        : [];
      return { scenarios, freq, spectra, drt: [] };
    }),
    cancel: () => {},
  }),
  fit: (req) => ({
    promise: Promise.resolve().then(() => runFit({ type: "fit", ...req }, () => {})),
    cancel: () => {},
  }),
  editor: editorStub(),
  now: () => new Date("2026-10-21T00:00:00Z"),
};

function project() {
  const p = newProject();
  const proc = p.processes[0];
  p.tabs = [50, 150].map((P, i) => {
    const t = i === 0 ? p.tabs[0] : newTab(P, "llzo", proc.id);
    t.pressure = P;
    t.structure = generateGrains({
      nx: 9,
      ny: 9,
      grain: 3,
      gbLines: true,
      voidFraction: 0.1,
      voidCluster: 2,
      seed: 4 + i,
    });
    const f = Array.from(logFrequencies(7e6, 0.1, 5));
    const z = simulate(t.structure, tabModelParams(t, { ...specValues(t.specs), rs: 3 }), f);
    t.data = { freq: f, re: Array.from(z.re), im: Array.from(z.im), fileName: `p${P}.csv` };
    t.specs.rs = { ...t.specs.rs, value: 1 };
    return t;
  });
  p.active = p.tabs[0].id;
  return p;
}

let tools: Record<string, ToolDef>;
const call = (name: string, input: Record<string, unknown> = {}) =>
  tools[name].execute(input) as Promise<Record<string, unknown> & { ok: boolean }>;

beforeEach(() => {
  setProject(project());
  tools = Object.fromEntries(
    createTools({ ...deps, editor: editorStub() }).map((t) => [t.name, t]),
  );
});

describe("registration", () => {
  test("registers valid tools on document.modelContext and unregisters them", async () => {
    const registered: { tool: ToolDef; signal?: AbortSignal }[] = [];
    const mc = {
      registerTool: vi.fn(async (tool: ToolDef, options?: { signal?: AbortSignal }) => {
        registered.push({ tool, signal: options?.signal });
      }),
    };
    const unregister = registerWebMcp(deps, mc);
    expect(registered.map((r) => r.tool.name).sort()).toEqual(
      [
        "compare_scenarios",
        "get_active_tab",
        "get_counterfactuals",
        "get_fit_result",
        "get_impedance",
        "get_project_state",
        "redo_voxels",
        "run_fit",
        "run_simulation",
        "set_crack_properties",
        "set_electrode_interface",
        "set_parameters",
        "undo_voxels",
        "update_voxels",
      ].sort(),
    );
    for (const { tool } of registered) {
      expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(() => JSON.stringify(tool.inputSchema)).not.toThrow();
    }
    const readOnly = registered
      .filter((r) => r.tool.annotations.readOnlyHint)
      .map((r) => r.tool.name);
    expect(readOnly.sort()).toEqual(
      [
        "compare_scenarios",
        "get_active_tab",
        "get_counterfactuals",
        "get_fit_result",
        "get_impedance",
        "get_project_state",
        "run_simulation",
      ].sort(),
    );
    unregister();
    expect(registered.every((r) => r.signal?.aborted)).toBe(true);
  });

  test("does nothing without WebMCP, and survives a rejected registration", async () => {
    expect(() => registerWebMcp(deps, null)()).not.toThrow();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const mc = {
      registerTool: vi.fn(() => Promise.reject(new DOMException("no", "NotAllowedError"))),
    };
    expect(() => registerWebMcp(deps, mc)).not.toThrow();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(14);
    warn.mockRestore();
  });
});

describe("reading", () => {
  test("project state and a tab with its structure", async () => {
    const s = await call("get_project_state");
    expect(s.ok).toBe(true);
    expect((s.project as { tabs: unknown[] }).tabs).toHaveLength(2);
    const t = await call("get_active_tab", { tab: "150", include_structure: true });
    const st = t.structure as { cells: string; gbFaces: string; nx: number };
    expect(st.cells).toHaveLength(81);
    expect(st.gbFaces).toHaveLength(8 * 9 * 2);
    expect((t.tab as { pressureMPa: number }).pressureMPa).toBe(150);
  });

  test("impedance is the app's own computation", async () => {
    const tab = getProject().tabs[0];
    const r = await call("get_impedance");
    const app = runSimulate({
      type: "simulate",
      structure: tab.structure,
      params: tabModelParams(tab),
      freq: tab.data!.freq,
      measured: null,
      lambda: tab.drtLambda,
      currentAt: null,
    });
    expect((r.model as { re: number[] }).re).toEqual(app.model.re);
    expect((r.measured as { fileName: string }).fileName).toBe("p50.csv");
  });

  test("a what-if simulation leaves the project unchanged", async () => {
    const before = getProject();
    const r = await call("run_simulation", {
      params: { sigmaGb: 1e-3 },
      fmin: 1,
      fmax: 1e6,
      per_decade: 2,
    });
    expect(r.ok).toBe(true);
    expect(getProject()).toBe(before);
    expect((r.model as { freq: number[] }).freq).toHaveLength(13);
    const bad = await call("run_simulation", { params: { sigmaGb: -1 } });
    expect(bad).toMatchObject({ ok: false, kind: "input" });
  });
});

describe("counterfactuals", () => {
  test("the DC resistance without each mechanism, for what-if parameters too", async () => {
    const before = getProject();
    const m = (await call("get_impedance")).metrics as { rGb: number; rBulk: number };
    const r = await call("get_counterfactuals");
    expect(r).toMatchObject({ ok: true, mechanisms: ["gb"] });
    const [gb] = r.shares as { mechanism: string; removeOne: number; shapley: number }[];
    expect(gb.mechanism).toBe("gb");
    expect(gb.removeOne).toBeCloseTo(m.rGb, 6);
    expect(gb.shapley).toBe(gb.removeOne);
    expect(r.rClean as number).toBeCloseTo(m.rBulk, 6);
    // A more resistive grain boundary costs more; the project stays as it was.
    const what = await call("get_counterfactuals", { params: { sigmaGb: 1e-5 } });
    expect((what.shares as { removeOne: number }[])[0].removeOne).toBeGreaterThan(gb.removeOne);
    expect(getProject()).toBe(before);
    expect(await call("get_counterfactuals", { params: { sigmaGb: -1 } })).toMatchObject({
      ok: false,
      kind: "input",
    });
  });
});

describe("degradation scenarios", () => {
  test("matched DC increases with their layout and optional sample spectra", async () => {
    const before = getProject();
    const r = await call("compare_scenarios", { increase_percent: 25, seed: 4 });
    expect(r).toMatchObject({ ok: true, options: { increase: 0.25, seed: 4 } });
    const scenarios = r.scenarios as {
      id: string;
      r: number;
      deltaR: number;
      gapColumns: number;
      lostColumns: number[];
      crack: { row: number; columns: number[] } | null;
      interphaseRA: number;
      spectrum?: unknown;
    }[];
    expect(scenarios.map((s) => s.id)).toEqual([
      "reference",
      "void",
      "crack",
      "interphase",
      "voidInterphase",
      "voidCrackInterphase",
    ]);
    expect(r.target as number).toBeCloseTo(0.25 * (r.rReference as number), 9);
    expect(scenarios[3].deltaR).toBeCloseTo(r.target as number, 6);
    expect(scenarios[1].lostColumns).toHaveLength(scenarios[1].gapColumns);
    expect(scenarios[0].crack).toBeNull();
    expect(scenarios[0].spectrum).toBeUndefined();
    expect(r.freq).toBeUndefined();
    const withSpectra = await call("compare_scenarios", { include_spectra: true });
    const n = (withSpectra.freq as number[]).length;
    expect(n).toBeGreaterThan(10);
    expect((withSpectra.scenarios as { spectrum: { re: number[] } }[])[5].spectrum.re).toHaveLength(
      n,
    );
    expect(getProject()).toBe(before);
    expect(await call("compare_scenarios", { crack_depth_percent: 120 })).toMatchObject({
      ok: false,
      kind: "input",
    });
    expect(await call("compare_scenarios", { seed: 1.5 })).toMatchObject({
      ok: false,
      kind: "input",
    });
  });
});

describe("changing", () => {
  test("parameters are validated, previous values returned and the fit cleared", async () => {
    const id = getProject().tabs[0].id;
    updateTab(id, { result: { chi2: 1 } as never });
    const bad = await call("set_parameters", { params: { sigmaGb: { min: 5, max: 1 } } });
    expect(bad).toMatchObject({ ok: false, kind: "input" });
    const old = getProject().tabs[0].specs.sigmaGb;
    const r = await call("set_parameters", { params: { sigmaGb: { value: 2e-4, fit: true } } });
    expect(r.ok).toBe(true);
    expect((r.previous as Record<string, unknown>).sigmaGb).toEqual(old);
    const tab = getProject().tabs[0];
    expect(tab.specs.sigmaGb.value).toBe(2e-4);
    expect(tab.result).toBeNull();
    expect(tab.material).toBe("custom");
  });

  test("run_fit stores the same result as the Fit button", async () => {
    const tab = getProject().tabs[0];
    const r = await call("run_fit");
    expect(r).toMatchObject({ ok: true, applied: true });
    const app = runFit(
      {
        type: "fit",
        structure: tab.structure,
        specs: tab.specs,
        opts: tabModelOptions(tab),
        data: tab.data!,
        settings: { ...tab.fit },
      },
      () => {},
    );
    const stored = getProject().tabs[0];
    expect(stored.result?.values).toEqual(app.result.values);
    expect(stored.result?.start.rs).toBe(1);
    expect(stored.specs.rs.value).toBe(app.result.values.rs);
    const f = await call("get_fit_result");
    expect((f.result as { chi2: number }).chi2).toBe(app.result.chi2);
  });

  test("voxel edits go through the editor, can be undone and validate first", async () => {
    const p = getProject();
    const target = p.tabs[1];
    const before = target.structure;
    const bad = await call("update_voxels", {
      tab: target.id,
      cells: [{ x: 99, y: 0, type: "void" }],
    });
    expect(bad).toMatchObject({ ok: false, kind: "input" });
    expect(findTab(getProject(), target.id).structure).toBe(before);
    const r = await call("update_voxels", {
      tab: target.id,
      rect: { x0: 0, y0: 0, x1: 8, y1: 0, type: "bulk" },
      cells: [{ x: 4, y: 0, type: "void" }],
    });
    expect(r.ok).toBe(true);
    // The tab was opened, the cell is void and the rule put boundaries around it.
    expect(getProject().active).toBe(target.id);
    const after = findTab(getProject(), target.id).structure;
    expect(after.cells[4]).toBe(2);
    expect(edgesOf(after).h[3]).toBe(1);
    const u = await call("undo_voxels", { tab: target.id });
    expect(u).toMatchObject({ ok: true, undone: true, tab: { id: target.id, index: 2 } });
    expect(findTab(getProject(), target.id).structure).toBe(before);
    const again = await call("undo_voxels", { tab: target.id });
    expect(again).toMatchObject({ ok: true, undone: false });
  });

  test("cracks are drawn through the editor, change the spectrum and can be undone", async () => {
    const tab = getProject().tabs[0];
    const before = tab.structure;
    const lowest = async () => {
      const m = (await call("get_impedance")).model as { re: number[]; im: number[] };
      return Math.hypot(m.re.at(-1)!, m.im.at(-1)!);
    };
    const z0 = await lowest();
    const bad = await call("update_voxels", {
      crack_faces: [{ x: 0, y: 8, side: "down", crack: true }],
    });
    expect(bad).toMatchObject({ ok: false, kind: "input" });
    // A crack across the whole width between rows 3 and 4.
    const faces = Array.from({ length: 9 }, (_, x) => ({ x, y: 3, side: "down", crack: true }));
    const r = await call("update_voxels", { crack_faces: faces });
    expect(r).toMatchObject({
      ok: true,
      changedCells: 0,
      changedFaces: 0,
      changedCracks: 9,
      cracks: { faces: 9, perpendicular: 9, parallel: 0, projectedBlocking: 1 },
    });
    const after = findTab(getProject(), tab.id).structure;
    expect(after.cracks?.v.reduce((n, v) => n + v, 0)).toBe(9);
    // The grain boundaries are untouched.
    expect(edgesOf(after)).toEqual(edgesOf(before));
    const st = (await call("get_active_tab", { include_structure: true })).structure as {
      crackFaces: string;
    };
    expect(st.crackFaces.split("").filter((c) => c === "1")).toHaveLength(9);
    // An empty crack across the cell adds a small capacitance in series: |Z| rises at 0.1 Hz.
    expect(await lowest()).toBeGreaterThan(z0 * 2);
    const u = await call("undo_voxels");
    expect(u).toMatchObject({ ok: true, undone: true });
    expect(findTab(getProject(), tab.id).structure).toBe(before);
  });

  test("crack properties are validated, previous values returned and the fit cleared", async () => {
    const id = getProject().tabs[0].id;
    updateTab(id, { result: { chi2: 1 } as never });
    const bad = await call("set_crack_properties", { eps: 0 });
    expect(bad).toMatchObject({ ok: false, kind: "input" });
    expect(getProject().tabs[0].result).not.toBeNull();
    const r = await call("set_crack_properties", { width: 5e-9, sigma: 1e-6 });
    expect(r).toMatchObject({
      ok: true,
      previous: { width: 1e-6, eps: 1, sigma: 0 },
      current: { width: 5e-9, eps: 1, sigma: 1e-6 },
    });
    const tab = getProject().tabs[0];
    expect(tab.crack).toEqual({ width: 5e-9, eps: 1, sigma: 1e-6 });
    expect(tab.result).toBeNull();
    const s = await call("get_active_tab");
    expect((s.tab as { model: { cracks: unknown } }).model.cracks).toBeNull();
  });

  test("electrode interface layers: validated, contacts enabled, partial updates", async () => {
    const id = getProject().tabs[0].id;
    updateTab(id, { result: { chi2: 1 } as never, electrodes: undefined });
    for (const bad of [
      { side: "left", charge_transfer: { r: 1, c: 0 } },
      { side: "top", charge_transfer: { r: 0, c: 0 } },
      { side: "top", interphase: { thickness: 1e-8, sigma: -1, eps: 1 } },
      { side: "top" },
    ])
      expect(await call("set_electrode_interface", bad)).toMatchObject({
        ok: false,
        kind: "input",
      });
    expect(getProject().tabs[0].electrodes).toBeUndefined();
    const z0 = (await call("get_impedance")).metrics as { rTotal: number };
    const r = await call("set_electrode_interface", {
      side: "both",
      charge_transfer: { r: 1e-4, c: 0.1 },
    });
    expect(r).toMatchObject({
      ok: true,
      enabledContactModel: true,
      previous: { top: null, bottom: null },
      current: { top: { charge_transfer: { r: 1e-4, c: 0.1 }, interphase: null } },
    });
    let tab = getProject().tabs[0];
    expect(tab.result).toBeNull();
    expect(tab.electrodes?.top.mask.every((v) => v === 1)).toBe(true);
    // r_ct on every patch of both electrodes adds at least 2·r_ct/A at DC (equal
    // patch currents); this grid has voids at the electrodes, so it adds more.
    const m = (await call("get_impedance")).metrics as { rTotal: number; rInterface: number };
    expect(m.rInterface).toBeGreaterThanOrEqual(((2 * 1e-4) / tab.specs.area.value) * (1 - 1e-9));
    expect(m.rTotal - m.rInterface).toBeCloseTo(z0.rTotal, 6);
    // Omitted settings stay; null switches one off on the given side only.
    await call("set_electrode_interface", {
      side: "top",
      interphase: { thickness: 1e-8, sigma: 1e-4, eps: 10 },
      charge_transfer: null,
    });
    tab = getProject().tabs[0];
    expect(tab.electrodes?.top).toMatchObject({ interphase: { thickness: 1e-8 } });
    expect(tab.electrodes?.top.chargeTransfer).toBeUndefined();
    expect(tab.electrodes?.bottom.chargeTransfer).toEqual({ r: 1e-4, c: 0.1 });
  });

  test("errors are values, never exceptions", async () => {
    setProject({ ...getProject(), tabs: getProject().tabs.map((t) => ({ ...t, data: null })) });
    await expect(call("run_fit")).resolves.toMatchObject({ ok: false, kind: "input" });
    await expect(call("get_active_tab", { tab: "nope" })).resolves.toMatchObject({ ok: false });
    const aborted = AbortSignal.abort();
    await expect(tools.get_project_state.execute({}, { signal: aborted })).resolves.toEqual({
      ok: false,
      error: "cancelled",
    });
  });
});

describe("async mutation guards", () => {
  for (const name of ["update_voxels", "undo_voxels", "redo_voxels"]) {
    test(`${name} does not mutate after cancellation while opening the editor`, async () => {
      let release!: (h: EditorHandle) => void;
      const editor = editorStub();
      const tool = createTools({
        ...deps,
        editor: (id, ready) =>
          ready
            ? editor(id, ready)
            : new Promise((r) => {
                release = r;
              }),
      }).find((t) => t.name === name)!;
      const controller = new AbortController();
      const before = getProject();
      const pending = tool.execute(
        { cells: [{ x: 0, y: 0, type: "void" }] },
        { signal: controller.signal },
      );
      controller.abort();
      const handle = await editor(before.active);
      const commit = vi.spyOn(handle, "commit");
      const undo = vi.spyOn(handle, "undo");
      const redo = vi.spyOn(handle, "redo");
      release(handle);
      expect(await pending).toMatchObject({ ok: false, error: "cancelled" });
      expect(commit).not.toHaveBeenCalled();
      expect(undo).not.toHaveBeenCalled();
      expect(redo).not.toHaveBeenCalled();
      expect(getProject()).toBe(before);
    });
  }

  test("a grid replaced while opening the editor is not overwritten", async () => {
    let release!: (h: EditorHandle) => void;
    const tool = createTools({
      ...deps,
      editor: () =>
        new Promise((r) => {
          release = r;
        }),
    }).find((t) => t.name === "update_voxels")!;
    const tab = getProject().tabs[0];
    const pending = tool.execute({ cells: [{ x: 8, y: 8, type: "void" }] });
    const replacement = generateGrains({
      nx: 3,
      ny: 3,
      grain: 3,
      seed: 10,
      gbLines: true,
      voidFraction: 0,
      voidCluster: 2,
    });
    updateTab(tab.id, { structure: replacement });
    const handle = await editorStub()(tab.id);
    const commit = vi.spyOn(handle, "commit");
    release(handle);
    expect(await pending).toMatchObject({ ok: false });
    expect(commit).not.toHaveBeenCalled();
    expect(findTab(getProject(), tab.id).structure).toBe(replacement);
  });

  test("a cancelled completed fit cannot update the store", async () => {
    const tab = getProject().tabs[0];
    const done = runFit(
      {
        type: "fit",
        structure: tab.structure,
        specs: tab.specs,
        opts: tabModelOptions(tab),
        data: tab.data!,
        settings: { ...tab.fit },
      },
      () => {},
    );
    let release!: (value: typeof done) => void;
    const cancel = vi.fn();
    const tool = createTools({
      ...deps,
      fit: () => ({
        promise: new Promise((r) => {
          release = r;
        }),
        cancel,
      }),
    }).find((t) => t.name === "run_fit")!;
    const controller = new AbortController();
    const before = getProject();
    const pending = tool.execute({}, { signal: controller.signal });
    release(done);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: "cancelled" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(getProject()).toBe(before);
  });

  test("a stale fit with the same chi2 as an existing result reports applied false", async () => {
    const tab = getProject().tabs[0];
    const done = runFit(
      {
        type: "fit",
        structure: tab.structure,
        specs: tab.specs,
        opts: tabModelOptions(tab),
        data: tab.data!,
        settings: { ...tab.fit },
      },
      () => {},
    );
    let release!: (value: typeof done) => void;
    const tool = createTools({
      ...deps,
      fit: () => ({
        promise: new Promise((r) => {
          release = r;
        }),
        cancel: () => {},
      }),
    }).find((t) => t.name === "run_fit")!;
    const pending = tool.execute({});
    updateTab(tab.id, { specs: { ...tab.specs } });
    updateTab(tab.id, {
      result: {
        ...done.result,
        start: specValues(tab.specs),
        metrics: done.metrics,
        at: "existing",
      },
    });
    release(done);
    expect(await pending).toMatchObject({ ok: true, applied: false });
    expect(findTab(getProject(), tab.id).result?.at).toBe("existing");
  });
});
