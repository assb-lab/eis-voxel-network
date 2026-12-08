import {
  DEFAULT_CRACK,
  areaSpecificGb,
  crackStats,
  contactFraction,
  hasInterfaceLayers,
  inContact,
  specValues,
  type ParamKey,
  type DrtMode,
} from "@eis/core";
import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import { csvCell, downloadText, seriesCsv } from "../plot/export.ts";
import { selectArcEnd, arcWindow } from "../plot/nyquist.ts";
import { NyquistSwitch, useNyquistView } from "../plot/NyquistSwitch.tsx";
import { CATEGORICAL, sequential } from "../plot/palette.ts";
import { Plot, type MarkerShape, type Series } from "../plot/Plot.tsx";
import { PlotCard } from "../plot/PlotCard.tsx";
import { formatSi } from "../plot/ticks.ts";
import { DrtSwitch, useDrtMode } from "../plot/DrtSwitch.tsx";
import { GB_AREAL, META_BY_KEY, fmtNum } from "../state/params.ts";
import {
  effectiveEndCorrection,
  tabFrequencies,
  tabModelParams,
  setActive,
  tabTitle,
  tabsOf,
  type PressureTab,
  type Process,
  type Project,
} from "../state/project.ts";
import { processName } from "../tabs/TabBar.tsx";
import { GlobalFitPanel } from "./GlobalFitPanel.tsx";
import type { SimulateResult } from "../worker/compute.ts";
import { simulateAsync } from "../worker/client.ts";

const SHAPES: MarkerShape[] = ["circle", "square", "triangle", "diamond"];

interface Row {
  tab: PressureTab;
  proc: Process;
  sim: SimulateResult | null;
}

/** Export real marker data, excluding the empty series used only for legends. */
function trendCsv(series: Series[], yName: string): string {
  return seriesCsv(
    series
      .filter((s) => s.kind === "marker" && s.x.length > 0)
      .map((s) => ({ ...s, label: s.exportLabel ?? s.label })),
    "P/MPa",
    yName,
  );
}

function useSummary(
  tabs: PressureTab[],
  procOf: (t: PressureTab) => Process,
  drtMode: DrtMode,
): { rows: Row[]; errors: string[] } {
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
          params: tabModelParams(t),
          freq: tabFrequencies(t),
          measured: t.data,
          lambda: t.drtLambda,
          currentAt: null,
          drtMode,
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
  }, [tabs, drtMode]);
  return {
    rows: tabs.map((tab) => ({
      tab,
      proc: procOf(tab),
      sim:
        computedTabs === tabs && sims[tab.id]?.drtMode === drtMode ? (sims[tab.id] ?? null) : null,
    })),
    errors: computedTabs === tabs ? errors : [],
  };
}

/**
 * Contact settings of one electrode for the summary table: rate [%], and for CSV
 * the gap depth [nm], its permittivity and the mask (one character per column,
 * 1 = electrical contact, so a zero-depth gap counts as contact), and the
 * interphase / charge transfer (SI, empty when off). Empty without contacts.
 */
export function contactCells(
  tab: PressureTab,
  side: "top" | "bottom",
): {
  rate: number;
  gapNm: string;
  eps: string;
  mask: string;
  interphase: [string, string, string, string];
  chargeTransfer: [string, string];
} {
  const c = tab.electrodes?.[side];
  const l = c?.interphase;
  const ct = c?.chargeTransfer;
  const layers = {
    interphase: (l
      ? [String(l.thickness), String(l.sigma), String(l.eps), String(!!c!.interphaseUnderGap)]
      : ["", "", "", ""]) as [string, string, string, string],
    chargeTransfer: (ct ? [String(ct.r), String(ct.c)] : ["", ""]) as [string, string],
  };
  if (!c) return { rate: 100, gapNm: "", eps: "", mask: "", ...layers };
  return {
    rate: 100 * contactFraction(c),
    gapNm: String(Number((c.gap / 1e-9).toPrecision(12))),
    eps: String(c.eps),
    mask: c.mask.map((_, x) => (inContact(c, x) ? "1" : "0")).join(""),
    ...layers,
  };
}

export function SummaryView({ project }: { project: Project }) {
  const t = useT();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [drtMode, setDrtMode] = useDrtMode();
  const visible = project.processes.filter((pr) => !hidden.has(pr.id));
  // Rows: process order, then pressure (ascending while loading, descending while unloading).
  const tabs = useMemo(
    () =>
      visible.flatMap((pr) =>
        tabsOf(project, pr.id).sort(
          (a, b) => (pr.kind === "unload" ? -1 : 1) * (a.pressure - b.pressure),
        ),
      ),
    // `visible` is derived from these two.
    [project, hidden],
  );
  const procById = new Map(project.processes.map((pr) => [pr.id, pr]));
  const { rows, errors } = useSummary(tabs, (tab) => procById.get(tab.processId)!, drtMode);
  const multi = new Set(rows.map((r) => r.proc.id)).size > 1;
  const procIndex = (pr: Process) => project.processes.indexOf(pr);
  const procColor = (pr: Process) => CATEGORICAL[procIndex(pr) % CATEGORICAL.length];

  /**
   * A quantity vs pressure. With one process, colour = quantity. With several,
   * colour = process (filled loading, open unloading), shape = quantity, and
   * the legend lists the quantities in ink plus one entry per process.
   */
  const trend = (label: string, y: number[], i: number, yErr?: number[]): Series[] => {
    const shape = SHAPES[i % SHAPES.length];
    if (!multi) {
      const color = CATEGORICAL[i % CATEGORICAL.length];
      const x = rows.map((r) => r.tab.pressure);
      const unloading = rows[0]?.proc.kind === "unload";
      return [
        { x, y, kind: "line", color, dash: unloading ? "1 1.5" : "3 1.5" },
        { x, y, kind: "marker", color, label, marker: shape, filled: !unloading, yErr },
      ];
    }
    const out: Series[] = [
      {
        x: [],
        y: [],
        kind: "marker",
        color: "var(--plot-ink)",
        label,
        marker: shape,
        filled: true,
      },
    ];
    for (const pr of visible) {
      const idx = rows.flatMap((r, k) => (r.proc === pr ? [k] : []));
      if (!idx.length) continue;
      const x = idx.map((k) => rows[k].tab.pressure);
      const yy = idx.map((k) => y[k]);
      const color = procColor(pr);
      out.push(
        { x, y: yy, kind: "line", color, dash: pr.kind === "unload" ? "1 1.5" : "3 1.5" },
        {
          x,
          y: yy,
          kind: "marker",
          color,
          exportLabel: `${processName(pr, t)} · ${label}`,
          marker: shape,
          filled: pr.kind === "load",
          yErr: yErr && idx.map((k) => yErr[k]),
        },
      );
    }
    return out;
  };
  /** Legend entries for the processes (several processes only). */
  const withProcesses = (series: Series[]): Series[] =>
    multi
      ? [
          ...series,
          ...visible
            .filter((pr) => rows.some((r) => r.proc === pr))
            .map((pr): Series => ({
              x: [],
              y: [],
              kind: "line",
              color: procColor(pr),
              dash: pr.kind === "unload" ? "1 1.5" : "3 1.5",
              label: processName(pr, t),
            })),
        ]
      : series;
  const v = (k: ParamKey) => rows.map((r) => r.tab.specs[k].value);
  const err = (k: ParamKey) => rows.map((r) => r.tab.result?.stdErr[k] ?? NaN);
  const m = (f: (s: SimulateResult) => number) => rows.map((r) => (r.sim ? f(r.sim) : NaN));
  const toMs = (a: number[]) => a.map((x) => x * 10);
  const pAxis = { label: "$P$", unit: "MPa", pad: 0.06 };

  // Microscopic (fitted voxel) conductivities.
  const sigma = withProcesses([
    ...trend("$σ$_{bulk}", toMs(v("sigmaBulk")), 0, toMs(err("sigmaBulk"))),
    ...trend("$σ$_{GB}", toMs(v("sigmaGb")), 1, toMs(err("sigmaGb"))),
  ]);
  // Apparent (macroscopic) conductivities L / (R A) of the whole sample.
  const sigmaApp = withProcesses([
    ...trend("$σ$_{total}", toMs(m((s) => s.metrics.sigmaTotal)), 2),
    ...trend("$σ$_{bulk}", toMs(m((s) => s.metrics.sigmaBulkApparent)), 0),
    ...trend("$σ$_{GB}", toMs(m((s) => s.metrics.sigmaGbApparent)), 3),
  ]);
  const eps = withProcesses([
    ...trend("$ε$_{r,bulk}", v("epsBulk"), 0, err("epsBulk")),
    ...trend("$ε$_{r,GB}", v("epsGb"), 1, err("epsGb")),
  ]);
  const res = withProcesses([
    ...trend(
      "$R$_{total}",
      m((s) => s.metrics.rTotal),
      2,
    ),
    ...trend(
      "$R$_{bulk}",
      m((s) => s.metrics.rBulk),
      0,
    ),
    ...trend(
      "$R$_{GB}",
      m((s) => s.metrics.rGb),
      1,
    ),
    ...(project.tabs.some((tab) => hasInterfaceLayers(tab.electrodes))
      ? trend(
          "$R$_{iface}",
          m((s) => s.metrics.rInterface),
          3,
        )
      : []),
  ]);
  const cap = withProcesses([
    ...trend(
      "$C$_{geo}",
      m((s) => s.metrics.cGeo),
      0,
    ),
    ...trend("$Q$_{el}", v("cpeQ"), 3, err("cpeQ")),
  ]);
  const frac = withProcesses([
    ...trend(
      t("model.void"),
      m((s) => s.metrics.voidFraction * 100),
      0,
    ),
    ...trend(
      t("model.gb"),
      m((s) => s.metrics.gbInterfaceFraction * 100),
      1,
    ),
  ]);

  const [nyqView, setNyqView] = useNyquistView();
  // Arc view spans the largest arc among the pressures.
  const arcEnds = rows.map((r) =>
    selectArcEnd(r.sim && r.tab.specs.rs.value + r.sim.metrics.rTotal, r.tab.data),
  );
  const arc = arcWindow(Math.max(0, ...arcEnds.map((e) => (e && Number.isFinite(e) ? e : 0))));
  const nyqWindow = nyqView === "arc" && arc ? arc : null;
  const nyq: Series[] = [];
  const drt: Series[] = [];
  rows.forEach((r, i) => {
    const color = sequential(i, rows.length);
    const name = multi ? `${processName(r.proc, t)} · ${tabTitle(r.tab)}` : tabTitle(r.tab);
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
      const source = r.tab.data
        ? t(drtMode === "sample" ? "drt.measuredCorrected" : "plot.measured")
        : t(drtMode === "sample" ? "drt.modelSample" : "plot.model");
      drt.push({ x: d.tau, y: d.gamma, kind: "line", color, label: `${name} · ${source}` });
    }
  });

  const columns: {
    head: string;
    get: (r: Row) => string;
    csv: (r: Row) => string;
    /** Exported to CSV only (too long for the table). */
    csvOnly?: boolean;
  }[] = [
    {
      head: t("summary.process"),
      get: (r) => processName(r.proc, t),
      csv: (r) => processName(r.proc, t),
    },
    { head: "P (MPa)", get: (r) => String(r.tab.pressure), csv: (r) => String(r.tab.pressure) },
    { head: t("tab.label"), get: (r) => tabTitle(r.tab), csv: (r) => tabTitle(r.tab) },
    {
      head: t("param.endCorrection"),
      // As applied in the calculation (the setting may be kept but ruled out).
      get: (r) => (effectiveEndCorrection(r.tab) ? "½GB" : "—"),
      csv: (r) => String(effectiveEndCorrection(r.tab)),
    },
    ...(["top", "bottom"] as const).flatMap((side) => {
      const cells = (r: Row) => contactCells(r.tab, side);
      // Same rate, different arrangement or gap gives a different resistance: export them too.
      return [
        {
          head: `${t(`contact.${side}`)} (%)`,
          get: (r: Row) => fmtNum(cells(r).rate, 4),
          csv: (r: Row) => String(cells(r).rate),
        },
        { head: `${side}_gap (nm)`, get: () => "", csv: (r: Row) => cells(r).gapNm, csvOnly: true },
        { head: `${side}_eps_gap`, get: () => "", csv: (r: Row) => cells(r).eps, csvOnly: true },
        {
          head: `${side}_contact_mask`,
          get: () => "",
          csv: (r: Row) => cells(r).mask,
          csvOnly: true,
        },
        ...(
          [
            "interphase_d (m)",
            "interphase_sigma (S/m)",
            "interphase_eps",
            "interphase_under_gap",
          ] as const
        ).map((name, i) => ({
          head: `${side}_${name}`,
          get: () => "",
          csv: (r: Row) => cells(r).interphase[i],
          csvOnly: true,
        })),
        ...(["r_ct (Ω m²)", "c_dl (F/m²)"] as const).map((name, i) => ({
          head: `${side}_${name}`,
          get: () => "",
          csv: (r: Row) => cells(r).chargeTransfer[i],
          csvOnly: true,
        })),
      ];
    }),
    // Cracks: the count on screen; arrangement and opening in the CSV.
    {
      head: t("crack.title"),
      get: (r: Row) => String(crackStats(r.tab.structure).faces || "—"),
      csv: (r: Row) => String(crackStats(r.tab.structure).faces),
    },
    ...(
      [
        ["crack_perpendicular_faces", (r: Row) => crackStats(r.tab.structure).perpendicular],
        ["crack_projected_blocking", (r: Row) => crackStats(r.tab.structure).projectedBlocking],
        ["crack_width (m)", (r: Row) => (r.tab.crack ?? DEFAULT_CRACK).width],
        ["crack_eps", (r: Row) => (r.tab.crack ?? DEFAULT_CRACK).eps],
        ["crack_sigma (S/m)", (r: Row) => (r.tab.crack ?? DEFAULT_CRACK).sigma],
      ] as const
    ).map(([head, value]) => ({
      head,
      get: () => "",
      // Opening values only matter where there are cracks.
      csv: (r: Row) => (crackStats(r.tab.structure).faces ? String(value(r)) : ""),
      csvOnly: true,
    })),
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
    ...(["rGbA", "cGbA"] as const).map((k) => {
      const meta = GB_AREAL[k];
      const value = (r: Row) => areaSpecificGb(specValues(r.tab.specs))[k] / meta.factor;
      return {
        head: `${meta.symbol} (${meta.unit})`,
        get: (r: Row) => {
          const e = r.tab.result?.gbAreal?.[k].err;
          const val = fmtNum(value(r), 4);
          if (e !== undefined && Number.isNaN(e)) return `${val} (${t("fit.undetermined")})`;
          return e !== undefined && e > 0 ? `${val} ± ${fmtNum(e / meta.factor, 2)}` : val;
        },
        csv: (r: Row) => String(value(r)),
      };
    }),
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
      // Electrode interphase + charge transfer (0 without them).
      head: "$R$_{iface} (Ω)",
      get: (r) => (r.sim ? formatSi(r.sim.metrics.rInterface, "") : "…"),
      csv: (r) => (r.sim ? String(r.sim.metrics.rInterface) : ""),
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

  const tableColumns = columns.filter((c) => !c.csvOnly);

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
        {project.processes.length > 1 && (
          <div className="form-row process-filter" role="group" aria-label={t("summary.processes")}>
            <span className="small muted">{t("summary.processes")}:</span>
            {project.processes.map((pr) => (
              <label key={pr.id} className="inline chip" style={{ borderColor: procColor(pr) }}>
                <input
                  type="checkbox"
                  checked={!hidden.has(pr.id)}
                  onChange={(e) => {
                    const next = new Set(hidden);
                    if (e.target.checked) next.delete(pr.id);
                    else next.add(pr.id);
                    // Keep at least one process visible.
                    if (next.size < project.processes.length) setHidden(next);
                  }}
                />
                <span style={{ color: procColor(pr) }}>{pr.kind === "load" ? "▲" : "▼"}</span>
                {processName(pr, t)}
              </label>
            ))}
            <span className="small muted">{t("summary.legendHint")}</span>
          </div>
        )}
        {errors.map((error, i) => (
          <p key={i} className="error small" role="alert">
            {error}
          </p>
        ))}
        <div className="table-scroll">
          <table className="summary-table">
            <thead>
              <tr>
                {tableColumns.map((c) => (
                  <th key={c.head}>
                    <Rich text={c.head} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tab.id} onClick={() => setActive(r.tab.id)} title={t("summary.open")}>
                  {tableColumns.map((c) => (
                    <td key={c.head}>{c.get(r)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <GlobalFitPanel project={project} />

      <div className="figure-grid">
        <PlotCard
          title={t("summary.sigmaApparent")}
          name="summary_conductivity_apparent"
          csv={() => trendCsv(sigmaApp, "sigma/mS cm-1")}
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
          csv={() => trendCsv(sigma, "sigma/mS cm-1")}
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
          csv={() => trendCsv(res, "R/Ohm")}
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
          csv={() => trendCsv(eps, "eps_r")}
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
          csv={() => trendCsv(cap, "C/F")}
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
          csv={() => trendCsv(frac, "fraction/%")}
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
              key={nyqView}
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
          title={
            <span title={t(`drt.${drtMode}Hint`)}>
              {t("summary.drt")} · {t(`drt.${drtMode}`)}
            </span>
          }
          name={`summary_drt_${drtMode}`}
          controls={<DrtSwitch mode={drtMode} onChange={setDrtMode} />}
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
              emptyText={t("plot.empty")}
            />
          )}
        </PlotCard>
      </div>
    </div>
  );
}
