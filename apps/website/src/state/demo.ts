import {
  gaussian,
  generateGrains,
  logFrequencies,
  rng,
  simulate,
  specValues,
  toModelParams,
} from "@eis/core";
import { newTab, type Project } from "./project.ts";

/**
 * Synthetic cold-pressing series of an LLZO-like pellet: with increasing stack
 * pressure the void fraction drops, grain contacts improve (σ_GB rises) and the
 * pellet gets slightly thinner. Spectra carry 0.5 % noise; the tabs start from
 * the preset values so the fits have something to do.
 */
export function demoProject(): Project {
  const series = [
    { p: 25, voids: 0.18, sigmaGb: 6e-5, L: 820e-6, seed: 11 },
    { p: 75, voids: 0.12, sigmaGb: 1.1e-4, L: 800e-6, seed: 12 },
    { p: 150, voids: 0.07, sigmaGb: 1.8e-4, L: 785e-6, seed: 13 },
    { p: 300, voids: 0.03, sigmaGb: 2.6e-4, L: 770e-6, seed: 14 },
  ];
  const freq = logFrequencies(7e6, 0.1, 10);
  const tabs = series.map((s, i) => {
    const tab = newTab(s.p, "llzo");
    tab.structure = generateGrains({
      nx: 24,
      ny: 24,
      grain: 3,
      gbLines: true,
      voidFraction: s.voids,
      voidCluster: 4,
      seed: s.seed,
    });
    tab.specs.thickness.value = s.L;
    tab.specs.area.value = 0.785e-4;
    const truth = {
      ...specValues(tab.specs),
      sigmaBulk: 0.042,
      epsBulk: 140,
      sigmaGb: s.sigmaGb,
      epsGb: 170,
      rs: 1.5,
      cpeQ: 2.5e-6,
      cpeN: 0.88,
    };
    const z = simulate(tab.structure, toModelParams(truth, tab), freq);
    const rand = rng(100 + i);
    const re: number[] = [];
    const im: number[] = [];
    for (let k = 0; k < freq.length; k++) {
      const m = Math.hypot(z.re[k], z.im[k]);
      re.push(z.re[k] + 0.005 * m * gaussian(rand));
      im.push(z.im[k] + 0.005 * m * gaussian(rand));
    }
    tab.data = {
      freq: Array.from(freq),
      re,
      im,
      fileName: `demo_LLZO_${s.p}MPa.csv`,
    };
    return tab;
  });
  return { version: 1, name: "Demo LLZO pressure series", tabs, active: tabs[0].id };
}
