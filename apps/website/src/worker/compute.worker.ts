import { runFit, runSimulate, type FitRequest, type SimulateRequest } from "./compute.ts";

type Request = (SimulateRequest | FitRequest) & { id: number };

self.onmessage = (e: MessageEvent<Request>) => {
  const req = e.data;
  try {
    if (req.type === "simulate") {
      self.postMessage({ id: req.id, type: "result", payload: runSimulate(req) });
    } else {
      const done = runFit(req, (p) =>
        self.postMessage({ id: req.id, type: "progress", payload: p }),
      );
      self.postMessage({ id: req.id, type: "result", payload: done });
    }
  } catch (err) {
    self.postMessage({ id: req.id, type: "error", payload: (err as Error).message });
  }
};
