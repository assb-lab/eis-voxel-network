/** Logarithmically spaced frequencies from fMax down to fMin (descending, as measured). */
export function logFrequencies(fMax: number, fMin: number, perDecade: number): Float64Array {
  const decades = Math.log10(fMax / fMin);
  const n = Math.max(2, Math.round(decades * perDecade) + 1);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = fMax * Math.pow(10, (-decades * i) / (n - 1));
  return out;
}
