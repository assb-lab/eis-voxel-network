import { logFrequencies, specValues, toModelParams, type ParamKey } from "@eis/core";
import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import { csvCell, downloadText, seriesCsv } from "../plot/export.ts";
import { arcEndFromData, arcWindow } from "../plot/nyquist.ts";
import { NyquistSwitch, useNyquistView } from "../plot/NyquistSwitch.tsx";
import { CATEGORICAL, sequential } from "../plot/palette.ts";
import { Plot, type MarkerShape, type Series } from "../plot/Plot.tsx";
import { PlotCard } from "../plot/PlotCard.tsx";
import { formatSi } from "../plot/ticks.ts";
import { META_BY_KEY, fmtNum } from "../state/params.ts";
import { setActive, tabTitle, type PressureTab, type Project } from "../state/project.ts";
import type { SimulateResult } from "../worker/compute.ts";
import { simulateAsync } from "../worker/client.ts";

const DEFAULT_FREQ = Array.from(logFrequencies(1e7, 0.1, 8));
const SHAPES: MarkerShape[] = ["circle", "square", "triangle", "diamond"];

interface Row {
  tab: PressureTab;
  sim: SimulateResult | null;
}

function useSummary(tabs: PressureTab[]): { rows: Row[]; errors: string[] } {
  const [sims, setSims] = useState<Record<string, SimulateResult>>({});
  const [computedTabs, setComputedTabs] = useState<PressureTab[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    const failures: string[] = [];
    void Promise.all(
      tabs.map((t) =>
        simulateAsync({
          structure: t.structure,
          params: toModelParams(specValues(t.specs), t),
          freq: t.data?.freq ?? DEFAULT_FREQ,
          measured: t.data,
          lambda: t.drtLambda,
          currentAt: null,
        })
          .then((r) => [t.id, r] as const)
          .catch((error: Error) => {
            failures.push(`${tabTitle(t)}: ${error.message}`);
            return null;
          }),
      ),
    ).then((entries) => {
      if (!alive) return;
      setSims(Object.fromEntries(entries.filter((entry) => entry !== null)));
      setComputedTabs(tabs);
      setErrors(failures);
    });
    return () => {
      alive = false;
    };
  }, [tabs]);
  return {
    rows: tabs.map((tab) => ({ tab, sim: computedTabs === tabs ? (sims[tab.id] ?? null) : null })),
    errors: computedTabs === tabs ? errors : [],
  };
}

/** Marker + connecting line for a quantity vs pressure. */
function trend(label: string, x: number[], y: number[], i: number, yErr?: number[]): Series[] {
  const color = CATEGORICAL[i % CATEGORICAL.length];
  return [
    { x, y, kind: "line", color, dash: "2 1.5" },
    { x, y, kind: "marker", color, label, marker: SHAPES[i % SHAPES.length], filled: true, yErr },
  ];
}

export function SummaryView({ project }: { project: Project }) {
  const t = useT();
  const tabs = useMemo(
    () => [...project.tabs].sort((a, b) => a.pressure - b.pressure),
    [project.tabs],
  );
  const { rows, errors } = useSummary(tabs);
  const P = rows.map((r) => r.tab.pressure);
  const v = (k: ParamKey) => rows.map((r) => r.tab.specs[k].value);
  const err = (k: ParamKey) => rows.map((r) => r.tab.result?.stdErr[k] ?? NaN);
  const m = (f: (s: SimulateResult) => number) => rows.map((r) => (r.sim ? f(r.sim) : NaN));
  const toMs = (a: number[]) => a.map((x) => x * 10);
  const pAxis = { label: "$P$", unit: "MPa", pad: 0.06 };

  // Microscopic (fitted voxel) conductivities.
  const sigma = [
    ...trend("$σ$_{bulk}", P, toMs(v("sigmaBulk")), 0, toMs(err("sigmaBulk"))),
    ...trend("$σ$_{GB}", P, toMs(v("sigmaGb")), 1, toMs(err("sigmaGb"))),
  ];
  // Apparent (macroscopic) conductivities L / (R A) of the whole sample.
  const sigmaApp = [
    ...trend("$σ$_{total}", P, toMs(m((s) => s.metrics.sigmaTotal)), 2),
    ...trend("$σ$_{bulk}", P, toMs(m((s) => s.metrics.sigmaBulkApparent)), 0),
    ...trend("$σ$_{GB}", P, toMs(m((s) => s.metrics.sigmaGbApparent)), 3),
  ];
  const eps = [
    ...trend("$ε$_{r,bulk}", P, v("epsBulk"), 0, err("epsBulk")),
    ...trend("$ε$_{r,GB}", P, v("epsGb"), 1, err("epsGb")),
  ];
  const res = [
    ...trend(
      "$R$_{total}",
      P,
      m((s) => s.metrics.rTotal),
      2,
    ),
    ...trend(
      "$R$_{bulk}",
      P,
      m((s) => s.metrics.rBulk),
      0,
    ),
    ...trend(
      "$R$_{GB}",
      P,
      m((s) => s.metrics.rGb),
      1,
    ),
  ];
  const cap = [
    ...trend(
      "$C$_{geo}",
      P,
      m((s) => s.metrics.cGeo),
      0,
    ),
    ...trend("$Q$_{el}", P, v("cpeQ"), 3, err("cpeQ")),
  ];
  const frac = [
    ...trend(
      t("model.void"),
      P,
      m((s) => s.metrics.voidFraction * 100),
      0,
    ),
    ...trend(
      t("model.gb"),
      P,
      m((s) => s.metrics.gbFraction * 100),
      1,
    ),
  ];

  const [nyqView, setNyqView] = useNyquistView();
  // Arc view spans the largest arc among the pressures.
  const arcEnds = rows.map((r) =>
    r.tab.data
      ? arcEndFromData(r.tab.data.freq, r.tab.data.re, r.tab.data.im)
      : r.sim && r.tab.specs.rs.value + r.sim.metrics.rTotal,
  );
  const arc = arcWindow(Math.max(0, ...arcEnds.map((e) => (e && Number.isFinite(e) ? e : 0))));
  const nyqWindow = nyqView === "arc" && arc ? arc : null;
  const nyq: Series[] = [];
  const drt: Series[] = [];
  rows.forEach((r, i) => {
    const color = sequential(i, rows.length);
    const name = tabTitle(r.tab);
    if (r.tab.data)
      nyq.push({
        x: r.tab.data.re,
        y: r.tab.data.im.map((x) => -x),
        kind: "marker",
        color,
        label: name,
        marker: SHAPES[i % SHAPES.length],
      });
    if (r.sim) {
      nyq.push({
        x: r.sim.model.re,
        y: r.sim.model.im.map((x) => -x),
        kind: "line",
        color,
        label: r.tab.data ? undefined : name,
      });
      const d = r.sim.drtMeasured ?? r.sim.drtModel;
      drt.push({ x: d.tau, y: d.gamma, kind: "line", color, label: name });
    }
  });

  const columns: { head: string; get: (r: Row) => string; csv: (r: Row) => string }[] = [
    { head: "P (MPa)", get: (r) => String(r.tab.pressure), csv: (r) => String(r.tab.pressure) },
    { head: t("tab.label"), get: (r) => tabTitle(r.tab), csv: (r) => tabTitle(r.tab) },
    ...(["sigmaBulk", "sigmaGb", "epsBulk", "epsGb", "rs", "cpeQ", "cpeN"] as ParamKey[]).map(
      (k) => {
        const meta = META_BY_KEY[k];
        return {
          head: `${meta.symbol}${meta.unit ? ` (${meta.unit})` : ""}`,
          get: (r: Row) => {
            const e = r.tab.result?.stdErr[k];
            const val = fmtNum(r.tab.specs[k].value / meta.factor, 4);
            return e !== undefined && Number.isFinite(e)
              ? `${val} ± ${fmtNum(e / meta.factor, 2)}`
              : val;
          },
          csv: (r: Row) => String(r.tab.specs[k].value / meta.factor),
        };
      },
    ),
    {
      head: "$σ$_{total} (mS cm⁻¹)",
      get: (r) => (r.sim ? fmtNum(r.sim.metrics.sigmaTotal * 10, 4) : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.sigmaTotal * 10) : ""),
    },
    {
      head: "$σ$_{bulk,app} (mS cm⁻¹)",
      get: (r) => (r.sim ? fmtNum(r.sim.metrics.sigmaBulkApparent * 10, 4) : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.sigmaBulkApparent * 10) : ""),
    },
    {
      head: "$σ$_{GB,app} (mS cm⁻¹)",
      get: (r) => (r.sim ? fmtNum(r.sim.metrics.sigmaGbApparent * 10, 4) : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.sigmaGbApparent * 10) : ""),
    },
    {
      head: "$R$_{total} (Ω)",
      get: (r) => (r.sim ? formatSi(r.sim.metrics.rTotal, "") : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.rTotal) : ""),
    },
    {
      head: "$R$_{GB} (Ω)",
      get: (r) => (r.sim ? formatSi(r.sim.metrics.rGb, "") : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.rGb) : ""),
    },
    {
      head: `${t("model.void")} (%)`,
      get: (r) => (r.sim ? (r.sim.metrics.voidFraction * 100).toFixed(1) : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.voidFraction * 100) : ""),
    },
    {
      head: "χ²",
      get: (r) => (r.tab.result ? r.tab.result.chi2.toExponential(2) : "—"),
      csv: (r) => (r.tab.result ? String(r.tab.result.chi2) : ""),
    },
  ];

  const csv = () => {
    const plain = (s: string) => s.replace(/[$_{}^]/g, "");
    const lines = [columns.map((c) => csvCell(plain(c.head))).join(",")];
    for (const r of rows) lines.push(columns.map((c) => csvCell(c.csv(r))).join(","));
    return lines.join("\n") + "\n";
  };

  return (
    <div className="summary">
      <section className="card">
        <h2>
          {t("summary.table")}
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            onClick={() => downloadText("summary.csv", csv(), "text/csv")}
          >
            CSV
          </button>
        </h2>
        <p className="hint small muted">{t("summary.hint")}</p>
        {errors.map((error, i) => (
          <p key={i} className="error small" role="alert">
            {error}
          </p>
        ))}
        <div className="table-scroll">
          <table className="summary-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.head}>
                    <Rich text={c.head} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tab.id} onClick={() => setActive(r.tab.id)} title={t("summary.open")}>
                  {columns.map((c) => (
                    <td key={c.head}>{c.get(r)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="figure-grid">
        <PlotCard
          title={t("summary.sigmaApparent")}
          name="summary_conductivity_apparent"
          csv={() =>
            seriesCsv(
              sigmaApp.filter((s) => s.label),
              "P/MPa",
              "sigma/mS cm-1",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={sigmaApp}
              x={pAxis}
              y={{ label: "$σ$", unit: "mS cm⁻¹", scale: "log" }}
              legend="br"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.sigma")}
          name="summary_conductivity"
          csv={() =>
            seriesCsv(
              sigma.filter((s) => s.label),
              "P/MPa",
              "sigma/mS cm-1",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={sigma}
              x={pAxis}
              y={{ label: "$σ$", unit: "mS cm⁻¹", scale: "log" }}
              legend="br"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.resistance")}
          name="summary_resistance"
          csv={() =>
            seriesCsv(
              res.filter((s) => s.label),
              "P/MPa",
              "R/Ohm",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={res}
              x={pAxis}
              y={{ label: "$R$", unit: "Ω", scale: "log" }}
              legend="tr"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.permittivity")}
          name="summary_permittivity"
          csv={() =>
            seriesCsv(
              eps.filter((s) => s.label),
              "P/MPa",
              "eps_r",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={eps}
              x={pAxis}
              y={{ label: "$ε$_{r}", scale: "log" }}
              legend="tr"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.capacitance")}
          name="summary_capacitance"
          csv={() =>
            seriesCsv(
              cap.filter((s) => s.label),
              "P/MPa",
              "C/F",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={cap}
              x={pAxis}
              y={{ label: "$C$, $Q$", unit: "F (F sⁿ⁻¹)", scale: "log" }}
              legend="tr"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.fractions")}
          name="summary_fractions"
          csv={() =>
            seriesCsv(
              frac.filter((s) => s.label),
              "P/MPa",
              "fraction/%",
            )
          }
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={frac}
              x={pAxis}
              y={{ label: t("summary.areaFraction"), unit: "%", includeZero: true }}
              legend="tr"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.nyquist")}
          name="summary_nyquist"
          className="span-2"
          csv={() => seriesCsv(nyq, "Z'/Ohm", "-Z''/Ohm")}
          controls={<NyquistSwitch view={nyqView} onChange={setNyqView} disabled={!arc} />}
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={nyq}
              x={{ label: "$Z$′", unit: "Ω", autoPrefix: true, ...nyqWindow }}
              y={{ label: "−$Z$″", unit: "Ω", autoPrefix: true, ...nyqWindow }}
              equalAspect
              legend="tl"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
        <PlotCard
          title={t("summary.drt")}
          name="summary_drt"
          csv={() => seriesCsv(drt, "tau/s", "gamma/Ohm")}
        >
          {(ref) => (
            <Plot
              svgRef={ref}
              series={drt}
              x={{ label: "$τ$", unit: "s", scale: "log" }}
              y={{ label: "$γ$", unit: "Ω", autoPrefix: true, includeZero: true }}
              legend="tr"
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
      </div>
    </div>
  );
}
