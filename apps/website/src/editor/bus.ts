import type { Structure } from "@eis/core";

/*
 * Programmatic access to the mounted model editor (used by the WebMCP tools).
 * Edits go through the editor's own commit, so they get the same undo history,
 * void-boundary rule and fit-result invalidation as drawing by hand.
 */

export interface EditorHandle {
  tabId: string;
  /** Structure the editor currently shows. */
  structure: Structure;
  commit(next: {
    cells?: Uint8Array;
    edges?: Structure["edges"];
    cracks?: Structure["cracks"];
  }): void;
  /** False when there is nothing to undo / redo. */
  undo(): boolean;
  redo(): boolean;
}

let current: EditorHandle | null = null;
const listeners = new Set<() => void>();

export function registerEditor(h: EditorHandle): () => void {
  current = h;
  listeners.forEach((l) => l());
  return () => {
    if (current === h) current = null;
  };
}

/**
 * The editor of a tab once it satisfies `ready` (e.g. shows a given structure).
 * Rejects after `timeoutMs`, e.g. when the tab is not open.
 */
export function waitForEditor(
  tabId: string,
  ready: (h: EditorHandle) => boolean = () => true,
  timeoutMs = 3000,
): Promise<EditorHandle> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (current?.tabId === tabId && ready(current)) {
        cleanup();
        resolve(current);
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The model editor of this tab did not open"));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      listeners.delete(check);
    };
    listeners.add(check);
    check();
  });
}
