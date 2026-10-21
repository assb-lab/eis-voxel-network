import { TaskCache, runTask, type Task } from "./compute.ts";

const cache = new TaskCache();

self.onmessage = (e: MessageEvent<{ id: number; task: Task }>) => {
  const { id, task } = e.data;
  try {
    self.postMessage({ id, type: "result", payload: runTask(task, cache) });
  } catch (err) {
    self.postMessage({ id, type: "error", payload: (err as Error).message });
  }
};
