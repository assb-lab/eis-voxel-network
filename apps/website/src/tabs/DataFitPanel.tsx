import {
  freeParams,
  parseImpedance,
  resizeContacts,
  structuralDegeneracies,
  specValues,
  type Counterfactuals,
  type FitProgress,
  type Macroscopic,
  type Weighting,
} from "@eis/core";
import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import { bulkOutsideBand } from "../lib/interpretation.ts";
import { formatSi } from "../plot/ticks.ts";
import { GB_AREAL, PARAM_META, fmtNum, symbolList } from "../state/params.ts";
import { getProject, updateTab, spectrumPointCount, type PressureTab } from "../state/project.ts";
import { checkSpectrumSize, MAX_PROJECT_POINTS, MAX_FIT_ITERATIONS } from "../state/limits.ts";
import { CounterfactualTable } from "./CounterfactualTable.tsx";
import { NumInput } from "./ParamForm.tsx";

export async function readSpectrumFile(file: File) {
  const text = await file.text();
  const p = parseImpedance(text);
  checkSpectrumSize(p.freq.length);
  return { data: { freq: p.freq, re: p.re, im: p.im, fileName: file.name }, warnings: p.warnings };
}

function fmtCondition(k: number): string {
  return Number.isFinite(k) ? k.toPrecision(2) : "∞";
}

export function MetricsTable({ m, t }: { m: Macroscopic; t: ReturnType<typeof useT> }) {
  const rows: [string, string][] = [
    [t("metric.rTotal"), formatSi(m.rTotal, "Ω")],
    [t("metric.rBulk"), formatSi(m.rBulk, "Ω")],
    [t("metric.rGb"), formatSi(m.rGb, "Ω")],
    // Only with electrode interphase or charge transfer (0 without them).
    ...(m.rInterface !== 0
      ? ([[t("metric.rInterface"), formatSi(m.rInterface, "Ω")]] as [string, string][])
      : []),
    [t("metric.sigmaTotal"), `${fmtNum(m.sigmaTotal * 10, 3)} mS cm⁻¹`],
    [t("metric.sigmaBulk"), `${fmtNum(m.sigmaBulkApparent * 10, 3)} mS cm⁻¹`],
    [t("metric.sigmaGb"), `${fmtNum(m.sigmaGbApparent * 10, 3)} mS cm⁻¹`],
    [t("metric.cGeo"), formatSi(m.cGeo, "F")],
    [t("metric.voidFraction"), `${(m.voidFraction * 100).toFixed(1)} %`],
  ];
  return (
    <table className="kv-table">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <th scope="row" title={k === t("metric.sigmaGb") ? t("metric.sigmaGbHint") : undefined}>
              {k}
            </th>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DataFitPanel({
  tab,
  busy,
  progress,
  metrics,
  counterfactuals = null,
  counterfactualsStale = false,
  onFit,
  onCancel,
  error,
}: {
  tab: PressureTab;
  busy: boolean;
  progress: FitProgress | null;
  metrics: Macroscopic | null;
  /** DC resistances without each degradation mechanism (none when the model has none). */
  counterfactuals?: Counterfactuals | null;
  /** The counterfactuals belong to earlier inputs and are being recomputed. */
  counterfactualsStale?: boolean;
  onFit: () => void;
  onCancel: () => void;
  error: string | null;
}) {
  const t = useT();
  const [msg, setMsg] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const load = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { data, warnings } = await readSpectrumFile(file);
      if (spectrumPointCount(getProject(), tab.id) + data.freq.length > MAX_PROJECT_POINTS)
        throw new Error(`A project may contain at most ${MAX_PROJECT_POINTS} spectrum points`);
      updateTab(tab.id, (cur) => ({
        data,
        result: null,
        fit: { ...cur.fit, fMin: 0, fMax: Infinity },
      }));
      setMsg(warnings.length ? warnings.join(" ") : null);
    } catch (err) {
      setMsg(`${t("data.error")}: ${(err as Error).message}`);
    }
  };

  const data = tab.data;
  const fMinData = data ? Math.min(...data.freq) : 0;
  const fMaxData = data ? Math.max(...data.freq) : 0;
  const nInRange = data
    ? data.freq.filter((f) => f >= tab.fit.fMin && f <= tab.fit.fMax).length
    : 0;
  const prev = (() => {
    const p = getProject();
    const i = p.tabs.findIndex((x) => x.id === tab.id);
    return i > 0 ? p.tabs[i - 1] : null;
  })();
  const r = tab.result;
  const degenerate = structuralDegeneracies(freeParams(tab.specs, tab.useCpe), tab.structure, tab);
  const undetermined = new Set(r?.identifiability?.degenerate.flat() ?? []);
  const available = data
    ? data.freq.filter((f) => f >= tab.fit.fMin && f <= tab.fit.fMax)
    : [0.1, 1e7];
  const outside = bulkOutsideBand(specValues(tab.specs), available);
  const freeEpsBulk = freeParams(tab.specs, tab.useCpe).includes("epsBulk");

  return (
    <section
      className={`card data-card ${dragOver ? "drag-over" : ""}`}
      data-tour="data"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void load(e.dataTransfer.files[0]);
      }}
    >
      <h2>{t("data.title")}</h2>
      <div className="form-row">
        <label className="btn small file-btn primary">
          {t("data.load")}
          <input
            type="file"
            accept=".csv,.txt,.tsv,.dat,.mpt,.z,text/plain,text/csv"
            onChange={(e) => {
              void load(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {data ? (
          <>
            <span className="small ellipsis" title={data.fileName}>
              {data.fileName}
            </span>
            <span className="muted small">
              {t("data.points", { n: data.freq.length })} · {formatSi(fMinData, "Hz")} –{" "}
              {formatSi(fMaxData, "Hz")}
            </span>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => updateTab(tab.id, { data: null, result: null })}
            >
              {t("data.remove")}
            </button>
          </>
        ) : (
          <span className="muted small">{t("data.dropHint")}</span>
        )}
      </div>
      {msg && <p className="small warn">{msg}</p>}

      <div className="form-row">
        <label className="inline">
          <Rich text="$f$_{min}" />
          <NumInput
            value={tab.fit.fMin}
            width={72}
            disabled={busy}
            accept={(v) => v >= 0}
            // Moving one end past the other drags it along.
            onCommit={(v) =>
              updateTab(tab.id, (c) => ({
                fit: { ...c.fit, fMin: v, fMax: Math.max(c.fit.fMax, v) },
              }))
            }
          />
          Hz
        </label>
        <label className="inline">
          <Rich text="$f$_{max}" />
          <NumInput
            value={Number.isFinite(tab.fit.fMax) ? tab.fit.fMax : fMaxData || 1e7}
            width={72}
            disabled={busy}
            accept={(v) => v > 0}
            onCommit={(v) =>
              updateTab(tab.id, (c) => ({
                fit: { ...c.fit, fMax: v, fMin: Math.min(c.fit.fMin, v) },
              }))
            }
          />
          Hz
        </label>
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={() => updateTab(tab.id, (c) => ({ fit: { ...c.fit, fMin: 0, fMax: Infinity } }))}
        >
          {t("fit.allRange")}
        </button>
        {data && <span className="muted small">{t("fit.inRange", { n: nInRange })}</span>}
      </div>
      <div className="form-row">
        <label className="inline">
          {t("fit.weighting")}
          <select
            value={tab.fit.weighting}
            disabled={busy}
            onChange={(e) =>
              updateTab(tab.id, (c) => ({
                fit: { ...c.fit, weighting: e.target.value as Weighting },
              }))
            }
          >
            <option value="modulus">{t("fit.weighting.modulus")}</option>
            <option value="proportional">{t("fit.weighting.proportional")}</option>
            <option value="unit">{t("fit.weighting.unit")}</option>
          </select>
        </label>
        <label className="inline">
          {t("fit.maxIter")}
          <input
            type="number"
            min={1}
            max={MAX_FIT_ITERATIONS}
            value={tab.fit.maxIterations}
            disabled={busy}
            onChange={(e) =>
              updateTab(tab.id, (c) => ({
                fit: {
                  ...c.fit,
                  maxIterations: Math.min(
                    MAX_FIT_ITERATIONS,
                    Math.max(1, Math.round(Number(e.target.value) || 1)),
                  ),
                },
              }))
            }
            style={{ width: 60 }}
          />
        </label>
        <label className="inline" title={t("drt.lambdaHint")}>
          DRT <Rich text="$λ$" />
          <NumInput
            value={tab.drtLambda}
            width={60}
            onCommit={(v) => updateTab(tab.id, { drtLambda: Math.max(1e-12, v) })}
          />
        </label>
      </div>
      {degenerate.map((g) => (
        <p key={g.id} className="small warn">
          ⚠ <Rich text={t(`fit.degenerate.${g.id}`)} />
        </p>
      ))}
      {outside !== null && freeEpsBulk && (
        <p className="small warn" title={t("fit.bulkBandHint")}>
          ⚠ {t("fit.bulkOutsideBand", { f: formatSi(outside, "Hz") })}
        </p>
      )}
      <div className="form-row">
        {busy ? (
          <button type="button" className="btn" onClick={onCancel}>
            {t("fit.cancel")}
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={!data || nInRange < 3}
            onClick={onFit}
            data-tour="fit"
          >
            ▶ {t("fit.run")}
          </button>
        )}
        {busy && progress && (
          <span className="small muted">
            {t("fit.progress", { i: progress.iteration, chi2: progress.chi2.toExponential(3) })}
          </span>
        )}
        {busy && !progress && <span className="small muted">{t("fit.starting")}</span>}
        {!busy && prev && (
          <button
            type="button"
            className="btn small"
            title={t("fit.fromPrevHint")}
            onClick={() =>
              updateTab(tab.id, {
                specs: structuredClone(prev.specs),
                cellsPerParticle: prev.cellsPerParticle,
                autoGb: prev.autoGb,
                useCpe: prev.useCpe,
                // The fitted values belong to the same circuit, so copy its options too.
                endCorrection: prev.endCorrection,
                crack: prev.crack && { ...prev.crack },
                electrodes:
                  prev.electrodes &&
                  resizeContacts(structuredClone(prev.electrodes), tab.structure.nx),
              })
            }
          >
            {t("fit.fromPrev")}
          </button>
        )}
      </div>
      {error && <p className="small error">{error}</p>}

      <div className="results-grid">
        {r && (
          <div className="fit-result">
            <h3>
              {t("fit.result")}{" "}
              <span className={r.converged ? "ok small" : "warn small"}>
                {r.converged ? t("fit.converged") : t("fit.notConverged")}
              </span>
            </h3>
            <p className="small muted">
              χ² = {r.chi2.toExponential(3)} · {t("fit.iterations", { n: r.iterations })} ·{" "}
              {t("data.points", { n: r.points })}
              {r.identifiability && (
                <> · {t("fit.condition", { k: fmtCondition(r.identifiability.condition) })}</>
              )}
            </p>
            {r.identifiability?.degenerate.map((keys) => (
              <p key={keys.join()} className="small warn">
                ⚠ <Rich text={t("fit.degenerateResult", { keys: symbolList(keys) })} />
              </p>
            ))}
            <table className="kv-table">
              <tbody>
                {PARAM_META.filter((m) => r.stdErr[m.key] !== undefined).map((m) => (
                  <tr key={m.key}>
                    <th scope="row">
                      <Rich text={m.symbol} />
                    </th>
                    <td>
                      {fmtNum(r.values[m.key] / m.factor, 4)}
                      {Number.isFinite(r.stdErr[m.key]) && (
                        <span className="muted"> ± {fmtNum(r.stdErr[m.key]! / m.factor, 2)}</span>
                      )}
                      {undetermined.has(m.key) && (
                        <span className="warn" title={t("fit.undeterminedHint")}>
                          {" "}
                          ({t("fit.undetermined")})
                        </span>
                      )}{" "}
                      <span className="muted">{m.unit}</span>
                    </td>
                  </tr>
                ))}
                {r.gbAreal &&
                  (["rGbA", "cGbA"] as const).map((k) => {
                    const meta = GB_AREAL[k];
                    const e = r.gbAreal![k];
                    return (
                      <tr key={k} title={t("param.arealHint")}>
                        <th scope="row">
                          <Rich text={meta.symbol} />
                        </th>
                        <td>
                          {fmtNum(e.value / meta.factor, 4)}
                          {Number.isFinite(e.err) && e.err > 0 && (
                            <span className="muted"> ± {fmtNum(e.err / meta.factor, 2)}</span>
                          )}
                          {Number.isNaN(e.err) && (
                            <span className="warn" title={t("fit.undeterminedHint")}>
                              {" "}
                              ({t("fit.undetermined")})
                            </span>
                          )}{" "}
                          <span className="muted">{meta.unit}</span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() =>
                updateTab(tab.id, (c) => {
                  const specs = { ...c.specs };
                  for (const m of PARAM_META)
                    specs[m.key] = { ...specs[m.key], value: r.start[m.key] };
                  return { specs, result: null };
                })
              }
            >
              {t("fit.revert")}
            </button>
          </div>
        )}

        {metrics && (
          <div className="fit-result">
            <h3>{t("metric.title")}</h3>
            <MetricsTable m={metrics} t={t} />
          </div>
        )}
        {counterfactuals && counterfactuals.mechanisms.length > 0 && (
          <div className="fit-result">
            <CounterfactualTable cf={counterfactuals} stale={counterfactualsStale} />
          </div>
        )}
      </div>
    </section>
  );
}
