import {
  PARAM_KEYS,
  combineCounterfactuals,
  counterfactualCases,
  fitGlobal,
  generateGrains,
  logFrequencies,
  simulate,
  specValues,
  type Scenario,
} from "@eis/core";
import {
  defaultModes,
  deserialize,
  globalTab,
  newProject,
  newTab,
  serialize,
  tabModelOptions,
  tabModelParams,
  type Project,
} from "@eis/project";
import { describe, expect, test } from "vite-plus/test";
// The app's own computations (same functions the web worker runs).
import {
  TaskCache,
  runFit,
  runSimulate,
  runTask,
} from "../../../apps/website/src/worker/compute.ts";
import { main } from "../src/main.ts";
import type { Io } from "../src/commands.ts";

/** Three pressures of a loading series with synthetic data (truth: the default specs). */
function fixture(): Project {
  const p = newProject();
  const proc = p.processes[0];
  p.tabs = [50, 100, 200].map((P, i) => {
    const t = i === 0 ? p.tabs[0] : newTab(P, "llzo", proc.id);
    t.pressure = P;
    t.structure = generateGrains({
      nx: 9,
      ny: 9,
      grain: 3,
      gbLines: true,
      voidFraction: 0.15 - 0.05 * i,
      voidCluster: 2,
      seed: 3 + i,
    });
    const truth = { ...specValues(t.specs), rs: 2 + i, cpeQ: 1e-6 * (1 + i) };
    const f = Array.from(logFrequencies(7e6, 0.1, 5));
    const z = simulate(t.structure, tabModelParams(t, truth), f);
    t.data = { freq: f, re: Array.from(z.re), im: Array.from(z.im), fileName: `p${P}.csv` };
    // Start the fits away from the truth.
    t.specs.sigmaGb = { ...t.specs.sigmaGb, value: t.specs.sigmaGb.value * 3 };
    t.specs.rs = { ...t.specs.rs, value: 1 };
    return t;
  });
  p.active = p.tabs[0].id;
  return p;
}

/** In-memory files and streams. */
function memory(files: Record<string, string>, stdin = "") {
  const out = { stdout: "", stderr: "", files };
  const io: Io = {
    readText: async (path) => {
      if (!(path in files)) throw new Error(`ENOENT: ${path}`);
      return files[path];
    },
    writeText: async (path, text) => void (files[path] = text),
    readStdin: async () => stdin,
    stdout: (t) => void (out.stdout += t),
    stderr: (t) => void (out.stderr += t),
    resolve: (path) => (path.startsWith("/") ? path : `/work/${path}`),
    now: () => new Date("2026-10-21T00:00:00Z"),
  };
  return { io, out };
}

async function run(args: string[], files: Record<string, string>, stdin = "") {
  const { io, out } = memory(files, stdin);
  const code = await main(args, io);
  return { code, ...out };
}

const project = fixture();
const text = serialize(project);

describe("the CLI computes exactly what the app computes", () => {
  test("simulate: whole-cell and sample spectra, metrics", async () => {
    const tab = project.tabs[1];
    const r = await run(["simulate", "p.json", "--tab", "2", "--format", "json"], {
      "p.json": text,
    });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    const app = runSimulate({
      type: "simulate",
      structure: tab.structure,
      params: tabModelParams(tab),
      freq: tab.data!.freq,
      measured: null,
      lambda: tab.drtLambda,
      currentAt: null,
    });
    expect(out.spectrum.re).toEqual(app.model.re);
    expect(out.spectrum.im).toEqual(app.model.im);
    expect(out.metrics.rTotal).toBe(app.metrics.rTotal);
    expect(out.meta.tab.id).toBe(tab.id);
  });

  test("drt of measured data in sample mode", async () => {
    const tab = project.tabs[0];
    const r = await run(["drt", "p.json", "--mode", "sample", "-f", "json"], { "p.json": text });
    const app = runSimulate({
      type: "simulate",
      structure: tab.structure,
      params: tabModelParams(tab),
      freq: tab.data!.freq,
      measured: tab.data,
      lambda: tab.drtLambda,
      currentAt: null,
      drtMode: "sample",
    });
    expect(JSON.parse(r.stdout).drt.gamma).toEqual(Array.from(app.drtMeasured!.gamma));
  });

  test("fit: same result as the app's fit, and --write stores it", async () => {
    const tab = project.tabs[0];
    const files = { "p.json": text };
    const r = await run(["fit", "p.json", "--write", "fitted.json"], files);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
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
    expect(out.result.values).toEqual(app.result.values);
    expect(out.result.chi2).toBe(app.result.chi2);
    expect(out.metrics.rTotal).toBe(app.metrics.rTotal);
    expect(out.result.values.rs).toBeCloseTo(2, 4);
    // The written project loads in the app with the fitted values and result.
    const saved = deserialize(files["fitted.json" as "p.json"]);
    expect(saved.tabs[0].specs.sigmaGb.value).toBe(app.result.values.sigmaGb);
    expect(saved.tabs[0].result?.chi2).toBe(app.result.chi2);
    expect(saved.tabs[0].result?.start.sigmaGb).toBe(tab.specs.sigmaGb.value);
    // The input is untouched.
    expect(files["p.json"]).toBe(text);
  });

  test("counterfactual: the same DC resistances as the app's worker tasks", async () => {
    const p = fixture();
    const tab = p.tabs[1];
    const side = (mask: number[]) => ({ mask, gap: 1e-7, eps: 1 });
    tab.electrodes = {
      top: {
        ...side(Array.from({ length: 9 }, (_, x) => (x < 3 ? 0 : 1))),
        interphase: { thickness: 1e-8, sigma: 1e-6, eps: 10 },
      },
      bottom: { ...side(Array(9).fill(1)), chargeTransfer: { r: 1e-4, c: 0.1 } },
    };
    const files = { "p.json": serialize(p) };
    const r = await run(["counterfactual", "p.json", "--tab", "2"], files);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout).result;
    const { mechanisms, cases } = counterfactualCases(tab.structure, tabModelParams(tab));
    const cache = new TaskCache();
    const app = combineCounterfactuals(
      mechanisms,
      cases.map(
        (c, i) =>
          runTask(
            { type: "dc", key: i, structure: c.structure, params: c.params, idealGb: c.idealGb },
            cache,
          ) as number,
      ),
    );
    expect(out.mechanisms).toEqual(["gb", "contact", "interphase", "chargeTransfer"]);
    expect(out.rTotal).toBe(app.rTotal);
    expect(out.interaction).toBe(app.interaction);
    expect(out.shares.map((x: { shapley: number }) => x.shapley)).toEqual(
      app.mechanisms.map((m) => app.shares[m]!.shapley),
    );
    expect(out.subsets).toHaveLength(16);
    expect(out.subsets[15].present).toEqual(out.mechanisms);
    const csv = await run(["counterfactual", "p.json", "-t", "2", "-f", "csv", "--plain"], files);
    const rows = csv.stdout.trim().split("\n");
    expect(rows[0]).toBe("mechanism,removeOne_Ohm,alone_Ohm,shapley_Ohm,min_Ohm,max_Ohm");
    expect(rows.slice(1).map((l) => l.split(",")[0])).toEqual(out.mechanisms);
  });

  test("scenarios: the same matched scenarios and sample spectra as the app's worker", async () => {
    const tab = project.tabs[1];
    const files = { "p.json": text };
    const args = ["scenarios", "p.json", "-t", "2", "--increase", "40", "--seed", "3"];
    const r = await run(
      [...args, "--spectra", "--fmin", "1", "--fmax", "1e6", "--per-decade", "2"],
      files,
    );
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    const cache = new TaskCache();
    const options = { increase: 0.4, seed: 3, voidClusters: 3, crackDepth: 0.5 };
    expect(out.settings.scenario).toEqual(options);
    const app = runTask(
      { type: "scenarios", key: 0, structure: tab.structure, params: tabModelParams(tab), options },
      cache,
    ) as Scenario[];
    expect(out.result.scenarios.map((x: { id: string }) => x.id)).toEqual(app.map((s) => s.id));
    expect(out.result.scenarios.map((x: { r: number }) => x.r)).toEqual(app.map((s) => s.r));
    expect(out.result.target).toBeCloseTo(0.4 * out.result.rReference, 9);
    const freq = out.settings.frequencies;
    expect(freq).toHaveLength(13);
    app.forEach((sc, i) => {
      const z = runTask(
        {
          type: "spectrum",
          key: 100 + i,
          structure: sc.structure,
          params: sc.params,
          freq,
          sampleOnly: true,
        },
        cache,
      ) as { re: number[]; im: number[] };
      const got = out.result.scenarios[i];
      expect(got.lostColumns).toHaveLength(sc.gapColumns);
      expect(got.crack?.columns.length ?? 0).toBe(sc.crackFaces);
      for (let k = 0; k < freq.length; k++) {
        expect(got.spectrum.re[k]).toBeCloseTo(z.re[k], 6);
        expect(got.spectrum.im[k]).toBeCloseTo(z.im[k], 6);
      }
    });
    expect(out.result.scenarios[5].crack.row).toBe(4);
    const csv = await run([...args, "-f", "csv", "--plain"], files);
    const rows = csv.stdout.trim().split("\n");
    expect(rows[0]).toBe(
      "scenario,R_Ohm,deltaR_Ohm,target_Ohm,gapColumns,crackFaces,interphaseRA_Ohm_m2",
    );
    expect(rows).toHaveLength(7);
    const bad = await run(["scenarios", "p.json", "--depth", "150"], files);
    expect(bad.code).toBe(2);
  });

  test("fit-global: the app's defaults and tab mapping", async () => {
    const r = await run(["fit-global", "p.json", "--max-iter", "40"], { "p.json": text });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    const modes = Object.fromEntries(
      Object.entries(defaultModes(true)).filter(([, m]) => m !== "fixed"),
    );
    const app = fitGlobal(project.tabs.map(globalTab), modes, 40);
    expect(out.tabs.map((t: { values: unknown }) => t.values)).toEqual(app.values);
    expect(out.shared.sigmaGb.value).toBeCloseTo(project.tabs[0].specs.sigmaGb.value / 3, 10);
    expect(out.tabs.map((t: { values: { rs: number } }) => Math.round(t.values.rs))).toEqual([
      2, 3, 4,
    ]);
  });
});

describe("command-line behaviour", () => {
  test("inspect lists every tab; stdin input", async () => {
    const r = await run(["inspect", "-"], {}, text);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.project.tabs.map((t: { pressureMPa: number }) => t.pressureMPa)).toEqual([
      50, 100, 200,
    ]);
    expect(out.project.tabs[0].data.points).toBe(project.tabs[0].data!.freq.length);
  });

  test("tab selection by id, position and pressure", async () => {
    const files = { "p.json": text };
    for (const spec of [project.tabs[2].id, "3", "200", "200MPa"]) {
      const r = await run(["simulate", "p.json", "-t", spec, "-f", "json"], files);
      expect(JSON.parse(r.stdout).meta.tab.id).toBe(project.tabs[2].id);
    }
    const bad = await run(["simulate", "p.json", "-t", "7"], files);
    expect(bad.code).toBe(2);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain("No tab");
  });

  test("CSV with metadata comments, --plain and output files", async () => {
    const files: Record<string, string> = { "p.json": text };
    const r = await run(
      ["sweep", "p.json", "--param", "sigmaGb", "--min", "1e-6", "--max", "1e-4", "--steps", "3"],
      files,
    );
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^# tool: eis-voxel/);
    const plain = await run(
      [
        "sweep",
        "p.json",
        "--param",
        "sigmaGb",
        "--min",
        "1e-6",
        "--max",
        "1e-4",
        "--steps",
        "3",
        "--plain",
        "-o",
        "s.csv",
      ],
      files,
    );
    expect(plain.stdout).toBe("");
    const rows = files["s.csv"].trim().split("\n");
    expect(rows[0]).toMatch(/^sigmaGb,rTotal_Ohm/);
    expect(rows.slice(1).map((l) => Number(l.split(",")[0]))).toEqual([1e-6, 1e-5, 1e-4]);
    // A .json output file picks JSON.
    await run(["rve", "p.json", "-o", "r.json"], files);
    expect(JSON.parse(files["r.json"]).result.windows).toHaveLength(5);
  });

  test("never overwrites the input without --force; usage and input errors", async () => {
    const files = { "/work/p.json": text };
    const w = await run(["fit", "/work/p.json", "--write", "p.json"], files);
    expect(w.code).toBe(2);
    expect(w.stderr).toContain("--force");
    expect(files["/work/p.json"]).toBe(text);
    expect((await run(["simulate"], files)).code).toBe(2);
    expect((await run(["nope", "/work/p.json"], files)).code).toBe(2);
    expect((await run(["simulate", "/work/p.json", "--bogus"], files)).code).toBe(2);
    expect(
      (await run(["sweep", "/work/p.json", "--param", "x", "--min", "1", "--max", "2"], files))
        .code,
    ).toBe(2);
    const bad = await run(["inspect", "-"], {}, "{}");
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("Not a project file");
  });

  test("non-finite numbers are null in JSON", async () => {
    const p = fixture();
    // A void row across the grid: no DC path, R_total = ∞.
    const t = p.tabs[0];
    for (let x = 0; x < t.structure.nx; x++) t.structure.cells[4 * t.structure.nx + x] = 2;
    const r = await run(["simulate", "p.json", "-f", "json"], { "p.json": serialize(p) });
    expect(JSON.parse(r.stdout).metrics.rTotal).toBeNull();
    expect(PARAM_KEYS).toContain("sigmaGb");
  });
});

describe("review regressions", () => {
  test.each([
    ["fit", "--format", "csv"],
    ["inspect", "--format", "nonsense"],
    ["simulate", "--max-iter", "1"],
    ["fit", "--shared", "sigmaGb"],
    ["drt", "--source", "data", "--fmin", "10"],
    ["sweep", "--param", "sigmaGb,rs", "--min", "1e-6", "--max", "1e-4"],
    ["constructor"],
  ])("rejects ignored or unsupported options: %j", async (...args) => {
    const [cmd, ...opts] = args;
    const r = await run([cmd, "p.json", ...opts], { "p.json": text });
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
  });
  test("result and fitted project cannot overwrite each other even with force", async () => {
    const files = { "p.json": text };
    const r = await run(
      ["fit", "p.json", "--output", "same.json", "--write", "same.json", "--force"],
      files,
    );
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("different");
    expect(Object.keys(files)).toEqual(["p.json"]);
  });
  test("global fit exposes per-tab GB areal quantities when delta is individual", async () => {
    const p = fixture();
    p.tabs = p.tabs.slice(0, 2);
    const r = await run(
      [
        "fit-global",
        "p.json",
        "--shared",
        "sigmaGb,epsGb",
        "--individual",
        "delta",
        "--max-iter",
        "1",
      ],
      { "p.json": serialize(p) },
    );
    const app = fitGlobal(
      p.tabs.map(globalTab),
      { sigmaGb: "shared", epsGb: "shared", delta: "individual" },
      1,
    );
    const out = JSON.parse(r.stdout);
    expect(out.tabs.map((t: { gbAreal: unknown }) => t.gbAreal)).toEqual(
      app.gbArealByTab!.map((v) => JSON.parse(JSON.stringify(v))),
    );
  });
  test("CSV spectra retain model parameters and options for reproducibility", async () => {
    const r = await run(["simulate", "p.json"], { "p.json": text });
    expect(r.stdout).toContain("# params:");
    expect(r.stdout).toContain("# options:");
  });
});

test("generated frequency sweeps respect the project point limit", async () => {
  const r = await run(["simulate", "p.json", "--fmin", "1e-300", "--fmax", "1e300"], {
    "p.json": text,
  });
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("2048");
});
