import { derive, type DrtResult, type DrtMode, type Macroscopic } from "@eis/core";
import { useMemo } from "react";
import { useT } from "../i18n/index.ts";
import { seriesCsv } from "./export.ts";
import { selectArcEnd, arcWindow } from "./nyquist.ts";
import { NyquistSwitch, useNyquistView } from "./NyquistSwitch.tsx";
import { CATEGORICAL, MEASURED, MODEL } from "./palette.ts";
import { Plot, StackedPlot, type Series } from "./Plot.tsx";
import { PlotCard } from "./PlotCard.tsx";
import { formatSi } from "./ticks.ts";
import { DrtSwitch } from "./DrtSwitch.tsx";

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
  /** Macroscopic quantities of the model (apparent σ_total / σ_bulk / σ_GB). */
  metrics?: Macroscopic;
  /** Series resistance of the model [Ω] (arc view without data). */
  rs?: number;
  area: number;
  thickness: number;
}

const neg = (a: ArrayLike<number>) => Array.from(a, (v) => -v);
const signedScale = (series: Series[]) =>
  series.some((s) => Array.from(s.y).some((v) => v <= 0)) ? ("linear" as const) : ("log" as const);

/** Nyquist (1:1), Bode, DRT, capacitance, permittivity and conductivity figures for one spectrum set. */
export function EisFigures({
  data,
  name,
  drtMode = "cell",
  onDrtMode,
}: {
  data: EisFigureData;
  name: string;
  drtMode?: DrtMode;
  onDrtMode?: (mode: DrtMode) => void;
}) {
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
        label: drtMode === "sample" ? t("drt.measuredCorrected") : labelMeas,
      });
    if (data.drtModel)
      s.push({
        x: data.drtModel.tau,
        y: data.drtModel.gamma,
        kind: "line",
        color: MODEL,
        label: drtMode === "sample" ? t("drt.modelSample") : labelModel,
      });
    return s;
  }, [data.drtMeasured, data.drtModel, labelMeas, labelModel, drtMode, t]);
  const cap = pair(meas?.freq, dm?.cRe, model?.freq, dmod?.cRe, meas?.freq);
  const eps = pair(meas?.freq, dm?.epsRe, model?.freq, dmod?.epsRe, meas?.freq);
  const toMs = (a: ArrayLike<number> | undefined) => a && Array.from(a, (v) => v * 10);
  const sigma = pair(meas?.freq, toMs(dm?.sigmaRe), model?.freq, toMs(dmod?.sigmaRe), meas?.freq);
  // Apparent DC conductivities as horizontal reference lines across the frequency range.
  const fAll = [...Array.from(meas?.freq ?? []), ...Array.from(model?.freq ?? [])];
  if (data.metrics && fAll.length) {
    const fLo = Math.min(...fAll);
    const fHi = Math.max(...fAll);
    const levels: [string, number, string][] = [
      ["$σ$_{total}", data.metrics.sigmaTotal, CATEGORICAL[2]],
      ["$σ$_{bulk}", data.metrics.sigmaBulkApparent, CATEGORICAL[0]],
      ["$σ$_{GB}", data.metrics.sigmaGbApparent, CATEGORICAL[3]],
    ];
    for (const [label, v, color] of levels)
      if (Number.isFinite(v) && v >= 0)
        sigma.push({ x: [fLo, fHi], y: [v * 10, v * 10], kind: "line", color, dash: "3 2", label });
  }

  const [nyqView, setNyqView] = useNyquistView();
  // Arc view spans the model (Rs + R_total) and the measured arcs, whichever ends later.
  const arc = arcWindow(selectArcEnd(data.metrics && (data.rs ?? 0) + data.metrics.rTotal, meas));
  const nyqWindow = nyqView === "arc" && arc ? arc : null;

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
        controls={<NyquistSwitch view={nyqView} onChange={setNyqView} disabled={!arc} />}
      >
        {(ref) => (
          <Plot
            key={nyqView}
            svgRef={ref}
            series={nyquist}
            x={{ label: "$Z$′", unit: "Ω", autoPrefix: true, ...nyqWindow }}
            y={{ label: "−$Z$″", unit: "Ω", autoPrefix: true, ...nyqWindow }}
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
        title={
          <span title={t(`drt.${drtMode}Hint`)}>
            {t("plot.drt")} · {t(`drt.${drtMode}`)}
          </span>
        }
        name={`${name}_drt_${drtMode}`}
        controls={onDrtMode && <DrtSwitch mode={drtMode} onChange={onDrtMode} />}
        csv={() => seriesCsv(drt, "tau/s", `gamma_${drtMode}/Ohm`)}
      >
        {(ref) => (
          <Plot
            key={drtMode}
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
