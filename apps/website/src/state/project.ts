import { useSyncExternalStore } from "react";
import {
  SUMMARY,
  canAddTabs,
  continueFrom,
  currentProcessId,
  deserialize,
  insertAfterProcess,
  newId,
  newProcess,
  newProject,
  newTab,
  nextProcessKind,
  sameFitInputs,
  serialize,
  tabsOf,
  type PressureTab,
  type Process,
  type Project,
} from "@eis/project";
import type { ModelParams, Structure } from "@eis/core";
import { readStorage, writeStorage } from "../lib/storage.ts";

// The project model, file format and validation live in @eis/project (shared with the CLI).
export * from "@eis/project";

const KEY = "eis-voxel.project";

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

/**
 * Add model variants of a tab (e.g. degradation scenarios) as a new process
 * right after the tab's own: same parameters and settings, the given structure,
 * contacts and crack opening, no data or fit. Returns false when the project
 * has no room for them.
 */
export function addVariantTabs(
  sourceId: string,
  processLabel: string,
  variants: { label: string; structure: Structure; params: ModelParams }[],
): boolean {
  let added = false;
  setProject((p) => {
    const source = p.tabs.find((tab) => tab.id === sourceId);
    if (!source || !variants.length || !canAddTabs(p, variants.length)) return p;
    const index = p.processes.findIndex((pr) => pr.id === source.processId);
    const from = p.processes[index];
    const process: Process = {
      ...newProcess(from?.kind ?? "load", from?.cycle ?? 1),
      label: processLabel,
    };
    const copies = variants.map((v): PressureTab => {
      const tab: PressureTab = {
        ...structuredClone(source),
        id: newId(),
        processId: process.id,
        label: v.label,
        // Scenario structures share their cells with the source and each other.
        structure: structuredClone(v.structure),
        data: null,
        result: null,
        underlay: null,
      };
      delete tab.endCorrection;
      delete tab.electrodes;
      delete tab.crack;
      if (v.params.electrodes) tab.electrodes = structuredClone(v.params.electrodes);
      if (v.params.crack) tab.crack = { ...v.params.crack };
      return tab;
    });
    const processes = [...p.processes];
    processes.splice(index + 1, 0, process);
    const allTabs = [...p.tabs, ...copies];
    const tabs = processes.flatMap((pr) => allTabs.filter((tab) => tab.processId === pr.id));
    added = true;
    return { ...p, processes, tabs, active: copies[0].id, activeProcess: process.id };
  });
  return added;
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
