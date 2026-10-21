import { EPS0 } from "@eis/core";

/** Intrinsic bulk RC relaxation outside the available band (not a fitted peak). */
export function bulkOutsideBand(
  values: { sigmaBulk: number; epsBulk: number },
  freq: ArrayLike<number>,
): number | null {
  const f = values.sigmaBulk / (2 * Math.PI * EPS0 * values.epsBulk);
  const band = Array.from(freq).filter((v) => Number.isFinite(v) && v > 0);
  if (!Number.isFinite(f) || !(f > 0) || !band.length) return null;
  return f < Math.min(...band) || f > Math.max(...band) ? f : null;
}
