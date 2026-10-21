/** Okabe–Ito colour-blind safe palette. */
export const MEASURED = "#0072B2";
export const MODEL = "#D55E00";
export const CATEGORICAL = [
  "#0072B2",
  "#D55E00",
  "#009E73",
  "#CC79A7",
  "#E69F00",
  "#56B4E9",
  "#882255",
  "#999933",
];

/** Viridis samples for ordered series (e.g. increasing pressure). */
const VIRIDIS = [
  "#440154",
  "#482878",
  "#3e4a89",
  "#31688e",
  "#26828e",
  "#1f9e89",
  "#35b779",
  "#6ece58",
  "#b5de2b",
  "#fde725",
];

export function sequential(i: number, n: number): string {
  if (n <= 1) return VIRIDIS[2];
  // Avoid the very light yellow end, which is hard to see on white.
  const t = (i / (n - 1)) * 0.85;
  return VIRIDIS[Math.round(t * (VIRIDIS.length - 1))];
}
