/** Browser work limits, shared by imported projects and interactive controls. */
export const MAX_PRESSURE_TABS = 64;
export const MAX_SPECTRUM_POINTS = 2048;
export const MAX_PROJECT_POINTS = 16384;
export const MAX_FIT_ITERATIONS = 500;

export function checkSpectrumSize(points: number): void {
  if (points > MAX_SPECTRUM_POINTS)
    throw new Error(`A spectrum may contain at most ${MAX_SPECTRUM_POINTS} points`);
}
