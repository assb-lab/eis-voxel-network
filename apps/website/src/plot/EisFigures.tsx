import { derive, type DrtResult } from "@eis/core";
import { useMemo } from "react";
import { useT } from "../i18n/index.ts";
import { seriesCsv } from "./export.ts";
import { MEASURED, MODEL } from "./palette.ts";
import { Plot, StackedPlot, type Series } from "./Plot.tsx";
import { PlotCard } from "./PlotCard.tsx";
import { formatSi } from "./ticks.ts";

export interface SpectrumLike {
  freq: ArrayLike<number>;
  re: ArrayLike<number>;
  im: ArrayLike<number>;
}

export interface EisFigureData {
  measured?: SpectrumLike;
  model?: SpectrumLike;
  drtMeasured?: DrtResult;
  drtModel?: DrtResult;
  area: number;
  thickness: number;
}

const neg = (a: ArrayLike<number>) => Array.from(a, (v) => -v);
const absArr = (a: ArrayLike<number>) => Array.from(a, (v) => Math.abs(v));

/** Nyquist (1:1), Bode, DRT, capacitance and permittivity figures for one spectrum set. */
export function EisFigures({ data, name }: { data: EisFigureData; name: string }) {
  const t = useT();
  const meas = data.measured;
  const model = data.model;
  const labelMeas = t("plot.measured");
  const labelModel = t("plot.model");

  const dm = useMemo(
    () => meas && derive(meas.freq, meas.re, meas.im, data.area, data.thickness),
    [meas, data.area, data.thickness],
  );
  const dmod = useMemo(
    () => model && derive(model.freq, model.re, model.im, data.area, data.thickness),
    [model, data.area, data.thickness],
  );

  const pair = (
    xm: ArrayLike<number> | undefined,
    ym: ArrayLike<number> | undefined,
    xf: ArrayLike<number> | undefined,
    yf: ArrayLike<number> | undefined,
    tip?: ArrayLike<number>,
  ): Series[] => {
    const s: Series[] = [];
    if (xm && ym) s.push({ x: xm, y: ym, kind: "marker", color: MEASURED, label: labelMeas, tip });
    if (xf && yf) s.push({ x: xf, y: yf, kind: "line", color: MODEL, label: labelModel });
    return s;
  };

  const nyquist = pair(
    meas?.re,
    meas && neg(meas.im),
    model?.re,
    model && neg(model.im),
    meas?.freq,
  );
  const bodeMod = pair(meas?.freq, dm?.mod, model?.freq, dmod?.mod, meas?.freq);
  const bodePhase = pair(meas?.freq, dm && neg(dm.phase), model?.freq, dmod && neg(dmod.phase));
  const drt = useMemo(() => {
    const s: Series[] = [];
    if (data.drtMeasured)
      s.push({
        x: data.drtMeasured.tau,
        y: data.drtMeasured.gamma,
        kind: "marker",
        color: MEASURED,
        label: labelMeas,
      });
    if (data.drtModel)
      s.push({
        x: data.drtModel.tau,
        y: data.drtModel.gamma,
        kind: "line",
        color: MODEL,
        label: labelModel,
      });
    return s;
  }, [data.drtMeasured, data.drtModel, labelMeas, labelModel]);
  const cap = pair(
    meas?.freq,
    dm && absArr(dm.cRe),
    model?.freq,
    dmod && absArr(dmod.cRe),
    meas?.freq,
  );
  const eps = pair(
    meas?.freq,
    dm && absArr(dm.epsRe),
    model?.freq,
    dmod && absArr(dmod.epsRe),
    meas?.freq,
  );

  const tipF = (f: number) => formatSi(f, "Hz");
  const empty = t("plot.empty");
  const fAxis = { label: "$f$", unit: "Hz", scale: "log" as const };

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
        title={t("plot.drt")}
        name={`${name}_drt`}
        csv={() => seriesCsv(drt, "tau/s", "gamma/Ohm")}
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
            y={{ label: "$C$′", unit: "F", scale: "log" }}
            legend="tr"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.capacitance")}
          />
        )}
      </PlotCard>
      <PlotCard
        title={t("plot.permittivity")}
        name={`${name}_permittivity`}
        csv={() => seriesCsv(eps, "f/Hz", "eps_r'")}
      >
        {(ref) => (
          <Plot
            svgRef={ref}
            series={eps}
            x={fAxis}
            y={{ label: "$ε$′_{r}", scale: "log" }}
            legend="tr"
            tipFormat={tipF}
            emptyText={empty}
            ariaLabel={t("plot.permittivity")}
          />
        )}
      </PlotCard>
    </div>
  );
}
