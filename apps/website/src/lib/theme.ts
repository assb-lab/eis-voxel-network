import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "./storage.ts";

export type ThemePref = "auto" | "light" | "dark";

const KEY = "eis-voxel.theme";
const listeners = new Set<() => void>();
let current: ThemePref = loadThemePref();

export function loadThemePref(): ThemePref {
  const v = readStorage(KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

export function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === "auto") delete root.dataset.theme;
  else root.dataset.theme = pref;
}

export function setThemePref(pref: ThemePref): void {
  current = pref;
  writeStorage(KEY, pref);
  applyTheme(pref);
  listeners.forEach((l) => l());
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
