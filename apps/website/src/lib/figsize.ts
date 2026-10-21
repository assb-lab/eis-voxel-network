import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "./storage.ts";

/** On-screen figure size; exports keep their physical size regardless. */
export type FigSize = "m" | "l" | "xl";

const KEY = "eis-voxel.figsize";
const listeners = new Set<() => void>();
let current: FigSize = load();

function load(): FigSize {
  const v = readStorage(KEY);
  return v === "m" || v === "xl" ? v : "l";
}

export function applyFigSize(size: FigSize = current): void {
  document.documentElement.dataset.figsize = size;
}

export function setFigSize(size: FigSize): void {
  current = size;
  writeStorage(KEY, size);
  applyFigSize(size);
  listeners.forEach((l) => l());
}

export function useFigSize(): FigSize {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
