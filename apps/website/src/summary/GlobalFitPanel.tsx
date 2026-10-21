import {
  PARAM_KEYS,
  type GlobalFitProgress,
  type GlobalFitResult,
  type GlobalFitTab,
  type ParamKey,
  type ParamMode,
  type ParamSpecs,
} from "@eis/core";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import { GB_AREAL, META_BY_KEY, PARAM_META, fmtNum } from "../state/params.ts";
import {
  effectiveEndCorrection,
  getProject,
  sameFitInputs,
  tabTitle,
  updateTab,
  type PressureTab,
  type Project,
} from "../state/project.ts";
import { processName } from "../tabs/TabBar.tsx";
import { globalFitAsync } from "../worker/client.ts";

type Mode = ParamMode | "fixed";

/** Material constants shared, electrode terms per tab, everything else fixed. */
export function defaultModes(useCpe: boolean): Record<ParamKey, Mode> {
  const m = {} as Record<ParamKey, Mode>;
  for (const k of PARAM_KEYS) m[k] = "fixed";
  for (const k of ["sigmaBulk", "epsBulk", "sigmaGb", "epsGb"] as const) m[k] = "shared";
  m.rs = "individual";
  if (useCpe) m.cpeQ = m.cpeN = "individual";
  return m;
}

/** What the fit sees of a pressure tab. */
export function globalTab(tab: PressureTab): GlobalFitTab {
  return {
    structure: tab.structure,
    specs: tab.specs,
    opts: {
      cellsPerParticle: tab.cellsPerParticle,
      autoGb: tab.autoGb,
      useCpe: tab.useCpe,
      electrodes: tab.electrodes,
      endCorrection: effectiveEndCorrection(tab),
    },
    data: tab.data!,
    settings: { ...tab.fit },
  };
}

/** Weighted SSR of a tab's own fit, recovered from its χ² (approximate: rank ≈ fitted parameters). */
export function individualSsr(tab: PressureTab): number | null {
  const r = tab.result;
  if (!r) return null;
  const p = Object.keys(r.stdErr).length;
  return r.chi2 * Math.max(1, 2 * r.points - p);
}

interface Done {
  result: GlobalFitResult;
  tabIds: string[];
  /** Parameters before "apply", to undo it. */
  before: Record<string, ParamSpecs> | null;
  source: PressureTab[];
  modes: Record<ParamKey, Mode>;
  maxIterations: number;
}

/** A result cannot be applied to edited/replaced spectra or model inputs. */
export function globalResultIsCurrent(project: Project, source: PressureTab[]): boolean {
  return source.every((old) => {
    const current = project.tabs.find((tab) => tab.id === old.id);
    return !!current && sameFitInputs(old, current);
  });
}

export function GlobalFitPanel({ project }: { project: Project }) {
  const t = useT();
  const withData = project.tabs.filter((x) => x.data);
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(withData.map((x) => x.id)),
  );
  const chosen = withData.filter((x) => selected.has(x.id));
  const [modes, setModes] = useState<Record<ParamKey, Mode>>(() =>
    defaultModes(withData.some((x) => x.useCpe)),
  );
  const [maxIter, setMaxIter] = useState(100);
  const [running, setRunning] = useState<{ cancel: () => void } | null>(null);
  const [progress, setProgress] = useState<GlobalFitProgress | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<{ cancel: () => void } | null>(null);
  useEffect(() => () => active.current?.cancel(), []);

  const fitted = PARAM_KEYS.filter((k) => modes[k] !== "fixed");
  const run = () => {
    setError(null);
    setDone(null);
    setProgress(null);
    const req = {
      tabs: chosen.map(globalTab),
      modes: Object.fromEntries(fitted.map((k) => [k, modes[k]])) as Partial<
        Record<ParamKey, ParamMode>
      >,
      maxIterations: maxIter,
    };
    const ids = chosen.map((x) => x.id);
    const source = [...chosen];
    const job = globalFitAsync(req, setProgress);
    active.current = job;
    setRunning(job);
    job.promise
      .then((result) => {
        if (globalResultIsCurrent(getProject(), source))
          setDone({ result, tabIds: ids, before: null, source, modes, maxIterations: maxIter });
        else setError(t("global.stale"));
      })
      .catch((err: Error) => err.message !== "cancelled" && setError(err.message))
      .finally(() => {
        active.current = null;
        setRunning(null);
      });
  };

  const tabOf = (id: string) => project.tabs.find((x) => x.id === id);
  // Pressures repeat across loading and unloading: name the process too.
  const nameOf = (tab: PressureTab) => {
    const pr = project.processes.find((x) => x.id === tab.processId);
    return project.processes.length > 1 && pr
      ? `${processName(pr, t)} · ${tabTitle(tab)}`
      : tabTitle(tab);
  };
  const label = (s: string) => {
    const [key, at] = s.split("@") as [ParamKey, string | undefined];
    const sym = META_BY_KEY[key]?.symbol ?? key;
    const tab = at !== undefined && done ? tabOf(done.tabIds[Number(at)]) : undefined;
    return tab ? `${sym} (${nameOf(tab)})` : sym;
  };

  const apply = () => {
    if (!done || !currentDone || !globalResultIsCurrent(getProject(), done.source)) return;
    const before: Record<string, ParamSpecs> = {};
    done.tabIds.forEach((id, i) => {
      const tab = tabOf(id);
      if (!tab) return;
      before[id] = tab.specs;
      const v = done.result.values[i];
      updateTab(id, (cur) => {
        const specs = { ...cur.specs };
        for (const k of PARAM_KEYS.filter((key) => done.modes[key] !== "fixed"))
          specs[k] = { ...specs[k], value: v[k] };
        return { specs, result: null };
      });
    });
    setDone({
      ...done,
      before,
      source: getProject().tabs.filter((tab) => done.tabIds.includes(tab.id)),
    });
  };
  const undo = () => {
    if (!done?.before || !globalResultIsCurrent(getProject(), done.source)) return;
    for (const [id, specs] of Object.entries(done.before)) updateTab(id, { specs, result: null });
    setDone({
      ...done,
      before: null,
      source: getProject().tabs.filter((tab) => done.tabIds.includes(tab.id)),
    });
  };

  const currentDone =
    done &&
    done.modes === modes &&
    done.maxIterations === maxIter &&
    chosen.map((tab) => tab.id).join() === done.tabIds.join() &&
    globalResultIsCurrent(project, done.source);
  const r = currentDone ? done?.result : undefined;
  const shared = fitted.filter((k) => modes[k] === "shared");
  const individual = fitted.filter((k) => modes[k] === "individual");

  return (
    <section className="card global-fit">
      <h2>{t("global.title")}</h2>
      <p className="hint small muted">{t("global.hint")}</p>

      <div className="global-grid">
        <div>
          <h3>{t("global.tabs")}</h3>
          {project.processes.map((pr) => {
            const tabs = withData.filter((x) => x.processId === pr.id);
            if (!tabs.length) return null;
            return (
              <div key={pr.id} className="form-row">
                <span className="small muted">{processName(pr, t)}:</span>
                {tabs.map((x) => (
                  <label key={x.id} className="inline chip">
                    <input
                      type="checkbox"
                      checked={selected.has(x.id)}
                      disabled={!!running}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) next.add(x.id);
                        else next.delete(x.id);
                        setSelected(next);
                      }}
                    />
                    {tabTitle(x)}
                  </label>
                ))}
              </div>
            );
          })}
          {!withData.length && <p className="small muted">{t("global.noData")}</p>}
        </div>

        <div>
          <h3>{t("global.params")}</h3>
          <div className="table-scroll">
            <table className="param-table">
              <tbody>
                {PARAM_META.map((m) => (
                  <tr key={m.key}>
                    <th scope="row">
                      <Rich text={m.symbol} />
                      <span className="param-name">{t(m.label)}</span>
                    </th>
                    <td>
                      <select
                        value={modes[m.key]}
                        disabled={!!running}
                        aria-label={t(m.label)}
                        onChange={(e) => setModes({ ...modes, [m.key]: e.target.value as Mode })}
                      >
                        <option value="shared">{t("global.shared")}</option>
                        <option value="individual">{t("global.individual")}</option>
                        <option value="fixed">{t("global.fixed")}</option>
                      </select>
                    </td>
                    <td className="small muted">
                      {modes[m.key] === "shared" && chosen[0]
                        ? `${t("global.start")} ${fmtNum(chosen[0].specs[m.key].value / m.factor, 4)} ${m.unit}`
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="form-row">
        <label className="inline">
          {t("fit.maxIter")}
          <input
            type="number"
            min={1}
            max={500}
            value={maxIter}
            disabled={!!running}
            onChange={(e) =>
              setMaxIter(Math.min(500, Math.max(1, Math.round(Number(e.target.value) || 1))))
            }
            style={{ width: 60 }}
          />
        </label>
        {running ? (
          <button type="button" className="btn" onClick={() => running.cancel()}>
            {t("fit.cancel")}
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            disabled={chosen.length < 2 || !fitted.length}
            onClick={run}
          >
            ▶ {t("global.run", { n: chosen.length })}
          </button>
        )}
        {running && (
          <span className="small muted">
            {progress
              ? t("fit.progress", { i: progress.iteration, chi2: progress.chi2.toExponential(3) })
              : t("fit.starting")}
          </span>
        )}
        {chosen.length < 2 && <span className="small muted">{t("global.needTwo")}</span>}
      </div>
      {error && <p className="small error">{error}</p>}
      {done && !currentDone && <p className="small warn">{t("global.stale")}</p>}
      {done?.before && !currentDone && globalResultIsCurrent(project, done.source) && (
        <button type="button" className="btn small" onClick={undo}>
          {t("global.undo")}
        </button>
      )}

      {r && done && (
        <div className="fit-result">
          <h3>
            {t("global.result")}{" "}
            <span className={r.converged ? "ok small" : "warn small"}>
              {r.converged ? t("fit.converged") : t("fit.notConverged")}
            </span>
          </h3>
          <p className="small muted">
            χ² = {r.chi2.toExponential(3)} · {t("fit.iterations", { n: r.iterations })} ·{" "}
            {t("fit.condition", {
              k: Number.isFinite(r.condition) ? r.condition.toPrecision(2) : "∞",
            })}
          </p>
          {r.degenerate.map((g) => (
            <p key={g.join()} className="small warn">
              ⚠ <Rich text={t("fit.degenerateResult", { keys: g.map(label).join(", ") })} />
            </p>
          ))}
          {shared.length > 0 && (
            <table className="kv-table">
              <tbody>
                {shared.map((k) => {
                  const m = META_BY_KEY[k];
                  const e = r.stdErr[0][k];
                  return (
                    <tr key={k}>
                      <th scope="row">
                        <Rich text={m.symbol} /> ({t("global.shared")})
                      </th>
                      <td>
                        {fmtNum(r.values[0][k] / m.factor, 4)}
                        {e !== undefined && Number.isFinite(e) && (
                          <span className="muted"> ± {fmtNum(e / m.factor, 2)}</span>
                        )}
                        {e !== undefined && Number.isNaN(e) && (
                          <span className="warn"> ({t("fit.undetermined")})</span>
                        )}{" "}
                        <span className="muted">{m.unit}</span>
                      </td>
                    </tr>
                  );
                })}
                {r.gbAreal &&
                  (["rGbA", "cGbA"] as const).map((k) => {
                    const m = GB_AREAL[k];
                    const v = k === "rGbA" ? r.gbAreal!.rGbA : r.gbAreal!.cGbA;
                    const e = k === "rGbA" ? r.gbAreal!.rErr : r.gbAreal!.cErr;
                    return (
                      <tr key={k}>
                        <th scope="row">
                          <Rich text={m.symbol} />
                        </th>
                        <td>
                          {fmtNum(v / m.factor, 4)}
                          {Number.isFinite(e) && e > 0 && (
                            <span className="muted"> ± {fmtNum(e / m.factor, 2)}</span>
                          )}{" "}
                          {Number.isNaN(e) && (
                            <span className="warn"> ({t("fit.undetermined")})</span>
                          )}
                          <span className="muted">{m.unit}</span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          )}

          <div className="table-scroll">
            <table className="summary-table">
              <thead>
                <tr>
                  <th>{t("tab.label")}</th>
                  {individual.map((k) => (
                    <th key={k}>
                      <Rich text={META_BY_KEY[k].symbol} />
                      {META_BY_KEY[k].unit ? ` (${META_BY_KEY[k].unit})` : ""}
                    </th>
                  ))}
                  {r.gbArealByTab &&
                    !r.gbAreal &&
                    (["rGbA", "cGbA"] as const).map((k) => (
                      <th key={k}>
                        <Rich text={GB_AREAL[k].symbol} /> ({GB_AREAL[k].unit})
                      </th>
                    ))}
                  <th>{t("global.ssr")}</th>
                  <th>{t("global.ssrOwn")}</th>
                </tr>
              </thead>
              <tbody>
                {done.tabIds.map((id, i) => {
                  const tab = tabOf(id);
                  const own = tab ? individualSsr(tab) : null;
                  return (
                    <tr key={id}>
                      <td>{tab ? nameOf(tab) : "—"}</td>
                      {individual.map((k) => (
                        <td key={k}>
                          {fmtNum(r.values[i][k] / META_BY_KEY[k].factor, 4)}
                          {Number.isFinite(r.stdErr[i][k]) && (
                            <span className="muted">
                              {" "}
                              ± {fmtNum(r.stdErr[i][k]! / META_BY_KEY[k].factor, 2)}
                            </span>
                          )}
                          {Number.isNaN(r.stdErr[i][k]) && (
                            <span className="warn"> ({t("fit.undetermined")})</span>
                          )}
                        </td>
                      ))}
                      {r.gbArealByTab &&
                        !r.gbAreal &&
                        (["rGbA", "cGbA"] as const).map((k) => {
                          const a = r.gbArealByTab![i];
                          const e = k === "rGbA" ? a.rErr : a.cErr;
                          const m = GB_AREAL[k];
                          return (
                            <td key={k}>
                              {fmtNum(a[k] / m.factor, 4)}
                              {Number.isFinite(e) && (
                                <span className="muted"> ± {fmtNum(e / m.factor, 2)}</span>
                              )}
                              {Number.isNaN(e) && (
                                <span className="warn"> ({t("fit.undetermined")})</span>
                              )}
                            </td>
                          );
                        })}
                      <td>{r.ssr[i].toExponential(3)}</td>
                      <td>{own === null ? "—" : `≈ ${own.toExponential(3)}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="small muted">{t("global.ssrHint")}</p>
          <div className="form-row">
            {done.before ? (
              <button type="button" className="btn small" onClick={undo}>
                {t("global.undo")}
              </button>
            ) : (
              <button type="button" className="btn small primary" onClick={apply}>
                {t("global.apply")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
