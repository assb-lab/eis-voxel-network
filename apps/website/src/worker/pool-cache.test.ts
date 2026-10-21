import { filled, toModelParams } from "@eis/core";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { runSimulate } from "./compute.ts";

// Exercise the actual worker protocol and its bounded cache, rather than the
// inline fallback (which always receives the structure).
vi.mock("./compute.worker.ts?worker&inline", async () => {
  const { TaskCache, runTask } = await import("./compute.ts");
  return {
    default: class {
      cache = new TaskCache();
      onmessage?: (event: { data: { type: string; payload: unknown } }) => void;
      onerror?: () => void;
      terminate() {}
      postMessage(message: { task: Parameters<typeof runTask>[0] }) {
        const { task } = structuredClone(message);
        setTimeout(() => {
          try {
            this.onmessage?.({ data: { type: "done", payload: runTask(task, this.cache) } });
          } catch (error) {
            this.onmessage?.({ data: { type: "error", payload: String(error) } });
          }
        }, 0);
      }
    },
  };
});

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
});
afterEach(() => vi.unstubAllGlobals());

function request() {
  const params = toModelParams(
    {
      sigmaBulk: 0.05,
      epsBulk: 100,
      sigmaGb: 1e-4,
      epsGb: 100,
      delta: 1e-8,
      epsVoid: 1,
      area: 1e-4,
      thickness: 5e-4,
      particleSize: 2e-6,
      rs: 3,
      cpeQ: 1e-6,
      cpeN: 0.9,
    },
    { cellsPerParticle: 1, autoGb: true, useCpe: true },
  );
  return {
    structure: filled(2, 2),
    params,
    freq: [1, 10, 100, 1000, 10000],
    measured: null,
    lambda: 1e-3,
    currentAt: null,
  };
}

test("revisiting a structure after worker cache eviction resends it", async () => {
  const { simulateAsync } = await import("./client.ts");
  const req = request();
  await simulateAsync(req);
  for (let i = 0; i < 17; i++) await simulateAsync({ ...req, structure: filled(2, 2) });
  expect(await simulateAsync(req)).toEqual(runSimulate({ type: "simulate", ...req }));
});

test("parallel task errors reject without an unhandled extras rejection", async () => {
  const { simulateAsync } = await import("./client.ts");
  const req = request();
  req.params.endCorrection = true;
  req.params.autoGb = false;
  await expect(simulateAsync(req)).rejects.toThrow("Invalid representative end correction");
  // Let every in-flight worker task settle; Vitest reports unhandled errors.
  await new Promise((resolve) => setTimeout(resolve, 30));
});
