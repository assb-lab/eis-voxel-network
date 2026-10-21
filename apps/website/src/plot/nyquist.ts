import { niceRange } from "./ticks.ts";

export type NyquistView = "full" | "arc";

/**
 * Arc-view endpoint: the model's Rs + Rtotal and the measured arc end,
 * whichever is larger, so neither the model nor the measurement is cut off
 * (before a fit the two can differ a lot). Either one alone is used when the
 * other is unavailable.
 */
export function selectArcEnd(
  modelEnd: number | null | undefined,
  data?: { freq: ArrayLike<number>; re: ArrayLike<number>; im: ArrayLike<number> } | null,
): number | null {
  const model =
    modelEnd !== null && modelEnd !== undefined && Number.isFinite(modelEnd) && modelEnd > 0
      ? modelEnd
      : null;
  const measured = data ? arcEndFromData(data.freq, data.re, data.im) : null;
  if (model === null) return measured;
  if (measured === null) return model;
  return Math.max(model, measured);
}

/**
 * Real-axis end of the arcs, before the low-frequency electrode tail.
 * Walks up in frequency from the lowest point while −Z″ keeps falling (the
 * blocking-electrode spike); where it stops falling the arcs begin.
 */
export function arcEndFromData(
  freq: ArrayLike<number>,
  re: ArrayLike<number>,
  im: ArrayLike<number>,
): number | null {
  const idx = Array.from(freq, (_, i) => i).filter(
    (i) =>
      freq[i] > 0 && Number.isFinite(freq[i]) && Number.isFinite(re[i]) && Number.isFinite(im[i]),
  );
  if (idx.length < 4) return null;
  idx.sort((a, b) => freq[a] - freq[b]);
  const negIm = (i: number) => -im[i];
  // Ignore small noise wiggles: stop only on a rise of more than 2 % of the current value.
  let k = 0;
  while (k + 1 < idx.length && negIm(idx[k + 1]) <= negIm(idx[k]) * 1.02) k++;
  // No tail (spectrum ends on the real axis): the whole spectrum is the arc region.
  if (k === 0) return Math.max(...idx.map((i) => re[i]));
  // A monotonic tail with no turning point does not locate an arc endpoint.
  if (k === idx.length - 1) return null;
  return re[idx[k]];
}

/** Square [0, max] window for the arc view, rounded to a nice tick step. */
export function arcWindow(end: number | null | undefined): { min: number; max: number } | null {
  if (!end || !Number.isFinite(end) || end <= 0) return null;
  return { min: 0, max: niceRange(0, end * 1.15, "linear")[1] };
}
