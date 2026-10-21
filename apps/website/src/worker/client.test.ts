import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { FitRequest } from "./compute.ts";
const mock = vi.hoisted(() => ({
  fail: true,
  worker: null as null | {
    onerror: (() => void) | null;
    onmessage: ((e: unknown) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
  },
  fit: vi.fn(),
}));
vi.mock("./compute.worker.ts?worker&inline", () => ({
  default: class {
    onerror = null;
    onmessage = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      if (mock.fail) throw new Error("blocked worker");
      mock.worker = this;
    }
  },
}));
vi.mock("./compute.ts", () => ({ runFit: mock.fit, runSimulate: vi.fn() }));
const request = {} as Omit<FitRequest, "type">;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  mock.fail = true;
  mock.fit.mockReset().mockReturnValue({ result: {}, metrics: {} });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
describe("fit cancellation", () => {
  test("cancels the scheduled inline fallback without applying a fit", async () => {
    const { fitAsync } = await import("./client.ts");
    const job = fitAsync(request, vi.fn());
    const rejected = expect(job.promise).rejects.toThrow("cancelled");
    job.cancel();
    await rejected;
    await vi.runAllTimersAsync();
    expect(mock.fit).not.toHaveBeenCalled();
  });
  test("cancels after an asynchronous worker startup failure", async () => {
    mock.fail = false;
    const { fitAsync } = await import("./client.ts");
    const job = fitAsync(request, vi.fn());
    mock.worker!.onerror!();
    const rejected = expect(job.promise).rejects.toThrow("cancelled");
    job.cancel();
    await rejected;
    await vi.runAllTimersAsync();
    expect(mock.fit).not.toHaveBeenCalled();
    expect(mock.worker!.terminate).toHaveBeenCalled();
  });
  test("uncancelled inline fits still return their result", async () => {
    const { fitAsync } = await import("./client.ts");
    const job = fitAsync(request, vi.fn());
    await vi.runAllTimersAsync();
    await expect(job.promise).resolves.toEqual({ result: {}, metrics: {} });
  });
});
