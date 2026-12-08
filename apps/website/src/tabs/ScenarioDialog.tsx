import {
  specValues,
  toModelParams,
  type ScenarioId,
  type ScenarioOptions,
  type Structure,
} from "@eis/core";
import { useEffect, useMemo, useState } from "react";
import { useT, type MessageKey } from "../i18n/index.ts";
import { CompareFigures, type CompareItem } from "../plot/CompareFigures.tsx";
import { CATEGORICAL } from "../plot/palette.ts";
import {
  addVariantTabs,
  tabFrequencies,
  tabModelOptions,
  tabTitle,
  type PressureTab,
} from "../state/project.ts";
import { scenariosAsync, type ScenarioRun } from "../worker/client.ts";
import { ohm } from "./CounterfactualTable.tsx";
import { NumInput } from "./ParamForm.tsx";

export const SCENARIO_NAME: Record<ScenarioId, MessageKey> = {
  reference: "sc.id.reference",
  void: "sc.id.void",
  crack: "sc.id.crack",
  interphase: "sc.id.interphase",
  voidInterphase: "sc.id.voidInterphase",
  voidCrackInterphase: "sc.id.voidCrackInterphase",
};

const REFERENCE_COLOR = "#888888";

interface Inputs {
  /** Percent. */
  increase: number;
  seed: number;
  clusters: number;
  /** Percent of the height. */
  depth: number;
}

export function scenarioOptions(i: Inputs): ScenarioOptions {
  return {
    increase: i.increase / 100,
    seed: i.seed,
    voidClusters: i.clusters,
    crackDepth: i.depth / 100,
  };
}

/** Number with up to three significant digits, kept on one line. */
const pct = (v: number) => (Number.isFinite(v) ? `${Number((100 * v).toPrecision(3))} %` : "—");

/**
 * The tab's sample with contact loss, a crack, an interphase and their
 * combinations, each raising the DC resistance by about the same amount over a
 * reference with full contact; the spectra are overlaid to compare.
 */
export function ScenarioDialog({ tab, onClose }: { tab: PressureTab; onClose: () => void }) {
  const t = useT();
  const [inputs, setInputs] = useState<Inputs>({ increase: 30, seed: 1, clusters: 3, depth: 50 });
  const [res, setRes] = useState<{
    key: string;
    structure: Structure;
    run?: ScenarioRun;
    error?: string;
  } | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const params = toModelParams(specValues(tab.specs), tabModelOptions(tab));
  const freq = useMemo(() => tabFrequencies(tab), [tab.data]);
  const key = JSON.stringify([params, inputs, tab.drtLambda, freq.length, freq[0], freq.at(-1)]);

  useEffect(() => {
    let live = true;
    let job: ReturnType<typeof scenariosAsync> | null = null;
    const structure = tab.structure;
    const timer = setTimeout(() => {
      job = scenariosAsync(structure, params, scenarioOptions(inputs), freq, tab.drtLambda);
      job.promise
        .then((run) => live && setRes({ key, structure, run }))
        .catch((err: Error) => {
          if (live && err.message !== "cancelled") setRes({ key, structure, error: err.message });
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
      job?.cancel();
    };
    // params, inputs and freq are captured through key.
  }, [tab.structure, key]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const current = res && res.key === key && res.structure === tab.structure ? res : null;
  // The last result stays visible (dimmed) while the next one is computed.
  const shown = res?.run ?? null;
  const stale = !current;
  const items = useMemo<CompareItem[]>(
    () =>
      shown
        ? shown.scenarios.map((sc, i) => ({
            label: t(SCENARIO_NAME[sc.id]),
            color: i === 0 ? REFERENCE_COLOR : CATEGORICAL[(i - 1) % CATEGORICAL.length],
            dash: i === 0 ? "5 3" : undefined,
            z: { freq: shown.freq, re: shown.spectra[i].re, im: shown.spectra[i].im },
            drt: shown.drt[i],
          }))
        : [],
    [shown, t],
  );
  const set = (patch: Partial<Inputs>) => setInputs((cur) => ({ ...cur, ...patch }));
  const nx = tab.structure.nx;

  const addTabs = () => {
    if (!current?.run) return;
    const ok = addVariantTabs(
      tab.id,
      t("sc.process", { pct: String(inputs.increase), tab: tabTitle(tab) }),
      current.run.scenarios.map((sc) => ({
        label: t(SCENARIO_NAME[sc.id]),
        structure: sc.structure,
        params: sc.params,
      })),
    );
    if (ok) onClose();
    else setAddError(t("sc.addFull"));
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal explain scenarios"
        role="dialog"
        aria-modal="true"
        aria-labelledby="scenario-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onb-top">
          <h2 id="scenario-title">{t("sc.title")}</h2>
          <button
            type="button"
            className="btn small"
            onClick={onClose}
            aria-label={t("explain.close")}
          >
            ×
          </button>
        </div>
        <p className="small muted">{t("sc.lead")}</p>

        <div className="sc-inputs">
          <label className="inline">
            {t("sc.increase")}
            <NumInput
              value={inputs.increase}
              accept={(v) => v >= 0 && v <= 1000}
              onCommit={(v) => set({ increase: v })}
              width={64}
              ariaLabel={t("sc.increase")}
            />
            %
          </label>
          <label className="inline" title={t("sc.seedHint")}>
            {t("sc.seed")}
            <NumInput
              value={inputs.seed}
              accept={(v) => Number.isInteger(v) && v >= 0 && v <= 2 ** 31 - 1}
              onCommit={(v) => set({ seed: v })}
              width={64}
              ariaLabel={t("sc.seed")}
            />
          </label>
          <label className="inline" title={t("sc.clustersHint")}>
            {t("sc.clusters")}
            <NumInput
              value={inputs.clusters}
              accept={(v) => Number.isInteger(v) && v >= 1 && v <= nx}
              onCommit={(v) => set({ clusters: v })}
              width={52}
              ariaLabel={t("sc.clusters")}
            />
          </label>
          <label className="inline" title={t("sc.depthHint")}>
            {t("sc.depth")}
            <NumInput
              value={inputs.depth}
              accept={(v) => v >= 0 && v <= 100}
              onCommit={(v) => set({ depth: v })}
              width={52}
              ariaLabel={t("sc.depth")}
            />
            %
          </label>
          <span className="muted small" role="status">
            {stale ? t("sc.running") : ""}
          </span>
        </div>

        {current?.error && <p className="error">{current.error}</p>}

        {shown && (
          <div className={`counterfactuals${stale ? " stale" : ""}`} aria-busy={stale}>
            <div className="cf-scroll">
              <table className="param-table cf-table">
                <thead>
                  <tr>
                    <th>{t("sc.scenario")}</th>
                    <th>{t("sc.r")}</th>
                    <th title={t("sc.deltaHint")}>{t("sc.delta")}</th>
                    <th>{t("sc.gaps")}</th>
                    <th>{t("sc.crackFaces")}</th>
                    <th title={t("sc.rAHint")}>{t("sc.rA")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.scenarios.map((sc, i) => (
                    <tr key={sc.id}>
                      <th scope="row">
                        <span className="sc-swatch" style={{ background: items[i]?.color }} />
                        {t(SCENARIO_NAME[sc.id])}
                      </th>
                      <td>{ohm(sc.r)}</td>
                      <td>
                        {sc.id === "reference" ? (
                          "—"
                        ) : (
                          <>
                            {ohm(sc.deltaR)}{" "}
                            <span className="muted">
                              ({sc.target > 0 ? pct(sc.deltaR / sc.target) : "—"})
                            </span>
                          </>
                        )}
                      </td>
                      <td>
                        {sc.gapColumns} / {shown.scenarios[0].structure.nx}
                      </td>
                      <td>{sc.crackFaces}</td>
                      <td>
                        {sc.interphaseRA > 0
                          ? `${Number((sc.interphaseRA * 1e4).toPrecision(3))} Ω cm²`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              {t("sc.target", {
                target: ohm(shown.scenarios[0].target),
                r: ohm(shown.scenarios[0].r),
              })}
            </p>
            <CompareFigures
              items={items}
              area={tab.specs.area.value}
              thickness={tab.specs.thickness.value}
              name={`${tabTitle(tab).replace(/[^\w.-]+/g, "_")}_scenarios`}
            />
          </div>
        )}

        <p className="small muted">{t("sc.hint")}</p>
        <div className="sc-actions">
          {addError && <span className="error small">{addError}</span>}
          <button
            type="button"
            className="btn primary"
            onClick={addTabs}
            disabled={!current?.run}
            title={t("sc.addHint")}
          >
            {t("sc.add")}
          </button>
        </div>
      </div>
    </div>
  );
}
