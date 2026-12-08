import { derive, type DrtResult } from "@eis/core";
import { useMemo } from "react";
import { useT } from "../i18n/index.ts";
import type { SpectrumLike } from "./EisFigures.tsx";
import { seriesCsv } from "./export.ts";
import { Plot, StackedPlot, type Series } from "./Plot.tsx";
import { PlotCard } from "./PlotCard.tsx";
import { formatSi } from "./ticks.ts";

export interface CompareItem {
  label: string;
  color: string;
  z: SpectrumLike;
  drt?: DrtResult;
  dash?: string;
}

const neg = (a: ArrayLike<number>) => Array.from(a, (v) => -v);
const signedScale = (series: Series[]) =>
  series.some((s) => Array.from(s.y).some((v) => v <= 0)) ? ("linear" as const) : ("log" as const);

/** Nyquist, Bode, DRT, capacitance, permittivity and conductivity of several spectra overlaid. */
export function CompareFigures({
  items,
  area,
  thickness,
  name,
}: {
  items: CompareItem[];
  area: number;
  thickness: number;
  name: string;
}) {
  const t = useT();
  const derived = useMemo(
    () => items.map((it) => derive(it.z.freq, it.z.re, it.z.im, area, thickness)),
    [items, area, thickness],
  );
  const line = (
    i: number,
    x: ArrayLike<number>,
    y: ArrayLike<number>,
    tip?: ArrayLike<number>,
  ): Series => ({
    x,
    y,
    kind: "line",
    color: items[i].color,
    label: items[i].label,
    dash: items[i].dash,
    tip,
  });
  const nyquist = items.map((it, i) => line(i, it.z.re, neg(it.z.im), it.z.freq));
  const bodeMod = items.map((it, i) => line(i, it.z.freq, derived[i].mod));
  const bodePhase = items.map((it, i) => line(i, it.z.freq, neg(derived[i].phase)));
  const drt = items.flatMap((it, i) => (it.drt ? [line(i, it.drt.tau, it.drt.gamma)] : []));
  const cap = items.map((it, i) => line(i, it.z.freq, derived[i].cRe));
  const eps = items.map((it, i) => line(i, it.z.freq, derived[i].epsRe));
  const sigma = items.map((it, i) =>
    line(
      i,
      it.z.freq,
      Array.from(derived[i].sigmaRe, (v) => v * 10),
    ),
  );
  const fAxis = { label: "$f$", unit: "Hz", scale: "log" as const };
  const tipF = (f: number) => formatSi(f, "Hz");
  const empty = t("plot.empty");

  return (
    <div className="figure-grid">
      <PlotCard
        title={t("plot.nyquist")}
        name={`${name}_nyquist`}
        csv={() => seriesCsv(nyquist, "Z'/Ohm", "-Z''/Ohm")}
        className="span-2"
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={nyquist}
            x={{ label: "$Z$′", unit: "Ω", autoPrefix: true }}
            y={{ label: "−$Z$″", unit: "Ω", autoPrefix: true }}
            equalAspect
            legend="tl"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.nyquist")}
          />
        )}
      </PlotCard>
      <PlotCard
        title={t("plot.bode")}
        name={`${name}_bode`}
        csv={() =>
          seriesCsv(bodeMod, "f/Hz", "|Z|/Ohm") + "\n" + seriesCsv(bodePhase, "f/Hz", "-phase/deg")
        }
      >
        {(ref) => (
          <StackedPlot
            svgRef={ref}
            ariaLabel={t("plot.bode")}
            panels={[
              {
                series: bodeMod,
                x: fAxis,
                y: { label: "|$Z$|", unit: "Ω", scale: "log" },
                legend: "tr",
                height: 120,
                emptyText: empty,
              },
              {
                series: bodePhase,
                x: fAxis,
                y: { label: "−$θ$", unit: "°" },
                legend: "none",
                height: 120,
              },
            ]}
          />
        )}
      </PlotCard>
      <PlotCard
        title={`${t("plot.drt")} · ${t("drt.sample")}`}
        name={`${name}_drt_sample`}
        csv={() => seriesCsv(drt, "tau/s", "gamma_sample/Ohm")}
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={drt}
            x={{ label: "$τ$", unit: "s", scale: "log" }}
            y={{ label: "$γ$", unit: "Ω", autoPrefix: true, includeZero: true }}
            legend="tr"
            emptyText={empty}
            ariaLabel={t("plot.drt")}
          />
        )}
      </PlotCard>
      <PlotCard
        title={t("plot.capacitance")}
        name={`${name}_capacitance`}
        csv={() => seriesCsv(cap, "f/Hz", "C'/F")}
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={cap}
            x={fAxis}
            y={{ label: "$C$′", unit: "F", scale: signedScale(cap) }}
            legend="tr"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.capacitance")}
          />
        )}
      </PlotCard>
      <PlotCard
        title={<span title={t("plot.permittivityHint")}>{t("plot.permittivity")}</span>}
        name={`${name}_permittivity`}
        csv={() => seriesCsv(eps, "f/Hz", "eps_r'")}
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={eps}
            x={fAxis}
            y={{ label: "$ε$′_{r}", scale: signedScale(eps) }}
            legend="tr"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.permittivity")}
          />
        )}
      </PlotCard>
      <PlotCard
        title={t("plot.conductivity")}
        name={`${name}_conductivity`}
        csv={() => seriesCsv(sigma, "f/Hz", "sigma'/mS cm-1")}
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={sigma}
            x={fAxis}
            y={{ label: "$σ$′", unit: "mS cm⁻¹", scale: signedScale(sigma) }}
            legend="br"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.conductivity")}
          />
        )}
      </PlotCard>
    </div>
  );
}
