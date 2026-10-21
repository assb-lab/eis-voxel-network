import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { PARAM_KEYS } from "@eis/core";
import {
  deserialize,
  getProject,
  newProject,
  serialize,
  setProject,
  updateTab,
  type StoredFit,
} from "./project.ts";

function fixture() {
  const p = newProject();
  const t = p.tabs[0];
  const values = Object.fromEntries(
    PARAM_KEYS.map((k) => [k, t.specs[k].value]),
  ) as StoredFit["values"];
  t.result = {
    values,
    start: { ...values },
    stdErr: { sigmaBulk: 0.001, sigmaGb: NaN },
    chi2: 0.01,
    iterations: 3,
    converged: true,
    points: 20,
    metrics: null,
    at: "2026-10-21T00:00:00Z",
  };
  return p;
}
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
describe("project validation and fit provenance", () => {
  test("round trips a project including unavailable standard errors", () => {
    const p = fixture();
    const loaded = deserialize(serialize(p));
    expect(loaded.tabs[0].structure.cells).toEqual(p.tabs[0].structure.cells);
    expect(loaded.tabs[0].fit.fMax).toBe(Infinity);
    expect(loaded.tabs[0].result?.stdErr.sigmaGb).toBeNaN();
    expect(loaded.tabs[0].result?.chi2).toBe(0.01);
  });
  test("round trips fit diagnostics and drops malformed ones", () => {
    const p = fixture();
    p.tabs[0].result!.identifiability = {
      condition: Infinity,
      degenerate: [["delta", "sigmaGb", "epsGb"]],
    };
    p.tabs[0].result!.gbAreal = {
      rGbA: { value: 1e-4, err: 2e-6 },
      cGbA: { value: 0.13, err: NaN },
    };
    const r = deserialize(serialize(p)).tabs[0].result!;
    expect(r.identifiability).toEqual({
      condition: Infinity,
      degenerate: [["delta", "sigmaGb", "epsGb"]],
    });
    expect(r.gbAreal?.rGbA).toEqual({ value: 1e-4, err: 2e-6 });
    expect(r.gbAreal?.cGbA.err).toBeNaN();

    const bad = JSON.parse(serialize(p));
    bad.tabs[0].result.identifiability.degenerate = [["nope"]];
    bad.tabs[0].result.gbAreal.rGbA.value = "x";
    const r2 = deserialize(JSON.stringify(bad)).tabs[0].result!;
    expect(r2.identifiability).toBeUndefined();
    expect(r2.gbAreal).toBeUndefined();
    expect(r2.chi2).toBe(0.01);
  });
  test.each([
    "dimensions",
    "cells",
    "spectrum",
    "duplicate id",
    "reserved id",
    "invalid data type",
    "result",
    "version",
    "parameter",
  ])("rejects malformed %s before it enters the store", (kind) => {
    const raw = JSON.parse(serialize(fixture()));
    const t = raw.tabs[0];
    if (kind === "dimensions") t.structure.nx = 1e9;
    if (kind === "cells") t.structure.cells = "021x";
    if (kind === "spectrum")
      t.data = { freq: [1, 2, 3], re: [1], im: [-1, -2, -3], fileName: "bad.csv" };
    if (kind === "duplicate id") raw.tabs.push(t);
    if (kind === "reserved id") t.id = "summary";
    if (kind === "invalid data type") t.data = false;
    if (kind === "result") t.result.chi2 = null;
    if (kind === "version") raw.version = 99;
    if (kind === "parameter") t.specs.area.value = "1e-4";
    expect(() => deserialize(JSON.stringify(raw))).toThrow();
  });
  test.each(["specs", "structure", "autoGb", "cellsPerParticle", "useCpe", "data", "fit"])(
    "invalidates a fit when %s changes",
    (kind) => {
      vi.useFakeTimers();
      const p = fixture();
      setProject(p);
      const t = p.tabs[0];
      const patch = {
        specs: { specs: structuredClone(t.specs) },
        structure: { structure: { ...t.structure, cells: Uint8Array.from(t.structure.cells) } },
        autoGb: { autoGb: !t.autoGb },
        cellsPerParticle: { cellsPerParticle: 4 },
        useCpe: { useCpe: false },
        data: { data: { freq: [3, 2, 1], re: [1, 1, 1], im: [-1, -1, -1], fileName: "new.csv" } },
        fit: { fit: { ...t.fit, weighting: "unit" as const } },
      }[kind]!;
      updateTab(t.id, patch);
      expect(getProject().tabs[0].result).toBeNull();
    },
  );
  test("preserves fits on display edits and stores newly completed fits", () => {
    vi.useFakeTimers();
    const p = fixture();
    setProject(p);
    const t = p.tabs[0];
    updateTab(t.id, { pressure: 200, label: 'A "quoted", label', drtLambda: 0.1 });
    expect(getProject().tabs[0].result).toBe(t.result);
    updateTab(t.id, { specs: structuredClone(t.specs), result: t.result });
    expect(getProject().tabs[0].result).toBe(t.result);
  });
});

describe("UI-accepted values round-trip", () => {
  test("validators agree with the input constraints", async () => {
    const { validFitSettings, validSpec } = await import("./project.ts");
    const p = newProject();
    const tab = p.tabs[0];
    expect(validSpec("sigmaBulk", { ...tab.specs.sigmaBulk, value: -1 })).toBe(false);
    expect(validSpec("epsBulk", { ...tab.specs.epsBulk, value: 0 })).toBe(false);
    expect(validSpec("rs", { ...tab.specs.rs, value: 0 })).toBe(true);
    expect(validFitSettings({ ...tab.fit, maxIterations: 2.5 })).toBe(false);
    expect(validFitSettings({ ...tab.fit, fMin: 10, fMax: 10 })).toBe(true);
    // A bound edit that drags the other bound along stays loadable.
    tab.specs.epsBulk = {
      ...tab.specs.epsBulk,
      min: 1e6,
      max: Math.max(tab.specs.epsBulk.max, 1e6),
    };
    tab.fit = { ...tab.fit, fMin: 1e3, fMax: Math.max(tab.fit.fMax, 1e3) };
    expect(() => deserialize(serialize(p))).not.toThrow();
  });
});
