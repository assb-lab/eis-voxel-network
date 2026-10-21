import { useSyncExternalStore } from "react";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { en, type MessageKey } from "./en.ts";
import { ja } from "./ja.ts";

export type Lang = "en" | "ja";
export type { MessageKey };

const KEY = "eis-voxel.lang";
const dictionaries: Record<Lang, Record<MessageKey, string>> = { en, ja };
const listeners = new Set<() => void>();

function detect(): Lang {
  const saved = readStorage(KEY);
  if (saved === "en" || saved === "ja") return saved;
  return typeof navigator !== "undefined" && navigator.language.startsWith("ja") ? "ja" : "en";
}

let current: Lang = detect();
if (typeof document !== "undefined") document.documentElement.lang = current;

export function setLang(lang: Lang): void {
  current = lang;
  writeStorage(KEY, lang);
  document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}

export function getLang(): Lang {
  return current;
}

/** Translate `key`, replacing `{name}` placeholders with `vars`. */
export function translate(
  lang: Lang,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  let s = dictionaries[lang][key] ?? en[key];
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function useLang(): Lang {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function useT(): T {
  const lang = useLang();
  return (key, vars) => translate(lang, key, vars);
}
