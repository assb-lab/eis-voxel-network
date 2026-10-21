import {
  PARAM_KEYS,
  PRESETS,
  decodeCells,
  decodeEdges,
  edgeStringLength,
  encodeCells,
  encodeEdges,
  findPreset,
  generateGrains,
  validContacts,
  canCorrectEnds,
  type ElectrodeContacts,
  type FitResult,
  type Macroscopic,
  type ParamKey,
  type ParamSpec,
  type ParamSpecs,
  type Structure,
  type Weighting,
} from "@eis/core";
import { useSyncExternalStore } from "react";
import type { Underlay } from "../editor/ModelEditor.tsx";
import { validTransform } from "../editor/transform.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { defaultSpecs } from "./params.ts";
import { isEmbeddedImage } from "../editor/image-source.ts";
import {
  checkSpectrumSize,
  MAX_PRESSURE_TABS,
  MAX_PROJECT_POINTS,
  MAX_FIT_ITERATIONS,
} from "./limits.ts";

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
const KEY = "eis-voxel.project";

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
  /** `edges`: "0"/"1" per voxel face (h faces then v faces); absent in older files. */
  structure: { nx: number; ny: number; cells: string; edges?: string };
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

// ---------- Store ----------

const listeners = new Set<() => void>();
/** Last pressure opened in each process, including departures through Summary or new processes. */
const lastTabOf = new Map<string, string>();
export const BACKUP_KEY = "eis-voxel.project.backup";

/** Set when the autosaved project could not be loaded; its text is kept under BACKUP_KEY. */
export let loadFailure: string | null = null;

let state: Project = load();

function load(): Project {
  const saved = readStorage(KEY);
  if (saved) {
    try {
      return deserialize(saved);
    } catch (err) {
      // Keep the unreadable project instead of letting autosave overwrite it.
      loadFailure = (err as Error).message;
      writeStorage(BACKUP_KEY, saved);
    }
  }
  return newProject();
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveWarning = false;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // Underlay images can exceed the storage quota; retry without them.
    saveWarning =
      !writeStorage(KEY, serialize(state)) && !writeStorage(KEY, serialize(state, false));
  }, 400);
}

export function lastSaveFailed(): boolean {
  return saveWarning;
}

export function getProject(): Project {
  return state;
}

export function setProject(next: Project | ((p: Project) => Project)): void {
  const previous = state.tabs.find((t) => t.id === state.active);
  if (previous) lastTabOf.set(previous.processId, previous.id);
  state = typeof next === "function" ? next(state) : next;
  const active = state.tabs.find((t) => t.id === state.active);
  if (active) lastTabOf.set(active.processId, active.id);
  for (const id of lastTabOf.keys())
    if (!state.processes.some((p) => p.id === id)) lastTabOf.delete(id);
  scheduleSave();
  listeners.forEach((l) => l());
}

export function useProject(): Project {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function updateTab(
  id: string,
  patch: Partial<PressureTab> | ((t: PressureTab) => Partial<PressureTab>),
): void {
  setProject((p) => ({
    ...p,
    tabs: p.tabs.map((t) => {
      if (t.id !== id) return t;
      const changes = typeof patch === "function" ? patch(t) : patch;
      const next = { ...t, ...changes };
      if (!("result" in changes) && !sameFitInputs(t, next)) next.result = null;
      return next;
    }),
  }));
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
    a.endCorrection === b.endCorrection
  );
}

export function setActive(id: string): void {
  setProject((p) => ({
    ...p,
    active: id,
    activeProcess: p.tabs.find((t) => t.id === id)?.processId ?? p.activeProcess,
  }));
}

export function setActiveProcess(processId: string): void {
  setProject((p) => {
    const own = tabsOf(p, processId);
    const remembered = own.find((t) => t.id === lastTabOf.get(processId));
    const tab = remembered ?? own[0];
    return tab ? { ...p, active: tab.id, activeProcess: processId } : p;
  });
}

/** Copy of a tab's model and settings for the next measurement. */
function continueFrom(last: PressureTab, pressure: number, processId: string): PressureTab {
  const tab = newTab(pressure, last.material, processId);
  // Start from the previous tab's model so pressure series are consistent.
  tab.structure = { ...last.structure, cells: Uint8Array.from(last.structure.cells) };
  tab.specs = structuredClone(last.specs);
  tab.cellsPerParticle = last.cellsPerParticle;
  tab.autoGb = last.autoGb;
  tab.useCpe = last.useCpe;
  tab.endCorrection = last.endCorrection;
  if (last.electrodes) tab.electrodes = structuredClone(last.electrodes);
  tab.fit = { ...last.fit };
  tab.drtLambda = last.drtLambda;
  return tab;
}

function insertAfterProcess(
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

export function addTab(): void {
  setProject((p) => {
    if (!canAddTabs(p)) return p;
    const pid = currentProcessId(p);
    const proc = p.processes.find((x) => x.id === pid);
    const last = tabsOf(p, pid).at(-1);
    // Loading steps up in pressure, unloading steps down.
    const step = proc?.kind === "unload" ? -50 : 50;
    const pressure = last ? Math.max(0, last.pressure + step) : 100;
    const tab = last ? continueFrom(last, pressure, pid) : newTab(pressure, "llzo", pid);
    return { ...p, tabs: insertAfterProcess(p.tabs, pid, tab), active: tab.id, activeProcess: pid };
  });
}

/** Append the next process (loading → unloading → next loading), starting from the last tab. */
export function addProcess(): void {
  setProject((p) => {
    if (!canAddTabs(p)) return p;
    const prev = p.processes.at(-1);
    const { kind, cycle } = nextProcessKind(prev);
    const proc = newProcess(kind, cycle);
    const last = prev ? tabsOf(p, prev.id).at(-1) : undefined;
    const tab = last ? continueFrom(last, last.pressure, proc.id) : newTab(100, "llzo", proc.id);
    return {
      ...p,
      processes: [...p.processes, proc],
      tabs: [...p.tabs, tab],
      active: tab.id,
      activeProcess: proc.id,
    };
  });
}

export function updateProcess(id: string, patch: Partial<Omit<Process, "id">>): void {
  setProject((p) => ({
    ...p,
    processes: p.processes.map((x) => (x.id === id ? { ...x, ...patch } : x)),
  }));
}

/** Duplicate a complete sweep with independent pressure data, fits and model settings. */
export function duplicateProcess(id: string): void {
  setProject((p) => {
    const index = p.processes.findIndex((pr) => pr.id === id);
    if (index < 0) return p;
    const originals = tabsOf(p, id);
    const points = originals.reduce((sum, tab) => sum + (tab.data?.freq.length ?? 0), 0);
    if (!canAddTabs(p, originals.length, points)) return p;
    const source = p.processes[index];
    const process: Process = {
      ...source,
      id: newProcess(source.kind, source.cycle).id,
      label: source.label ? `${source.label} (copy)` : "",
    };
    const copies = tabsOf(p, id).map((tab) => ({
      ...structuredClone(tab),
      id: newId(),
      processId: process.id,
    }));
    const processes = [...p.processes];
    processes.splice(index + 1, 0, process);
    const allTabs = [...p.tabs, ...copies];
    const tabs = processes.flatMap((pr) => allTabs.filter((tab) => tab.processId === pr.id));
    const activeIndex = tabsOf(p, id).findIndex((tab) => tab.id === p.active);
    return {
      ...p,
      processes,
      tabs,
      active: copies[Math.max(0, activeIndex)].id,
      activeProcess: process.id,
    };
  });
}

export function removeProcess(id: string): void {
  setProject((p) => {
    if (p.processes.length <= 1) return p;
    const i = p.processes.findIndex((x) => x.id === id);
    const processes = p.processes.filter((x) => x.id !== id);
    const tabs = p.tabs.filter((t) => t.processId !== id);
    const next = processes[Math.max(0, i - 1)];
    const removedActive = p.active !== SUMMARY && !tabs.some((t) => t.id === p.active);
    return {
      ...p,
      processes,
      tabs,
      active: removedActive ? tabsOf({ ...p, tabs }, next.id)[0].id : p.active,
      activeProcess: p.activeProcess === id ? next.id : p.activeProcess,
    };
  });
}

export function moveProcess(id: string, dir: -1 | 1): void {
  setProject((p) => {
    const i = p.processes.findIndex((x) => x.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.processes.length) return p;
    const processes = [...p.processes];
    [processes[i], processes[j]] = [processes[j], processes[i]];
    const tabs = processes.flatMap((pr) => p.tabs.filter((t) => t.processId === pr.id));
    return { ...p, processes, tabs };
  });
}

export function duplicateTab(id: string): void {
  setProject((p) => {
    const i = p.tabs.findIndex((t) => t.id === id);
    if (i < 0) return p;
    const src = p.tabs[i];
    if (!canAddTabs(p, 1, src.data?.freq.length ?? 0)) return p;
    const copy: PressureTab = {
      ...structuredClone({ ...src, underlay: null }),
      underlay: src.underlay,
      id: newId(),
      label: src.label ? `${src.label} (copy)` : "",
    };
    const tabs = [...p.tabs];
    tabs.splice(i + 1, 0, copy);
    return { ...p, tabs, active: copy.id };
  });
}

export function removeTab(id: string): void {
  setProject((p) => {
    const tab = p.tabs.find((t) => t.id === id);
    // Every process keeps at least one pressure tab.
    if (!tab || tabsOf(p, tab.processId).length <= 1) return p;
    const siblings = tabsOf(p, tab.processId);
    const i = siblings.findIndex((t) => t.id === id);
    const tabs = p.tabs.filter((t) => t.id !== id);
    const fallback = siblings[i > 0 ? i - 1 : 1].id;
    return { ...p, tabs, active: p.active === id ? fallback : p.active };
  });
}

/** Swap a tab with its neighbour within the same process. */
export function moveTab(id: string, dir: -1 | 1): void {
  setProject((p) => {
    const tab = p.tabs.find((t) => t.id === id);
    if (!tab) return p;
    const siblings = tabsOf(p, tab.processId);
    const k = siblings.findIndex((t) => t.id === id);
    const other = siblings[k + dir];
    if (!other) return p;
    const i = p.tabs.indexOf(tab);
    const j = p.tabs.indexOf(other);
    const tabs = [...p.tabs];
    [tabs[i], tabs[j]] = [tabs[j], tabs[i]];
    return { ...p, tabs };
  });
}

/** Sort the current process: ascending for loading, descending for unloading. */
export function sortTabsByPressure(): void {
  setProject((p) => {
    const pid = currentProcessId(p);
    const sign = p.processes.find((x) => x.id === pid)?.kind === "unload" ? -1 : 1;
    const sorted = tabsOf(p, pid).sort((a, b) => sign * (a.pressure - b.pressure));
    let k = 0;
    return { ...p, tabs: p.tabs.map((t) => (t.processId === pid ? sorted[k++] : t)) };
  });
}
