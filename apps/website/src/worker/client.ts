import type { FitProgress } from "@eis/core";
import {
  runFit,
  runSimulate,
  type FitDone,
  type FitRequest,
  type SimulateRequest,
  type SimulateResult,
} from "./compute.ts";
import ComputeWorker from "./compute.worker.ts?worker&inline";

type Message = SimulateRequest | FitRequest;

type Pending = {
  msg: Message;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (p: FitProgress) => void;
  timer?: ReturnType<typeof setTimeout>;
};

/** Workers can fail to start (e.g. blob workers from opaque origins); then compute inline. */
let workersBroken = false;

/** A worker with request/response matching; falls back to the main thread if workers are unavailable. */
class Channel {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;

  private inline(id: number): void {
    const p = this.pending.get(id);
    if (!p) return;
    p.timer = setTimeout(() => {
      if (!this.pending.has(id)) return;
      try {
        p.resolve(
          p.msg.type === "simulate"
            ? runSimulate(p.msg)
            : runFit(p.msg, p.onProgress ?? (() => {})),
        );
      } catch (err) {
        p.reject(err as Error);
      } finally {
        this.pending.delete(id);
      }
    }, 0);
  }

  private ensure(): Worker | null {
    if (this.worker) return this.worker;
    if (workersBroken) return null;
    try {
      this.worker = new ComputeWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; type: string; payload: unknown }>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        if (e.data.type === "progress") p.onProgress?.(e.data.payload as FitProgress);
        else {
          this.pending.delete(e.data.id);
          if (e.data.type === "error") p.reject(new Error(String(e.data.payload)));
          else p.resolve(e.data.payload);
        }
      };
      this.worker.onerror = () => {
        // Fall back to the main thread for this and all later requests.
        workersBroken = true;
        this.worker?.terminate();
        this.worker = null;
        for (const id of this.pending.keys()) this.inline(id);
      };
    } catch {
      this.worker = null;
      workersBroken = true;
    }
    return this.worker;
  }

  request<T>(msg: Message, onProgress?: (p: FitProgress) => void): Promise<T> {
    const w = this.ensure();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { msg, resolve: resolve as (v: unknown) => void, reject, onProgress });
      if (!w) this.inline(id);
      else {
        try {
          w.postMessage({ ...msg, id });
        } catch (err) {
          this.pending.delete(id);
          reject(err as Error);
        }
      }
    });
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("cancelled"));
    }
    this.pending.clear();
  }
}

const simChannel = new Channel();

export function simulateAsync(req: Omit<SimulateRequest, "type">): Promise<SimulateResult> {
  return simChannel.request<SimulateResult>({ type: "simulate", ...req });
}

/** Run a fit in its own worker so it can be cancelled by terminating it. */
export function fitAsync(
  req: Omit<FitRequest, "type">,
  onProgress: (p: FitProgress) => void,
): { promise: Promise<FitDone>; cancel: () => void } {
  const ch = new Channel();
  const promise = ch
    .request<FitDone>({ type: "fit", ...req }, onProgress)
    .finally(() => ch.terminate());
  return { promise, cancel: () => ch.terminate() };
}
