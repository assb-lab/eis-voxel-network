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
};

/** Workers can fail to start (e.g. blob workers from opaque origins); then compute inline. */
let workersBroken = false;

function runInline<T>(msg: Message, onProgress?: (p: FitProgress) => void): Promise<T> {
  return new Promise<T>((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(
          (msg.type === "simulate" ? runSimulate(msg) : runFit(msg, onProgress ?? (() => {}))) as T,
        );
      } catch (err) {
        reject(err as Error);
      }
    }, 0),
  );
}

/** A worker with request/response matching; falls back to the main thread if workers are unavailable. */
class Channel {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;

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
        const pending = [...this.pending.values()];
        this.pending.clear();
        this.terminate();
        for (const p of pending) runInline(p.msg, p.onProgress).then(p.resolve, p.reject);
      };
    } catch {
      this.worker = null;
    }
    return this.worker;
  }

  request<T>(msg: Message, onProgress?: (p: FitProgress) => void): Promise<T> {
    const w = this.ensure();
    if (!w) {
      // Main-thread fallback (e.g. browsers that block blob workers on file://).
      return new Promise<T>((resolve, reject) =>
        setTimeout(() => {
          try {
            resolve(
              (msg.type === "simulate"
                ? runSimulate(msg)
                : runFit(msg, onProgress ?? (() => {}))) as T,
            );
          } catch (err) {
            reject(err as Error);
          }
        }, 0),
      );
    }
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { msg, resolve: resolve as (v: unknown) => void, reject, onProgress });
      w.postMessage({ ...msg, id });
    });
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("cancelled"));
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
