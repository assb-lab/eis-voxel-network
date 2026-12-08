import { DEFAULT_CRACK, contactFraction, countCells, crackStats, voxelSize } from "@eis/core";
import {
  SUMMARY,
  effectiveEndCorrection,
  tabModelParams,
  type PressureTab,
  type Project,
} from "./project.ts";

/*
 * Machine-readable overview of a project, shared by the CLI (`inspect`) and
 * the WebMCP tools so both describe a project the same way. SI units.
 */

export function summarizeTab(t: PressureTab, index: number) {
  const params = tabModelParams(t);
  return {
    index: index + 1,
    id: t.id,
    process: t.processId,
    pressureMPa: t.pressure,
    label: t.label,
    material: t.material,
    grid: {
      nx: t.structure.nx,
      ny: t.structure.ny,
      voxelSize: voxelSize(params),
      cells: countCells(t.structure),
    },
    model: {
      cellsPerParticle: t.cellsPerParticle,
      autoGb: t.autoGb,
      useCpe: t.useCpe,
      endCorrection: { set: !!t.endCorrection, applied: effectiveEndCorrection(t) },
      // Crack faces (counts are faces of the 2D cross-section) and their opening.
      cracks: (() => {
        const c = crackStats(t.structure);
        return c.faces ? { ...c, ...(t.crack ?? DEFAULT_CRACK) } : null;
      })(),
      electrodes: t.electrodes
        ? Object.fromEntries(
            (["top", "bottom"] as const).map((s) => [
              s,
              {
                contactFraction: contactFraction(t.electrodes![s]),
                gap: t.electrodes![s].gap,
                epsGap: t.electrodes![s].eps,
                mask: t.electrodes![s].mask.join(""),
                // Interphase z_A = d/(σ + jωε₀ε_r) and charge transfer 1/(1/r + jωc) per patch.
                interphase: t.electrodes![s].interphase ?? null,
                interphaseUnderGap: !!t.electrodes![s].interphaseUnderGap,
                chargeTransfer: t.electrodes![s].chargeTransfer ?? null,
              },
            ]),
          )
        : null,
    },
    params: t.specs,
    data: t.data
      ? {
          file: t.data.fileName,
          points: t.data.freq.length,
          fMin: Math.min(...t.data.freq),
          fMax: Math.max(...t.data.freq),
        }
      : null,
    fitSettings: t.fit,
    drtLambda: t.drtLambda,
    result: t.result
      ? { chi2: t.result.chi2, converged: t.result.converged, at: t.result.at }
      : null,
  };
}

export function summarizeProject(p: Project) {
  return {
    name: p.name,
    version: p.version,
    active: p.active === SUMMARY ? null : p.active,
    processes: p.processes,
    tabs: p.tabs.map(summarizeTab),
  };
}
