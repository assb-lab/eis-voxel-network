import { waitForEditor } from "../editor/bus.ts";
import { getProject, setActive, updateTab } from "../state/project.ts";
import { counterfactualsAsync, fitAsync, scenariosAsync, simulateAsync } from "../worker/client.ts";
import { createTools, type Deps, type ToolDef } from "./tools.ts";

/*
 * WebMCP (https://github.com/webmachinelearning/webmcp): expose the app's
 * tools to AI agents in browsers that support it. Feature-detected: without
 * `document.modelContext` (or the older `navigator.modelContext`) nothing is
 * registered and the app works as usual. Registration errors (e.g. a
 * Permissions-Policy without `tools`) are only logged.
 */

interface ModelContext {
  registerTool(
    tool: Omit<ToolDef, "execute"> & {
      execute(input: object, options?: { signal?: AbortSignal }): Promise<unknown>;
    },
    options?: { signal?: AbortSignal },
  ): Promise<void> | { unregister?: () => void } | void;
}

export function modelContext(): ModelContext | null {
  const doc = (globalThis as { document?: { modelContext?: ModelContext } }).document;
  const nav = (globalThis as { navigator?: { modelContext?: ModelContext } }).navigator;
  const mc = doc?.modelContext ?? nav?.modelContext;
  return mc && typeof mc.registerTool === "function" ? mc : null;
}

export const appDeps: Deps = {
  getProject,
  updateTab,
  setActive,
  simulate: simulateAsync,
  counterfactuals: counterfactualsAsync,
  scenarios: scenariosAsync,
  fit: fitAsync,
  editor: (tabId, ready) => waitForEditor(tabId, ready),
  now: () => new Date(),
};

/** Register the tools; returns a function that unregisters them. */
export function registerWebMcp(deps: Deps = appDeps, mc = modelContext()): () => void {
  if (!mc) return () => {};
  const controller = new AbortController();
  const legacy: (() => void)[] = [];
  const failed = (name: string) => (err: unknown) => {
    if (!controller.signal.aborted) console.warn(`WebMCP: could not register ${name}`, err);
  };
  for (const tool of createTools(deps)) {
    try {
      const r = mc.registerTool(tool, { signal: controller.signal });
      if (r && "then" in r) r.catch(failed(tool.name));
      // Early implementations returned a registration object instead of using the signal.
      else if (r && typeof r.unregister === "function") legacy.push(() => r.unregister!());
    } catch (err) {
      failed(tool.name)(err);
    }
  }
  return () => {
    controller.abort();
    legacy.forEach((f) => f());
  };
}
