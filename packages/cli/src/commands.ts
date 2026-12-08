import {
  PARAM_KEYS,
  computeDrt,
  counterfactuals,
  degradationScenarios,
  fitGlobal,
  fitImpedance,
  logFrequencies,
  macroscopic,
  rveCheck,
  scenarioLayout,
  seriesImpedance,
  simulate,
  specValues,
  toModelParams,
  type FitProgress,
  type GlobalFitProgress,
  type ModelParams,
  type ParamKey,
  type ParamMode,
  type Spectrum,
} from "@eis/core";
import {
  MAX_SPECTRUM_POINTS,
  defaultModes,
  findTab,
  fittedTabPatch,
  summarizeProject,
  deserialize,
  globalTab,
  individualSsr,
  serialize,
  tabFrequencies,
  tabModelOptions,
  tabModelParams,
  tabTitle,
  type PressureTab,
  type Project,
} from "@eis/project";
import pkg from "../package.json" with { type: "json" };
import { toCsv, toJson } from "./format.ts";

/** Wrong use of the command line (exit code 2) as opposed to a failed computation (1). */
export class UsageError extends Error {}

export const VERSION: string = pkg.version;

export interface Io {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  readStdin(): Promise<string>;
  stdout(text: string): void;
  stderr(text: string): void;
  /** Absolute form of a path, to refuse overwriting the input. */
  resolve(path: string): string;
  /** Filesystem identity, including symlinks and hard links (CLI adapter). */
  sameFile?(a: string, b: string): Promise<boolean>;
  now(): Date;
}

export interface Options {
  tab?: string;
  tabs?: string;
  output?: string;
  format?: string;
  plain?: boolean;
  progress?: boolean;
  fmin?: string;
  fmax?: string;
  "per-decade"?: string;
  source?: string;
  mode?: string;
  lambda?: string;
  "max-iter"?: string;
  write?: string;
  force?: boolean;
  shared?: string;
  individual?: string;
  param?: string;
  min?: string;
  max?: string;
  steps?: string;
  scale?: string;
  spectra?: boolean;
  increase?: string;
  seed?: string;
  clusters?: string;
  depth?: string;
}

interface Context {
  io: Io;
  command: string;
  input: string;
  project: Project;
  opts: Options;
}

const UNITS =
  "SI: f Hz, Z Ohm, C F, sigma S/m, lengths m, eps relative; non-finite numbers are null";

// ---------- Input ----------

export async function loadProject(io: Io, path: string): Promise<Project> {
  const text = path === "-" ? await io.readStdin() : await io.readText(path);
  try {
    return deserialize(text);
  } catch (err) {
    throw new Error(`${path === "-" ? "stdin" : path}: ${(err as Error).message}`, { cause: err });
  }
}

/** Tab by id, 1-based position or unique pressure (see findTab); default: the active tab. */
export function selectTab(p: Project, spec: string | undefined): PressureTab {
  try {
    return findTab(p, spec);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
}

function num(opts: Options, key: keyof Options, fallback?: number): number | undefined {
  const raw = opts[key];
  if (raw === undefined) return fallback;
  const v = Number(raw);
  if (typeof raw !== "string" || !raw.trim() || !Number.isFinite(v))
    throw new UsageError(`--${key} must be a number (got "${String(raw)}")`);
  return v;
}

function int(opts: Options, key: keyof Options, fallback: number, lo: number, hi: number): number {
  const v = num(opts, key, fallback)!;
  if (!Number.isInteger(v) || v < lo || v > hi)
    throw new UsageError(`--${key} must be an integer in [${lo}, ${hi}]`);
  return v;
}

function keyList(raw: string | undefined, flag: string): ParamKey[] {
  if (!raw) return [];
  const keys = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const k of keys)
    if (!(PARAM_KEYS as readonly string[]).includes(k))
      throw new UsageError(`--${flag}: unknown parameter "${k}" (${PARAM_KEYS.join(", ")})`);
  return keys as ParamKey[];
}

/** Frequencies: the tab's measured ones unless a sweep is given with --fmin/--fmax/--per-decade. */
function frequencies(tab: PressureTab, opts: Options): { freq: number[]; source: string } {
  if (opts.fmin === undefined && opts.fmax === undefined && opts["per-decade"] === undefined)
    return { freq: tabFrequencies(tab), source: tab.data ? "measured" : "default" };
  const fmin = num(opts, "fmin", 0.1)!;
  const fmax = num(opts, "fmax", 1e7)!;
  const per = int(opts, "per-decade", 8, 1, 100);
  if (!(fmin > 0) || !(fmax > fmin)) throw new UsageError("Need 0 < --fmin < --fmax");
  const points = Math.max(2, Math.round(Math.log10(fmax / fmin) * per) + 1);
  if (!Number.isFinite(points) || points > MAX_SPECTRUM_POINTS)
    throw new UsageError(
      `Frequency sweep exceeds ${MAX_SPECTRUM_POINTS} points; narrow the range or reduce --per-decade`,
    );
  return { freq: Array.from(logFrequencies(fmax, fmin, per)), source: "sweep" };
}

// ---------- Output ----------

function meta(ctx: Context, tab?: PressureTab) {
  const index = tab ? ctx.project.tabs.indexOf(tab) : -1;
  const process = tab && ctx.project.processes.find((p) => p.id === tab.processId);
  return {
    tool: "eis-voxel",
    version: VERSION,
    command: ctx.command,
    input: ctx.input,
    ...(tab
      ? {
          tab: {
            id: tab.id,
            index: index + 1,
            process: process ? { id: process.id, kind: process.kind, cycle: process.cycle } : null,
            pressureMPa: tab.pressure,
            label: tab.label,
          },
        }
      : {}),
    units: UNITS,
    createdAt: ctx.io.now().toISOString(),
  };
}

function formatOf(ctx: Context, fallback: "json" | "csv"): "json" | "csv" {
  const f =
    ctx.opts.format ??
    (ctx.opts.output?.match(/\.(json|csv)$/i)?.[1].toLowerCase() as "json" | "csv" | undefined);
  if (f === undefined) return fallback;
  if (f !== "json" && f !== "csv")
    throw new UsageError(`--format must be json or csv (got "${f}")`);
  return f;
}

async function emit(ctx: Context, text: string): Promise<void> {
  if (ctx.opts.output) {
    await guardInput(ctx, ctx.opts.output, "--output");
    await ctx.io.writeText(ctx.opts.output, text);
    ctx.io.stderr(`wrote ${ctx.opts.output}\n`);
  } else ctx.io.stdout(text);
}

/** Never overwrite the input project unless --force. */
async function sameFile(ctx: Context, a: string, b: string): Promise<boolean> {
  return ctx.io.sameFile ? ctx.io.sameFile(a, b) : ctx.io.resolve(a) === ctx.io.resolve(b);
}

async function guardInput(ctx: Context, path: string, flag: string): Promise<void> {
  if (ctx.input !== "-" && !ctx.opts.force && (await sameFile(ctx, path, ctx.input)))
    throw new UsageError(`${flag} would overwrite the input project; pass --force to allow it`);
}

function progress(ctx: Context) {
  return ctx.opts.progress
    ? (p: FitProgress | GlobalFitProgress) =>
        ctx.io.stderr(`iteration ${p.iteration}: chi2 = ${p.chi2.toExponential(4)}\n`)
    : undefined;
}

function needData(tab: PressureTab): NonNullable<PressureTab["data"]> {
  if (!tab.data) throw new Error(`Tab ${tab.id} (${tabTitle(tab)}) has no measured data`);
  return tab.data;
}

// ---------- Commands ----------

function inspect(ctx: Context) {
  return toJson({ meta: meta(ctx), project: summarizeProject(ctx.project) });
}

/** Whole-cell and sample spectra exactly as the app computes them. */
export function spectraOf(
  tab: PressureTab,
  params: ModelParams,
  freq: number[],
): { model: Spectrum; sample: Spectrum } {
  // The sample is computed directly (subtracting a large CPE would lose small features).
  const sample = simulate(tab.structure, { ...params, rs: 0, cpeQ: 0 }, freq);
  const model: Spectrum = {
    freq: Float64Array.from(freq),
    re: Float64Array.from(sample.re),
    im: Float64Array.from(sample.im),
  };
  freq.forEach((f, i) => {
    const s = seriesImpedance(params, f);
    model.re[i] += s.re;
    model.im[i] += s.im;
  });
  return { model, sample };
}

function simulateCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const params = tabModelParams(tab);
  const { freq, source } = frequencies(tab, ctx.opts);
  const { model, sample } = spectraOf(tab, params, freq);
  const m = meta(ctx, tab);
  if (formatOf(ctx, "csv") === "csv")
    return toCsv(
      ["freq_Hz", "Zre_Ohm", "Zim_Ohm", "Zre_sample_Ohm", "Zim_sample_Ohm"],
      freq.map((f, i) => [f, model.re[i], model.im[i], sample.re[i], sample.im[i]]),
      ctx.opts.plain ? null : { ...m, frequencies: source, params, options: tabModelOptions(tab) },
    );
  return toJson({
    meta: m,
    settings: { frequencies: source, params, options: tabModelOptions(tab) },
    spectrum: { freq, re: model.re, im: model.im, sampleRe: sample.re, sampleIm: sample.im },
    metrics: macroscopic(tab.structure, params),
  });
}

function drtCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const params = tabModelParams(tab);
  const source = ctx.opts.source ?? (tab.data ? "data" : "model");
  const mode = ctx.opts.mode ?? "cell";
  if (source !== "data" && source !== "model")
    throw new UsageError("--source must be data or model");
  if (mode !== "cell" && mode !== "sample") throw new UsageError("--mode must be cell or sample");
  const lambda = num(ctx.opts, "lambda", tab.drtLambda)!;
  if (!(lambda > 0)) throw new UsageError("--lambda must be positive");
  let freq: number[];
  let re: number[];
  let im: number[];
  if (source === "data") {
    const d = needData(tab);
    freq = [...d.freq];
    re = [...d.re];
    im = [...d.im];
    // Like the app: the sample DRT of measured data subtracts the current Rs + CPE.
    if (mode === "sample")
      freq.forEach((f, i) => {
        const s = seriesImpedance(params, f);
        re[i] -= s.re;
        im[i] -= s.im;
      });
  } else {
    freq = frequencies(tab, ctx.opts).freq;
    const z = spectraOf(tab, params, freq)[mode === "sample" ? "sample" : "model"];
    re = Array.from(z.re);
    im = Array.from(z.im);
  }
  const drt = computeDrt(freq, re, im, { lambda });
  const m = { ...meta(ctx, tab), params, options: tabModelOptions(tab) };
  if (formatOf(ctx, "csv") === "csv")
    return toCsv(
      ["tau_s", "gamma_Ohm"],
      Array.from(drt.tau, (t, i) => [t, drt.gamma[i]]),
      ctx.opts.plain
        ? null
        : { ...m, source, mode, lambda, rInf_Ohm: drt.rInf, cSeries_F: drt.cSeries },
    );
  return toJson({ meta: m, settings: { source, mode, lambda }, drt });
}

async function fitCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const data = needData(tab);
  const settings = {
    ...tab.fit,
    maxIterations: int(ctx.opts, "max-iter", tab.fit.maxIterations, 1, 500),
  };
  const opts = tabModelOptions(tab);
  const start = specValues(tab.specs);
  const result = fitImpedance(tab.structure, tab.specs, opts, data, settings, {
    onProgress: progress(ctx),
  });
  const metrics = macroscopic(tab.structure, toModelParams(result.values, opts));
  if (ctx.opts.write) {
    await guardInput(ctx, ctx.opts.write, "--write");
    const at = ctx.io.now().toISOString();
    const project: Project = {
      ...ctx.project,
      tabs: ctx.project.tabs.map((t) => {
        if (t.id !== tab.id) return t;
        // The same update the app makes when a fit finishes.
        return { ...t, ...fittedTabPatch(t, tab, result, metrics, start, at) };
      }),
    };
    await ctx.io.writeText(ctx.opts.write, serialize(project));
    ctx.io.stderr(`wrote ${ctx.opts.write}\n`);
  }
  return toJson({
    meta: meta(ctx, tab),
    settings: { ...settings, options: opts, free: Object.keys(result.stdErr) },
    start,
    result,
    metrics,
  });
}

async function fitGlobalCmd(ctx: Context) {
  const p = ctx.project;
  const tabs = ctx.opts.tabs
    ? ctx.opts.tabs.split(",").map((s) => selectTab(p, s.trim()))
    : p.tabs.filter((t) => t.data);
  if (new Set(tabs).size !== tabs.length) throw new UsageError("--tabs lists a tab twice");
  if (tabs.length < 2) throw new UsageError("A shared fit needs at least two tabs with data");
  for (const t of tabs) needData(t);
  const shared = keyList(ctx.opts.shared, "shared");
  const individual = keyList(ctx.opts.individual, "individual");
  const overlap = shared.filter((k) => individual.includes(k));
  if (overlap.length) throw new UsageError(`Both shared and individual: ${overlap.join(", ")}`);
  // Explicit lists replace the app's defaults (material shared, electrode per tab).
  const modes: Partial<Record<ParamKey, ParamMode>> = {};
  if (shared.length || individual.length) {
    for (const k of shared) modes[k] = "shared";
    for (const k of individual) modes[k] = "individual";
  } else
    for (const [k, m] of Object.entries(defaultModes(tabs.some((t) => t.useCpe))))
      if (m !== "fixed") modes[k as ParamKey] = m;
  const maxIterations = int(ctx.opts, "max-iter", 100, 1, 500);
  const r = fitGlobal(tabs.map(globalTab), modes, maxIterations, { onProgress: progress(ctx) });
  if (ctx.opts.write) {
    await guardInput(ctx, ctx.opts.write, "--write");
    const project: Project = {
      ...p,
      tabs: p.tabs.map((t) => {
        const i = tabs.indexOf(t);
        if (i < 0) return t;
        const specs = { ...t.specs };
        for (const k of Object.keys(modes) as ParamKey[])
          specs[k] = { ...specs[k], value: r.values[i][k] };
        // As in the app: the old per-tab fit no longer matches the new values.
        return { ...t, specs, result: null };
      }),
    };
    await ctx.io.writeText(ctx.opts.write, serialize(project));
    ctx.io.stderr(`wrote ${ctx.opts.write}\n`);
  }
  const sharedKeys = (Object.keys(modes) as ParamKey[]).filter((k) => modes[k] === "shared");
  return toJson({
    meta: meta(ctx),
    settings: { modes, maxIterations, tabs: tabs.map((t) => t.id) },
    shared: Object.fromEntries(
      sharedKeys.map((k) => [k, { value: r.values[0][k], err: r.stdErr[0][k] ?? null }]),
    ),
    gbAreal: r.gbAreal ?? null,
    chi2: r.chi2,
    totalSsr: r.totalSsr,
    iterations: r.iterations,
    converged: r.converged,
    condition: r.condition,
    degenerate: r.degenerate,
    tabs: tabs.map((t, i) => ({
      id: t.id,
      pressureMPa: t.pressure,
      process: t.processId,
      values: r.values[i],
      stdErr: r.stdErr[i],
      ssr: r.ssr[i],
      ssrOwnFit: individualSsr(t),
      gbAreal: r.gbArealByTab?.[i] ?? null,
    })),
  });
}

function rveCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  // The setting as stored: the check applies it per window where the window allows it.
  const params = toModelParams(specValues(tab.specs), {
    ...tabModelOptions(tab),
    endCorrection: tab.endCorrection,
  });
  return toJson({ meta: meta(ctx, tab), result: rveCheck(tab.structure, params) });
}

function counterfactualCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const params = tabModelParams(tab);
  const cf = counterfactuals(tab.structure, params);
  const shares = cf.mechanisms.map((m) => ({ mechanism: m, ...cf.shares[m]! }));
  const m = meta(ctx, tab);
  if (formatOf(ctx, "json") === "csv")
    return toCsv(
      ["mechanism", "removeOne_Ohm", "alone_Ohm", "shapley_Ohm", "min_Ohm", "max_Ohm"],
      shares.map((s) => [s.mechanism, s.removeOne, s.alone, s.shapley, s.min, s.max]),
      ctx.opts.plain
        ? null
        : {
            ...m,
            rTotal_Ohm: cf.rTotal,
            rClean_Ohm: cf.rClean,
            interaction_Ohm: cf.interaction,
          },
    );
  return toJson({
    meta: m,
    settings: { params, options: tabModelOptions(tab) },
    result: {
      mechanisms: cf.mechanisms,
      rTotal: cf.rTotal,
      rClean: cf.rClean,
      interaction: cf.interaction,
      shares,
      // R with each subset of the mechanisms left present.
      subsets: cf.byPresent.map((r, mask) => ({
        present: cf.mechanisms.filter((_, i) => mask & (1 << i)),
        r,
      })),
    },
  });
}

function scenariosCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const params = tabModelParams(tab);
  const increase = num(ctx.opts, "increase", 30)!;
  if (!(increase >= 0)) throw new UsageError("--increase must be ≥ 0 (percent)");
  const depth = num(ctx.opts, "depth", 50)!;
  if (!(depth >= 0 && depth <= 100)) throw new UsageError("--depth must be in [0, 100] (percent)");
  const options = {
    increase: increase / 100,
    seed: int(ctx.opts, "seed", 1, 0, 2 ** 31 - 1),
    voidClusters: int(ctx.opts, "clusters", 3, 1, tab.structure.nx),
    crackDepth: depth / 100,
  };
  const freq = ctx.opts.spectra ? frequencies(tab, ctx.opts).freq : [];
  const scenarios = degradationScenarios(tab.structure, params, options).map((sc) => ({
    id: sc.id,
    r: sc.r,
    deltaR: sc.deltaR,
    target: sc.target,
    gapColumns: sc.gapColumns,
    crackFaces: sc.crackFaces,
    interphaseRA: sc.interphaseRA,
    ...scenarioLayout(sc),
    electrodes: sc.params.electrodes!,
    spectrum: ctx.opts.spectra
      ? simulate(sc.structure, { ...sc.params, rs: 0, cpeQ: 0 }, freq)
      : null,
  }));
  const m = meta(ctx, tab);
  if (formatOf(ctx, "json") === "csv") {
    const comments = ctx.opts.plain
      ? null
      : { ...m, rReference_Ohm: scenarios[0].r, target_Ohm: scenarios[0].target };
    if (ctx.opts.spectra)
      return toCsv(
        ["scenario", "freq_Hz", "Zre_Ohm", "Zim_Ohm"],
        scenarios.flatMap((sc) =>
          freq.map((f, i) => [sc.id, f, sc.spectrum!.re[i], sc.spectrum!.im[i]]),
        ),
        comments,
      );
    return toCsv(
      [
        "scenario",
        "R_Ohm",
        "deltaR_Ohm",
        "target_Ohm",
        "gapColumns",
        "crackFaces",
        "interphaseRA_Ohm_m2",
      ],
      scenarios.map((sc) => [
        sc.id,
        sc.r,
        sc.deltaR,
        sc.target,
        sc.gapColumns,
        sc.crackFaces,
        sc.interphaseRA,
      ]),
      comments,
    );
  }
  return toJson({
    meta: m,
    settings: { params, options: tabModelOptions(tab), scenario: options, frequencies: freq },
    result: { rReference: scenarios[0].r, target: scenarios[0].target, scenarios },
  });
}

function sweepCmd(ctx: Context) {
  const tab = selectTab(ctx.project, ctx.opts.tab);
  const keys = keyList(ctx.opts.param, "param");
  if (keys.length !== 1) throw new UsageError("--param needs exactly one parameter");
  const [key] = keys;
  if (!key) throw new UsageError("--param is required");
  const lo = num(ctx.opts, "min");
  const hi = num(ctx.opts, "max");
  if (lo === undefined || hi === undefined) throw new UsageError("--min and --max are required");
  if (!(hi >= lo)) throw new UsageError("--max must not be below --min");
  const steps = int(ctx.opts, "steps", 21, 1, 10000);
  const scale = ctx.opts.scale ?? (lo > 0 ? "log" : "linear");
  if (scale !== "log" && scale !== "linear") throw new UsageError("--scale must be log or linear");
  if (scale === "log" && !(lo > 0)) throw new UsageError("--scale log needs --min > 0");
  const values = Array.from({ length: steps }, (_, i) => {
    const t = steps === 1 ? 0 : i / (steps - 1);
    // Even steps of the exponent, so decades come out as exact powers of ten.
    return scale === "log"
      ? Math.pow(10, Math.log10(lo) + t * (Math.log10(hi) - Math.log10(lo)))
      : lo + (hi - lo) * t;
  });
  const base = specValues(tab.specs);
  const freq = ctx.opts.spectra ? frequencies(tab, ctx.opts).freq : [];
  const points = values.map((v) => {
    const params = tabModelParams(tab, { ...base, [key]: v });
    return {
      value: v,
      metrics: macroscopic(tab.structure, params),
      spectrum: ctx.opts.spectra ? spectraOf(tab, params, freq).model : null,
    };
  });
  const m = {
    ...meta(ctx, tab),
    param: key,
    scale,
    params: tabModelParams(tab),
    options: tabModelOptions(tab),
  };
  if (formatOf(ctx, "csv") === "json")
    return toJson({ meta: m, settings: { param: key, values, frequencies: freq }, points });
  const comments = ctx.opts.plain ? null : m;
  if (ctx.opts.spectra)
    return toCsv(
      [key, "freq_Hz", "Zre_Ohm", "Zim_Ohm"],
      points.flatMap((p) => freq.map((f, i) => [p.value, f, p.spectrum!.re[i], p.spectrum!.im[i]])),
      comments,
    );
  return toCsv(
    [
      key,
      "rTotal_Ohm",
      "rBulk_Ohm",
      "rGb_Ohm",
      "rInterface_Ohm",
      "sigmaTotal_S_per_m",
      "sigmaBulkApparent_S_per_m",
      "sigmaGbApparent_S_per_m",
      "cGeo_F",
    ],
    points.map((p) => [
      p.value,
      p.metrics.rTotal,
      p.metrics.rBulk,
      p.metrics.rGb,
      p.metrics.rInterface,
      p.metrics.sigmaTotal,
      p.metrics.sigmaBulkApparent,
      p.metrics.sigmaGbApparent,
      p.metrics.cGeo,
    ]),
    comments,
  );
}

export const COMMANDS: Record<string, (ctx: Context) => string | Promise<string>> = {
  inspect,
  simulate: simulateCmd,
  drt: drtCmd,
  fit: fitCmd,
  "fit-global": fitGlobalCmd,
  rve: rveCmd,
  sweep: sweepCmd,
  counterfactual: counterfactualCmd,
  scenarios: scenariosCmd,
};

export async function runCommand(
  io: Io,
  command: string,
  input: string,
  opts: Options,
): Promise<void> {
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!run) throw new UsageError(`Unknown command "${command}"`);
  const project = await loadProject(io, input);
  // Refuse to overwrite the input before any long computation.
  const ctx = { io, command, input, project, opts };
  validateOptions(ctx);
  if (opts.output) await guardInput(ctx, opts.output, "--output");
  if (opts.write) await guardInput(ctx, opts.write, "--write");
  if (opts.output && opts.write && (await sameFile(ctx, opts.output, opts.write)))
    throw new UsageError("--output and --write must use different files");
  await emit(ctx, await run(ctx));
}

/** Fail before computing or writing when an option would otherwise be ignored. */
function validateOptions(ctx: Context): void {
  const frequency = ["fmin", "fmax", "per-decade"];
  const allowed: Record<string, string[]> = {
    inspect: [],
    simulate: ["tab", "plain", ...frequency],
    drt: ["tab", "plain", "source", "mode", "lambda", ...frequency],
    fit: ["tab", "max-iter", "write", "progress"],
    "fit-global": ["tabs", "shared", "individual", "max-iter", "write", "progress"],
    rve: ["tab"],
    counterfactual: ["tab", "plain"],
    scenarios: ["tab", "plain", "increase", "seed", "clusters", "depth", "spectra", ...frequency],
    sweep: ["tab", "plain", "param", "min", "max", "steps", "scale", "spectra", ...frequency],
  };
  for (const [key, value] of Object.entries(ctx.opts))
    if (
      value !== undefined &&
      !["output", "format", "force", ...allowed[ctx.command]].includes(key)
    )
      throw new UsageError(`--${key} is not supported by ${ctx.command}`);
  const jsonOnly = ["inspect", "fit", "fit-global", "rve"].includes(ctx.command);
  const format = formatOf(ctx, jsonOnly ? "json" : "csv");
  if (jsonOnly && format !== "json")
    throw new UsageError(`${ctx.command} supports only JSON output`);
  if (
    ctx.command === "drt" &&
    (ctx.opts.source ?? (selectTab(ctx.project, ctx.opts.tab).data ? "data" : "model")) ===
      "data" &&
    frequency.some((k) => ctx.opts[k as keyof Options] !== undefined)
  )
    throw new UsageError(
      "Frequency options require drt --source model; measured data keep their frequencies",
    );
  if (
    ctx.command === "sweep" &&
    !ctx.opts.spectra &&
    frequency.some((k) => ctx.opts[k as keyof Options] !== undefined)
  )
    throw new UsageError("Frequency options require sweep --spectra");
}
