import {
  PARAM_KEYS,
  PRESETS,
  anyFace,
  canCorrectEnds,
  decodeCells,
  decodeEdges,
  edgeStringLength,
  encodeCells,
  encodeEdges,
  findPreset,
  generateGrains,
  logFrequencies,
  specValues,
  toModelParams,
  validContacts,
  validCrack,
  type CrackProps,
  type ElectrodeContacts,
  type FitResult,
  type GlobalFitTab,
  type Macroscopic,
  type ModelOptions,
  type ModelParams,
  type ParamKey,
  type ParamMode,
  type ParamSpec,
  type ParamSpecs,
  type Structure,
  type Weighting,
} from "@eis/core";
import {
  MAX_FIT_ITERATIONS,
  MAX_PRESSURE_TABS,
  MAX_PROJECT_POINTS,
  checkSpectrumSize,
} from "./limits.ts";
import { defaultSpecs } from "./params.ts";
import { isEmbeddedImage, validTransform, type Underlay } from "./underlay.ts";

/*
 * Project files (v2 JSON, `.eisvoxel.json`): the data model of the web app,
 * its creation, serialisation and validation. Pure: no React or browser
 * storage, so the CLI reads and writes the same files.
 */

export interface MeasuredData {
  freq: number[];
  re: number[];
  im: number[];
  fileName: string;
}

export interface FitSettingsUi {
  fMin: number;
  fMax: number;
  weighting: Weighting;
  maxIterations: number;
}

export interface StoredFit extends Omit<FitResult, "values"> {
  values: Record<ParamKey, number>;
  /** Parameter values before the fit (for revert). */
  start: Record<ParamKey, number>;
  metrics: Macroscopic | null;
  at: string;
}

/** A loading or unloading sweep; pressure tabs belong to exactly one process. */
export type ProcessKind = "load" | "unload";

export interface Process {
  id: string;
  kind: ProcessKind;
  /** 1 for the first loading / unloading, 2 for the second, … */
  cycle: number;
  /** Custom name; empty uses the automatic one (e.g. "1st loading"). */
  label: string;
}

export interface PressureTab {
  endCorrection?: boolean;
  /** Opening of the structure's crack faces (DEFAULT_CRACK when absent). */
  crack?: CrackProps;
  electrodes?: ElectrodeContacts;
  id: string;
  processId: string;
  /** Applied stack pressure [MPa]. */
  pressure: number;
  label: string;
  material: string;
  structure: Structure;
  specs: ParamSpecs;
  cellsPerParticle: number;
  autoGb: boolean;
  useCpe: boolean;
  data: MeasuredData | null;
  fit: FitSettingsUi;
  result: StoredFit | null;
  underlay: Underlay | null;
  drtLambda: number;
}

export interface Project {
  version: 2;
  name: string;
  processes: Process[];
  /** All pressure tabs, grouped by process in display order. */
  tabs: PressureTab[];
  /** Active tab id or "summary". */
  active: string;
  /** Process shown in the pressure tab row (kept while the summary is open). */
  activeProcess: string;
}

export const SUMMARY = "summary";

let seq = 0;
export function newId(): string {
  seq++;
  return `t${Date.now().toString(36)}${seq.toString(36)}`;
}

export function defaultStructure(seed = 1): Structure {
  return generateGrains({
    nx: 24,
    ny: 24,
    grain: 3,
    gbLines: true,
    voidFraction: 0.08,
    voidCluster: 3,
    seed,
  });
}

export function newProcess(kind: ProcessKind = "load", cycle = 1): Process {
  return { id: `p${newId().slice(1)}`, kind, cycle, label: "" };
}

/** The process that follows `p`: loading → unloading of the same cycle → next loading. */
export function nextProcessKind(p: Process | undefined): { kind: ProcessKind; cycle: number } {
  if (!p) return { kind: "load", cycle: 1 };
  return p.kind === "load"
    ? { kind: "unload", cycle: p.cycle }
    : { kind: "load", cycle: p.cycle + 1 };
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

export function newTab(pressure: number, material = "llzo", processId = ""): PressureTab {
  const preset = findPreset(material) ?? PRESETS[0];
  return {
    id: newId(),
    processId,
    pressure,
    label: "",
    material: preset.id,
    structure: defaultStructure(),
    specs: defaultSpecs(preset),
    cellsPerParticle: 3,
    autoGb: false,
    useCpe: true,
    data: null,
    fit: { fMin: 0, fMax: Infinity, weighting: "modulus", maxIterations: 60 },
    result: null,
    underlay: null,
    drtLambda: 1e-3,
  };
}

export function newProject(): Project {
  const proc = newProcess();
  const tab = newTab(100, "llzo", proc.id);
  return {
    version: 2,
    name: "EIS project",
    processes: [proc],
    tabs: [tab],
    active: tab.id,
    activeProcess: proc.id,
  };
}

export function tabsOf(p: Project, processId: string): PressureTab[] {
  return p.tabs.filter((t) => t.processId === processId);
}

/** Process whose pressure tabs are shown. */
export function currentProcessId(p: Project): string {
  return p.tabs.find((t) => t.id === p.active)?.processId ?? p.activeProcess;
}

export function tabTitle(tab: PressureTab): string {
  return tab.label || `${tab.pressure} MPa`;
}

// ---------- Serialisation ----------

interface SerialTab extends Omit<PressureTab, "structure" | "fit"> {
  /**
   * `edges` (grain boundaries) and `cracks`: "0"/"1" per voxel face (h faces then
   * v faces); absent in older files or without any.
   */
  structure: { nx: number; ny: number; cells: string; edges?: string; cracks?: string };
  fit: Omit<FitSettingsUi, "fMax"> & { fMax: number | null };
}

export function serialize(p: Project, withImages = true): string {
  const tabs: SerialTab[] = p.tabs.map((t) => ({
    ...t,
    structure: {
      nx: t.structure.nx,
      ny: t.structure.ny,
      cells: encodeCells(t.structure.cells),
      ...(t.structure.edges ? { edges: encodeEdges(t.structure.edges) } : {}),
      ...(anyFace(t.structure.cracks) ? { cracks: encodeEdges(t.structure.cracks!) } : {}),
    },
    fit: { ...t.fit, fMax: Number.isFinite(t.fit.fMax) ? t.fit.fMax : null },
    underlay: withImages ? t.underlay : null,
  }));
  return JSON.stringify({ ...p, tabs });
}

/**
 * Constraints shared by project import and the input fields, so anything the
 * UI accepts can be saved and loaded again.
 */
export function validSpec(k: ParamKey, s: ParamSpec): boolean {
  const allowZero = k === "rs" || k === "cpeQ" || k === "sigmaBulk" || k === "sigmaGb";
  return (
    [s.value, s.min, s.max].every(Number.isFinite) &&
    s.value >= 0 &&
    (allowZero || s.value > 0) &&
    s.min >= 0 &&
    s.max >= s.min &&
    typeof s.fit === "boolean"
  );
}

export function validFitSettings(f: FitSettingsUi): boolean {
  return !(
    !Number.isFinite(f.fMin) ||
    f.fMin < 0 ||
    !(f.fMax > 0) ||
    f.fMin > f.fMax ||
    !Number.isInteger(f.maxIterations) ||
    f.maxIterations < 1 ||
    f.maxIterations > MAX_FIT_ITERATIONS ||
    !["modulus", "unit", "proportional"].includes(f.weighting)
  );
}

export function deserialize(text: string): Project {
  const raw = JSON.parse(text) as {
    version?: number;
    name?: string;
    active?: string;
    activeProcess?: string;
    processes?: Process[];
    tabs?: SerialTab[];
  };
  if (!raw || !Array.isArray(raw.tabs) || raw.tabs.length === 0)
    throw new Error("Not a project file");
  if (raw.tabs.length > MAX_PRESSURE_TABS)
    throw new Error(`A project may contain at most ${MAX_PRESSURE_TABS} pressure tabs`);
  if (raw.version !== undefined && raw.version !== 1 && raw.version !== 2)
    throw new Error("Unsupported project version");
  // Version 1 had no processes: everything becomes the first loading.
  const processes: Process[] =
    raw.version === 2 && raw.processes !== undefined ? raw.processes : [newProcess()];
  if (!Array.isArray(processes) || processes.length === 0) throw new Error("Invalid processes");
  if (processes.length > MAX_PRESSURE_TABS) throw new Error("Too many processes");
  const processIds = new Set<string>();
  for (const pr of processes) {
    if (
      !pr ||
      typeof pr.id !== "string" ||
      processIds.has(pr.id) ||
      (pr.kind !== "load" && pr.kind !== "unload") ||
      !Number.isInteger(pr.cycle) ||
      pr.cycle < 1 ||
      typeof pr.label !== "string"
    )
      throw new Error("Invalid process");
    processIds.add(pr.id);
  }
  const ids = new Set<string>();
  let totalPoints = 0;
  const tabs: PressureTab[] = raw.tabs.map((t) => {
    if (!t || typeof t !== "object") throw new Error("Invalid pressure tab");
    const base = newTab(Number(t.pressure) || 0, t.material);
    const nx = t.structure?.nx;
    const ny = t.structure?.ny;
    if (
      !Number.isInteger(nx) ||
      !Number.isInteger(ny) ||
      nx < 2 ||
      ny < 2 ||
      nx > 96 ||
      ny > 96 ||
      typeof t.structure?.cells !== "string" ||
      t.structure.cells.length !== nx * ny ||
      (t.structure.edges !== undefined &&
        (typeof t.structure.edges !== "string" ||
          t.structure.edges.length !== edgeStringLength(nx, ny) ||
          /[^01]/.test(t.structure.edges))) ||
      (t.structure.cracks !== undefined &&
        (typeof t.structure.cracks !== "string" ||
          t.structure.cracks.length !== edgeStringLength(nx, ny) ||
          /[^01]/.test(t.structure.cracks))) ||
      /[^012]/.test(t.structure.cells)
    )
      throw new Error("Invalid grid dimensions or cells");
    const specs = { ...base.specs };
    for (const k of PARAM_KEYS) if (t.specs?.[k]) specs[k] = { ...specs[k], ...t.specs[k] };
    const tab: PressureTab = {
      ...base,
      ...t,
      processId: raw.version === 2 ? t.processId : processes[0].id,
      id: t.id || newId(),
      structure: {
        nx,
        ny,
        cells: decodeCells(t.structure?.cells ?? "", nx * ny),
        ...(t.structure.edges !== undefined
          ? { edges: decodeEdges(t.structure.edges, nx, ny) }
          : {}),
        ...(t.structure.cracks !== undefined
          ? { cracks: decodeEdges(t.structure.cracks, nx, ny) }
          : {}),
      },
      specs,
      fit: { ...base.fit, ...t.fit, fMax: t.fit?.fMax ?? Infinity },
    };
    if (
      typeof tab.id !== "string" ||
      tab.id === SUMMARY ||
      ids.has(tab.id) ||
      typeof tab.label !== "string" ||
      typeof tab.material !== "string" ||
      !Number.isFinite(tab.pressure) ||
      !processIds.has(tab.processId)
    )
      throw new Error("Invalid tab identity or pressure");
    ids.add(tab.id);
    for (const k of PARAM_KEYS)
      if (!validSpec(k, specs[k])) throw new Error(`Invalid parameter ${k}`);
    if (
      !Number.isInteger(tab.cellsPerParticle) ||
      tab.cellsPerParticle < 1 ||
      tab.cellsPerParticle > 20 ||
      typeof tab.autoGb !== "boolean" ||
      typeof tab.useCpe !== "boolean" ||
      !Number.isFinite(tab.drtLambda) ||
      tab.drtLambda <= 0
    )
      throw new Error("Invalid model options");
    if (!validFitSettings(tab.fit)) throw new Error("Invalid fit settings");
    if (tab.crack !== undefined && !validCrack(tab.crack))
      throw new Error("Invalid crack properties");
    if (tab.electrodes !== undefined && !validContacts(tab.electrodes, nx))
      throw new Error("Invalid electrode contacts");
    // The setting is kept even when the structure does not allow it (see effectiveEndCorrection).
    if (tab.endCorrection !== undefined && typeof tab.endCorrection !== "boolean")
      throw new Error("Invalid representative end correction");
    if (tab.data !== null) {
      if (!tab.data || typeof tab.data !== "object") throw new Error("Invalid measured spectrum");
      const { freq, re, im, fileName } = tab.data;
      if (Array.isArray(freq)) {
        checkSpectrumSize(freq.length);
        totalPoints += freq.length;
        if (totalPoints > MAX_PROJECT_POINTS)
          throw new Error(`A project may contain at most ${MAX_PROJECT_POINTS} spectrum points`);
      }
      if (
        ![freq, re, im].every(Array.isArray) ||
        freq.length < 3 ||
        freq.length !== re.length ||
        freq.length !== im.length ||
        !freq.every((f) => Number.isFinite(f) && f > 0) ||
        !re.every(Number.isFinite) ||
        !im.every(Number.isFinite) ||
        typeof fileName !== "string"
      )
        throw new Error("Invalid measured spectrum");
    }
    if (tab.result !== null) {
      if (!tab.result || typeof tab.result !== "object") throw new Error("Invalid fit result");
      const r = tab.result;
      if (
        !Number.isFinite(r.chi2) ||
        !Number.isInteger(r.iterations) ||
        !Number.isInteger(r.points) ||
        typeof r.converged !== "boolean" ||
        !r.stdErr ||
        !PARAM_KEYS.every((k) => Number.isFinite(r.values?.[k]) && Number.isFinite(r.start?.[k]))
      )
        throw new Error("Invalid fit result");
      // JSON encodes unavailable (NaN) standard errors as null.
      for (const k of PARAM_KEYS) if (r.stdErr[k] === null) r.stdErr[k] = NaN;
      // Diagnostics are optional (older projects lack them); drop malformed ones.
      const id = r.identifiability as { condition: unknown; degenerate: unknown } | undefined;
      if (id !== undefined) {
        const keySets =
          Array.isArray(id?.degenerate) &&
          id.degenerate.every(
            (g: unknown) =>
              Array.isArray(g) && g.every((k) => (PARAM_KEYS as readonly unknown[]).includes(k)),
          );
        if (keySets && (id.condition === null || typeof id.condition === "number"))
          id.condition ??= Infinity;
        else delete r.identifiability;
      }
      const areal = r.gbAreal as Record<string, { value: unknown; err: unknown }> | undefined;
      if (areal !== undefined) {
        const ok = ["rGbA", "cGbA"].every(
          (k) =>
            Number.isFinite(areal?.[k]?.value) &&
            (areal[k].err === null || typeof areal[k].err === "number"),
        );
        if (ok) for (const k of ["rGbA", "cGbA"]) areal[k].err ??= NaN;
        else delete r.gbAreal;
      }
    }
    if (
      tab.underlay &&
      (!isEmbeddedImage(tab.underlay.src) ||
        typeof tab.underlay.name !== "string" ||
        !Number.isFinite(tab.underlay.opacity) ||
        tab.underlay.opacity < 0 ||
        tab.underlay.opacity > 1 ||
        typeof tab.underlay.visible !== "boolean" ||
        (tab.underlay.transform !== undefined && !validTransform(tab.underlay.transform)) ||
        typeof tab.underlay.front !== "boolean")
    )
      throw new Error("Invalid underlay image");
    return tab;
  });
  for (const pr of processes)
    if (!tabs.some((t) => t.processId === pr.id)) throw new Error("Process without pressure tabs");
  // Keep tabs grouped by process, in process order.
  const ordered = processes.flatMap((pr) => tabs.filter((t) => t.processId === pr.id));
  const active =
    raw.active === SUMMARY || tabs.some((t) => t.id === raw.active) ? raw.active! : ordered[0].id;
  const activeProcess =
    tabs.find((t) => t.id === active)?.processId ??
    (raw.activeProcess && processIds.has(raw.activeProcess) ? raw.activeProcess : processes[0].id);
  if (raw.name !== undefined && typeof raw.name !== "string")
    throw new Error("Invalid project name");
  return {
    version: 2,
    name: raw.name || "EIS project",
    processes,
    tabs: ordered,
    active,
    activeProcess,
  };
}

/**
 * Whether the end correction applies: the setting is kept while the structure or
 * contacts temporarily rule it out, and takes effect again once they allow it.
 */
export function effectiveEndCorrection(tab: PressureTab): boolean {
  return !!tab.endCorrection && canCorrectEnds(tab.structure, tab);
}

/** Inputs that give a fitted result its meaning; display-only edits preserve it. */
export function sameFitInputs(a: PressureTab, b: PressureTab): boolean {
  return (
    a.structure === b.structure &&
    a.specs === b.specs &&
    a.data === b.data &&
    a.fit === b.fit &&
    a.cellsPerParticle === b.cellsPerParticle &&
    a.autoGb === b.autoGb &&
    a.useCpe === b.useCpe &&
    a.electrodes === b.electrodes &&
    a.endCorrection === b.endCorrection &&
    a.crack === b.crack
  );
}

/**
 * Contacts as first enabled: every column in contact, δ_gap = L/5000 and ε_gap = 1
 * on both electrodes, no interphase or charge transfer.
 */
export function defaultContacts(tab: PressureTab): ElectrodeContacts {
  const side = () => ({
    mask: Array<number>(tab.structure.nx).fill(1),
    gap: tab.specs.thickness.value / 5000,
    eps: 1,
  });
  return { top: side(), bottom: side() };
}

/** Copy of a tab's model and settings for the next measurement. */
export function continueFrom(last: PressureTab, pressure: number, processId: string): PressureTab {
  const tab = newTab(pressure, last.material, processId);
  // Start from the previous tab's model so pressure series are consistent.
  tab.structure = { ...last.structure, cells: Uint8Array.from(last.structure.cells) };
  tab.specs = structuredClone(last.specs);
  tab.cellsPerParticle = last.cellsPerParticle;
  tab.autoGb = last.autoGb;
  tab.useCpe = last.useCpe;
  tab.endCorrection = last.endCorrection;
  if (last.crack) tab.crack = { ...last.crack };
  if (last.electrodes) tab.electrodes = structuredClone(last.electrodes);
  tab.fit = { ...last.fit };
  tab.drtLambda = last.drtLambda;
  return tab;
}

export function insertAfterProcess(
  tabs: PressureTab[],
  processId: string,
  tab: PressureTab,
): PressureTab[] {
  const lastIdx = tabs.findLastIndex((t) => t.processId === processId);
  const out = [...tabs];
  out.splice(lastIdx + 1, 0, tab);
  return out;
}

export function spectrumPointCount(p: Project, exceptId?: string): number {
  return p.tabs.reduce(
    (sum, tab) => sum + (tab.id === exceptId ? 0 : (tab.data?.freq.length ?? 0)),
    0,
  );
}

/** Includes data copied when duplicating a tab or an entire process. */
export function canAddTabs(p: Project, count = 1, points = 0): boolean {
  return (
    p.tabs.length + count <= MAX_PRESSURE_TABS &&
    spectrumPointCount(p) + points <= MAX_PROJECT_POINTS
  );
}

/** Frequencies used for a tab without measured data [Hz]. */
export const DEFAULT_FREQUENCIES: readonly number[] = Array.from(logFrequencies(1e7, 0.1, 8));

/** Model options of a tab, as used for its spectra and fits in the app and the CLI. */
export function tabModelOptions(tab: PressureTab): ModelOptions {
  return {
    cellsPerParticle: tab.cellsPerParticle,
    autoGb: tab.autoGb,
    useCpe: tab.useCpe,
    electrodes: tab.electrodes,
    endCorrection: effectiveEndCorrection(tab),
    ...(tab.crack ? { crack: tab.crack } : {}),
  };
}

/** Model parameters of a tab (its current values unless given). */
export function tabModelParams(
  tab: PressureTab,
  values: Record<ParamKey, number> = specValues(tab.specs),
): ModelParams {
  return toModelParams(values, tabModelOptions(tab));
}

/** Frequencies a tab is computed at: its measured ones, else DEFAULT_FREQUENCIES. */
export function tabFrequencies(tab: PressureTab): number[] {
  return tab.data ? [...tab.data.freq] : [...DEFAULT_FREQUENCIES];
}

// ---------- Shared fit across tabs ----------

/** Role of a parameter in a shared fit; "fixed" keeps each tab's own value. */
export type GlobalMode = ParamMode | "fixed";

/** Material constants shared, electrode terms per tab, everything else fixed. */
export function defaultModes(useCpe: boolean): Record<ParamKey, GlobalMode> {
  const m = {} as Record<ParamKey, GlobalMode>;
  for (const k of PARAM_KEYS) m[k] = "fixed";
  for (const k of ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb"] as const) m[k] = "shared";
  m.rs = "individual";
  if (useCpe) m.cpeQ = m.cpeN = "individual";
  return m;
}

/** What the fit sees of a pressure tab. */
export function globalTab(tab: PressureTab): GlobalFitTab {
  return {
    structure: tab.structure,
    specs: tab.specs,
    opts: tabModelOptions(tab),
    data: tab.data!,
    settings: { ...tab.fit },
  };
}

/** Weighted SSR of a tab's own fit, recovered from its χ² (approximate: rank ≈ fitted parameters). */
export function individualSsr(tab: PressureTab): number | null {
  const r = tab.result;
  if (!r) return null;
  const p = Object.keys(r.stdErr).length;
  return r.chi2 * Math.max(1, 2 * r.points - p);
}

// ---------- Lookups and fit results (app, CLI and WebMCP) ----------

/**
 * A tab by id, by 1-based position, or by pressure in MPa ("150" / "150MPa")
 * when only one tab has it; without a spec, the active tab.
 */
export function findTab(p: Project, spec?: string): PressureTab {
  if (spec === undefined || spec === "") return p.tabs.find((t) => t.id === p.active) ?? p.tabs[0];
  const byId = p.tabs.find((t) => t.id === spec);
  if (byId) return byId;
  if (/^\d+$/.test(spec)) {
    const n = Number(spec);
    if (n >= 1 && n <= p.tabs.length) return p.tabs[n - 1];
  }
  const m = /^(\d+(?:\.\d+)?)\s*(?:mpa)?$/i.exec(spec);
  if (m) {
    const hits = p.tabs.filter((t) => t.pressure === Number(m[1]));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1)
      throw new Error(
        `Pressure ${m[1]} MPa matches ${hits.length} tabs; use an id or index: ${hits.map((t) => t.id).join(", ")}`,
      );
  }
  throw new Error(
    `No tab "${spec}". Tabs: ${p.tabs.map((t, i) => `${i + 1}=${t.id} (${tabTitle(t)})`).join(", ")}`,
  );
}

/**
 * Store a finished fit in a tab: fitted values into the specs and the result
 * with its start values. Nothing changes when the fit inputs were edited since
 * `before` (the tab the fit started from).
 */
export function fittedTabPatch(
  cur: PressureTab,
  before: PressureTab,
  result: FitResult,
  metrics: Macroscopic | null,
  start: Record<ParamKey, number>,
  at: string,
): Partial<PressureTab> {
  if (!sameFitInputs(cur, before)) return {};
  const specs = { ...cur.specs };
  for (const k of Object.keys(result.values) as ParamKey[])
    specs[k] = { ...specs[k], value: result.values[k] };
  return { specs, result: { ...result, start, metrics, at } };
}
