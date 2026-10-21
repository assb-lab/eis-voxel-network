import {
  PARAM_KEYS,
  PRESETS,
  decodeCells,
  encodeCells,
  findPreset,
  generateGrains,
  type FitResult,
  type Macroscopic,
  type ParamKey,
  type ParamSpecs,
  type Structure,
  type Weighting,
} from "@eis/core";
import { useSyncExternalStore } from "react";
import type { Underlay } from "../editor/ModelEditor.tsx";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { defaultSpecs } from "./params.ts";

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

export interface PressureTab {
  id: string;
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
  version: 1;
  name: string;
  tabs: PressureTab[];
  /** Active tab id or "summary". */
  active: string;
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

export function newTab(pressure: number, material = "llzo"): PressureTab {
  const preset = findPreset(material) ?? PRESETS[0];
  return {
    id: newId(),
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
  const tab = newTab(100);
  return { version: 1, name: "EIS project", tabs: [tab], active: tab.id };
}

export function tabTitle(tab: PressureTab): string {
  return tab.label || `${tab.pressure} MPa`;
}

// ---------- Serialisation ----------

interface SerialTab extends Omit<PressureTab, "structure" | "fit"> {
  structure: { nx: number; ny: number; cells: string };
  fit: Omit<FitSettingsUi, "fMax"> & { fMax: number | null };
}

export function serialize(p: Project, withImages = true): string {
  const tabs: SerialTab[] = p.tabs.map((t) => ({
    ...t,
    structure: { nx: t.structure.nx, ny: t.structure.ny, cells: encodeCells(t.structure.cells) },
    fit: { ...t.fit, fMax: Number.isFinite(t.fit.fMax) ? t.fit.fMax : null },
    underlay: withImages ? t.underlay : null,
  }));
  return JSON.stringify({ ...p, tabs });
}

export function deserialize(text: string): Project {
  const raw = JSON.parse(text) as { name?: string; active?: string; tabs?: SerialTab[] };
  if (!raw || !Array.isArray(raw.tabs) || raw.tabs.length === 0)
    throw new Error("Not a project file");
  const tabs: PressureTab[] = raw.tabs.map((t) => {
    const base = newTab(Number(t.pressure) || 0, t.material);
    const nx = Math.max(2, t.structure?.nx ?? 24);
    const ny = Math.max(2, t.structure?.ny ?? 24);
    const specs = { ...base.specs };
    for (const k of PARAM_KEYS) if (t.specs?.[k]) specs[k] = { ...specs[k], ...t.specs[k] };
    return {
      ...base,
      ...t,
      id: t.id || newId(),
      structure: { nx, ny, cells: decodeCells(t.structure?.cells ?? "", nx * ny) },
      specs,
      fit: { ...base.fit, ...t.fit, fMax: t.fit?.fMax ?? Infinity },
    };
  });
  const active =
    raw.active === SUMMARY || tabs.some((t) => t.id === raw.active) ? raw.active! : tabs[0].id;
  return { version: 1, name: raw.name || "EIS project", tabs, active };
}

// ---------- Store ----------

const listeners = new Set<() => void>();
let state: Project = load();

function load(): Project {
  const saved = readStorage(KEY);
  if (saved) {
    try {
      return deserialize(saved);
    } catch {
      /* fall through to a fresh project */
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
  state = typeof next === "function" ? next(state) : next;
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
    tabs: p.tabs.map((t) =>
      t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t,
    ),
  }));
}

export function setActive(id: string): void {
  setProject((p) => ({ ...p, active: id }));
}

export function addTab(): void {
  setProject((p) => {
    const last = p.tabs.at(-1);
    const tab = newTab(last ? last.pressure + 50 : 100, last?.material);
    if (last) {
      // Start from the previous tab's model so pressure series are consistent.
      tab.structure = { ...last.structure, cells: Uint8Array.from(last.structure.cells) };
      tab.specs = structuredClone(last.specs);
      tab.cellsPerParticle = last.cellsPerParticle;
      tab.autoGb = last.autoGb;
      tab.useCpe = last.useCpe;
      tab.fit = { ...last.fit };
    }
    return { ...p, tabs: [...p.tabs, tab], active: tab.id };
  });
}

export function duplicateTab(id: string): void {
  setProject((p) => {
    const i = p.tabs.findIndex((t) => t.id === id);
    if (i < 0) return p;
    const src = p.tabs[i];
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
    if (p.tabs.length <= 1) return p;
    const i = p.tabs.findIndex((t) => t.id === id);
    const tabs = p.tabs.filter((t) => t.id !== id);
    const active = p.active === id ? tabs[Math.max(0, i - 1)].id : p.active;
    return { ...p, tabs, active };
  });
}

export function moveTab(id: string, dir: -1 | 1): void {
  setProject((p) => {
    const i = p.tabs.findIndex((t) => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.tabs.length) return p;
    const tabs = [...p.tabs];
    [tabs[i], tabs[j]] = [tabs[j], tabs[i]];
    return { ...p, tabs };
  });
}

export function sortTabsByPressure(): void {
  setProject((p) => ({ ...p, tabs: [...p.tabs].sort((a, b) => a.pressure - b.pressure) }));
}
