import {
  specValues,
  toModelParams,
  resizeContacts,
  type Counterfactuals,
  type FitProgress,
  type Structure,
} from "@eis/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { ModelEditor } from "../editor/ModelEditor.tsx";
import { useT } from "../i18n/index.ts";
import { EisFigures, type EisFigureData } from "../plot/EisFigures.tsx";
import { useDrtMode } from "../plot/DrtSwitch.tsx";
import { formatSi } from "../plot/ticks.ts";
import {
  tabFrequencies,
  effectiveEndCorrection,
  fittedTabPatch,
  tabModelOptions,
  tabTitle,
  updateTab,
  type PressureTab,
} from "../state/project.ts";
import type { SimulateResult } from "../worker/compute.ts";
import { counterfactualsAsync, fitAsync, simulateAsync } from "../worker/client.ts";
import { DataFitPanel } from "./DataFitPanel.tsx";
import { NumInput, ParamForm } from "./ParamForm.tsx";
import { CrackPanel } from "./CrackPanel.tsx";
import { ElectrodePanel } from "./ElectrodePanel.tsx";

function fileStem(tab: PressureTab): string {
  return tabTitle(tab).replace(/[^\w.-]+/g, "_");
}

export function PressureTabView({ tab }: { tab: PressureTab }) {
  const t = useT();
  const [sim, setSim] = useState<SimulateResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<FitProgress | null>(null);
  const [fitError, setFitError] = useState<string | null>(null);
  const [showCurrent, setShowCurrent] = useState(false);
  const [currentF, setCurrentF] = useState(1e3);
  const [drtMode, setDrtMode] = useDrtMode();
  const cancelRef = useRef<(() => void) | null>(null);
  const reqRef = useRef(0);

  // Parameters for display: live fit progress overrides the stored values.
  const values = progress?.values ?? specValues(tab.specs);
  // Same mapping as the CLI (@eis/project), so both compute under the same conditions.
  const opts = tabModelOptions(tab);
  const params = toModelParams(values, opts);
  const paramsKey = JSON.stringify(params);
  const freq = useMemo(() => tabFrequencies(tab), [tab.data]);

  useEffect(() => {
    const id = ++reqRef.current;
    const timer = setTimeout(() => {
      simulateAsync({
        structure: tab.structure,
        params,
        freq,
        measured: tab.data,
        lambda: tab.drtLambda,
        currentAt: showCurrent ? currentF : null,
        drtMode,
      })
        .then((r) => {
          if (id === reqRef.current) {
            setSim(r);
            setSimError(null);
          }
        })
        .catch((e: Error) => id === reqRef.current && setSimError(e.message));
    }, 120);
    return () => {
      clearTimeout(timer);
      reqRef.current++;
    };
    // params is captured through paramsKey.
  }, [tab.structure, paramsKey, freq, tab.data, tab.drtLambda, showCurrent, currentF, drtMode]);

  // Counterfactual resistances: one DC solve per subset of the mechanisms, so
  // they run as their own cancellable job and pause while a fit is running.
  const [cf, setCf] = useState<{
    structure: Structure;
    paramsKey: string;
    value: Counterfactuals;
  } | null>(null);
  useEffect(() => {
    if (busy) return;
    // A superseded or cancelled job must not touch the results kept on screen.
    let live = true;
    let job: ReturnType<typeof counterfactualsAsync> | null = null;
    const timer = setTimeout(() => {
      job = counterfactualsAsync(tab.structure, params);
      job.promise
        .then((value) => live && setCf({ structure: tab.structure, paramsKey, value }))
        .catch(() => live && setCf(null));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
      job?.cancel();
    };
    // params is captured through paramsKey.
  }, [tab.structure, paramsKey, busy]);

  useEffect(() => () => cancelRef.current?.(), []);

  const runFit = () => {
    if (!tab.data) return;
    setBusy(true);
    setFitError(null);
    setProgress(null);
    const start = specValues(tab.specs);
    const job = fitAsync(
      {
        structure: tab.structure,
        specs: tab.specs,
        opts,
        data: tab.data,
        settings: { ...tab.fit },
      },
      setProgress,
    );
    cancelRef.current = job.cancel;
    job.promise
      .then(({ result, metrics }) => {
        updateTab(tab.id, (cur) =>
          fittedTabPatch(cur, tab, result, metrics, start, new Date().toISOString()),
        );
      })
      .catch((e: Error) => {
        if (e.message !== "cancelled") setFitError(e.message);
      })
      .finally(() => {
        setBusy(false);
        setProgress(null);
        cancelRef.current = null;
      });
  };

  const figData: EisFigureData = useMemo(
    () => ({
      measured: tab.data ?? undefined,
      model: sim?.model,
      drtMeasured: sim?.drtMode === drtMode ? (sim.drtMeasured ?? undefined) : undefined,
      drtModel: sim?.drtMode === drtMode ? sim.drtModel : undefined,
      metrics: sim?.metrics,
      rs: params.rs,
      area: tab.specs.area.value,
      thickness: tab.specs.thickness.value,
    }),
    [tab.data, sim, tab.specs.area.value, tab.specs.thickness.value, drtMode],
  );

  const fLo = Math.min(...freq);
  const fHi = Math.max(...freq);

  return (
    <div className="workspace">
      <div className="workspace-left">
        <section className="card tab-header">
          <div className="form-row">
            <label className="inline">
              {t("tab.pressure")}
              <NumInput
                value={tab.pressure}
                width={70}
                onCommit={(v) => updateTab(tab.id, { pressure: v })}
              />
              MPa
            </label>
            <label className="inline grow">
              {t("tab.label")}
              <input
                type="text"
                value={tab.label}
                placeholder={`${tab.pressure} MPa`}
                onChange={(e) => updateTab(tab.id, { label: e.target.value })}
              />
            </label>
          </div>
        </section>
        <div data-tour="editor">
          <ModelEditor
            key={tab.id}
            tabId={tab.id}
            structure={tab.structure}
            onChange={(s: Structure, cellsPerParticle?: number) =>
              updateTab(tab.id, (cur) => ({
                structure: s,
                result: null,
                ...(cellsPerParticle !== undefined ? { cellsPerParticle } : {}),
                ...(cur.electrodes ? { electrodes: resizeContacts(cur.electrodes, s.nx) } : {}),
              }))
            }
            cellsPerParticle={tab.cellsPerParticle}
            autoGb={tab.autoGb}
            underlay={tab.underlay}
            onUnderlayChange={(u) => updateTab(tab.id, { underlay: u })}
            current={showCurrent ? sim?.current : null}
            name={fileStem(tab)}
            electrodes={tab.electrodes}
            endCorrection={effectiveEndCorrection(tab)}
            particleSize={tab.specs.particleSize.value}
          />
        </div>
        <section className="card current-card">
          <div className="form-row">
            <label className="inline">
              <input
                type="checkbox"
                checked={showCurrent}
                onChange={(e) => setShowCurrent(e.target.checked)}
              />
              <span title={t("current.hint")}>{t("current.show")}</span>
            </label>
            <label className="inline grow">
              <input
                type="range"
                min={Math.log10(fLo)}
                max={Math.log10(fHi)}
                step={0.05}
                value={Math.log10(Math.min(fHi, Math.max(fLo, currentF)))}
                disabled={!showCurrent}
                onChange={(e) => setCurrentF(Math.pow(10, Number(e.target.value)))}
              />
              <span className="num">{formatSi(currentF, "Hz")}</span>
            </label>
          </div>
          <p className="hint small muted">{t("current.hint")}</p>
        </section>
        <CrackPanel tab={tab} busy={busy} />
        <ElectrodePanel tab={tab} busy={busy} />
        <ParamForm tab={tab} busy={busy} />
      </div>
      <div className="workspace-right">
        <DataFitPanel
          tab={tab}
          busy={busy}
          progress={progress}
          metrics={sim?.metrics ?? null}
          counterfactuals={cf?.value ?? null}
          counterfactualsStale={!cf || cf.structure !== tab.structure || cf.paramsKey !== paramsKey}
          onFit={runFit}
          onCancel={() => cancelRef.current?.()}
          error={fitError ?? simError}
        />
        <div data-tour="plots">
          <EisFigures
            data={figData}
            name={fileStem(tab)}
            drtMode={drtMode}
            onDrtMode={setDrtMode}
          />
        </div>
      </div>
    </div>
  );
}
