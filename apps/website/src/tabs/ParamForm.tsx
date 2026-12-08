import {
  PRESETS,
  areaSpecificGb,
  endCorrectionBlocker,
  type ParamKey,
  type ParamSpec,
  type ParamSpecs,
} from "@eis/core";
import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import {
  GB_AREAL,
  PARAM_META,
  applyPreset,
  fmtNum,
  parseNum,
  type ParamMeta,
} from "../state/params.ts";
import { updateTab, validSpec, type PressureTab } from "../state/project.ts";
import { ModelExplain } from "./ModelExplain.tsx";
import { ScenarioDialog } from "./ScenarioDialog.tsx";

/** Text input that accepts scientific notation and commits on blur / Enter. */
export function NumInput({
  value,
  onCommit,
  accept,
  width = 84,
  disabled,
  ariaLabel,
}: {
  value: number;
  onCommit: (v: number) => void;
  /** Reject values the project could not save and load again. */
  accept?: (v: number) => boolean;
  width?: number;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(fmtNum(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(fmtNum(value));
    setBad(false);
  }, [value]);
  const commit = () => {
    // Display rounding must not change a stored value on an untouched blur.
    if (text === fmtNum(value)) {
      setBad(false);
      return;
    }
    const v = parseNum(text);
    if (v === null || (accept && !accept(v))) {
      setBad(true);
      return;
    }
    setBad(false);
    if (v !== value) onCommit(v);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      className={bad ? "invalid" : undefined}
      value={text}
      disabled={disabled}
      aria-label={ariaLabel}
      style={{ width }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setText(fmtNum(value));
      }}
    />
  );
}

function ParamRow({
  meta,
  spec,
  onChange,
  disabled,
  error,
  undetermined,
}: {
  meta: ParamMeta;
  spec: ParamSpec;
  onChange: (s: ParamSpec) => void;
  disabled?: boolean;
  error?: number;
  /** The last fit could not determine this parameter. */
  undetermined?: boolean;
}) {
  const t = useT();
  const f = meta.factor;
  return (
    <tr className={disabled ? "disabled" : undefined}>
      <th scope="row" title={t(meta.label)}>
        <Rich text={meta.symbol} />
        <span className="param-name">{t(meta.label)}</span>
      </th>
      <td>
        <NumInput
          value={spec.value / f}
          accept={(v) => validSpec(meta.key, { ...spec, value: v * f })}
          onCommit={(v) => onChange({ ...spec, value: v * f })}
          disabled={disabled}
          ariaLabel={t(meta.label)}
        />
        {error !== undefined && Number.isFinite(error) && (
          <span className="stderr" title={t("fit.stdErr")}>
            ±{fmtNum(error / f, 2)}
          </span>
        )}
        {undetermined && (
          <span className="stderr warn" title={t("fit.undeterminedHint")}>
            {t("fit.undetermined")}
          </span>
        )}
      </td>
      <td className="unit">{meta.unit}</td>
      <td className="center">
        <input
          type="checkbox"
          checked={spec.fit}
          disabled={disabled}
          aria-label={t("param.fit")}
          onChange={(e) => onChange({ ...spec, fit: e.target.checked })}
        />
      </td>
      <td>
        <NumInput
          value={spec.min / f}
          width={64}
          disabled={disabled || !spec.fit}
          ariaLabel={t("param.min")}
          accept={(v) => v >= 0}
          // Moving a bound past the other one drags that one along.
          onCommit={(v) => onChange({ ...spec, min: v * f, max: Math.max(spec.max, v * f) })}
        />
      </td>
      <td>
        <NumInput
          value={spec.max / f}
          width={64}
          disabled={disabled || !spec.fit}
          ariaLabel={t("param.max")}
          accept={(v) => v >= 0}
          onCommit={(v) => onChange({ ...spec, max: v * f, min: Math.min(spec.min, v * f) })}
        />
      </td>
    </tr>
  );
}

export function ParamForm({ tab, busy }: { tab: PressureTab; busy: boolean }) {
  const t = useT();
  const setSpec = (k: ParamKey, s: ParamSpec) =>
    updateTab(tab.id, (cur) => ({ specs: { ...cur.specs, [k]: s } as ParamSpecs }));
  const groups: { id: ParamMeta["group"]; title: string }[] = [
    { id: "material", title: t("param.group.material") },
    { id: "geometry", title: t("param.group.geometry") },
    { id: "electrode", title: t("param.group.electrode") },
  ];
  const [explain, setExplain] = useState(false);
  const [scenarios, setScenarios] = useState(false);
  const errors = tab.result?.stdErr ?? {};
  const endBlocker = endCorrectionBlocker(tab.structure, tab);
  const undetermined = new Set(tab.result?.identifiability?.degenerate.flat() ?? []);
  const areal = areaSpecificGb({
    delta: tab.specs.delta.value,
    sigmaGb: tab.specs.sigmaGb.value,
    epsGb: tab.specs.epsGb.value,
  });
  const d = tab.specs.particleSize.value / Math.max(1, tab.cellsPerParticle);

  return (
    <section className="card" data-tour="params">
      <h2>{t("param.title")}</h2>
      <div className="form-row">
        <label className="inline">
          {t("param.material")}
          <select
            value={tab.material}
            disabled={busy}
            onChange={(e) => {
              const preset = PRESETS.find((p) => p.id === e.target.value);
              updateTab(tab.id, (cur) => ({
                material: e.target.value,
                specs: preset ? applyPreset(cur.specs, preset) : cur.specs,
              }));
            }}
          >
            {(["oxide", "sulfide", "halide"] as const).map((fam) => (
              <optgroup key={fam} label={t(`param.family.${fam}`)}>
                {PRESETS.filter((p) => p.family === fam).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
            <option value="custom">{t("param.custom")}</option>
          </select>
        </label>
      </div>
      <p className="hint small muted">{t("param.presetHint")}</p>
      <div className="table-scroll">
        <table className="param-table">
          <thead>
            <tr>
              <th>{t("param.name")}</th>
              <th>{t("param.value")}</th>
              <th>{t("param.unit")}</th>
              <th>{t("param.fit")}</th>
              <th>{t("param.min")}</th>
              <th>{t("param.max")}</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id}>
              <tr className="group-row">
                <th colSpan={6}>{g.title}</th>
              </tr>
              {PARAM_META.filter((m) => m.group === g.id).map((m) => (
                <ParamRow
                  key={m.key}
                  meta={m}
                  spec={tab.specs[m.key]}
                  error={errors[m.key]}
                  undetermined={undetermined.has(m.key)}
                  disabled={busy || (!tab.useCpe && (m.key === "cpeQ" || m.key === "cpeN"))}
                  onChange={(s) => {
                    setSpec(m.key, s);
                    if (g.id === "material" && tab.material !== "custom")
                      updateTab(tab.id, { material: "custom" });
                  }}
                />
              ))}
              {g.id === "material" &&
                (["rGbA", "cGbA"] as const).map((k) => {
                  const meta = GB_AREAL[k];
                  const err = tab.result?.gbAreal?.[k].err;
                  return (
                    <tr key={k} className="derived-row" title={t("param.arealHint")}>
                      <th scope="row">
                        <Rich text={meta.symbol} />
                        <span className="param-name">{t(meta.label)}</span>
                      </th>
                      <td>
                        <span className="derived-value">{fmtNum(areal[k] / meta.factor, 4)}</span>
                        {err !== undefined && Number.isFinite(err) && err > 0 && (
                          <span className="stderr" title={t("fit.stdErr")}>
                            ±{fmtNum(err / meta.factor, 2)}
                          </span>
                        )}
                        {err !== undefined && Number.isNaN(err) && (
                          <span className="stderr warn" title={t("fit.undeterminedHint")}>
                            {t("fit.undetermined")}
                          </span>
                        )}
                      </td>
                      <td className="unit">{meta.unit}</td>
                      <td colSpan={3} />
                    </tr>
                  );
                })}
            </tbody>
          ))}
        </table>
      </div>
      <div className="form-row">
        <label className="inline" title={t("param.cellsPerParticleHint")}>
          {t("param.cellsPerParticle")}
          <input
            type="number"
            min={1}
            max={20}
            value={tab.cellsPerParticle}
            disabled={busy}
            onChange={(e) =>
              updateTab(tab.id, {
                cellsPerParticle: Math.min(
                  20,
                  Math.max(1, Math.round(Number(e.target.value) || 1)),
                ),
              })
            }
            style={{ width: 52 }}
          />
        </label>
        <span className="muted small">
          <Rich text="$d$" /> = {fmtNum(d * 1e6, 3)} µm
        </span>
        <button
          type="button"
          className="btn small"
          onClick={() => setExplain(true)}
          title={t("explain.title")}
        >
          ⓘ {t("explain.open")}
        </button>
        {explain && <ModelExplain tab={tab} onClose={() => setExplain(false)} />}
        <button
          type="button"
          className="btn small"
          onClick={() => setScenarios(true)}
          disabled={busy}
          title={t("sc.openHint")}
        >
          {t("sc.open")}
        </button>
        {scenarios && <ScenarioDialog tab={tab} onClose={() => setScenarios(false)} />}
        <label className="inline" title={t("param.autoGbHint")}>
          <input
            type="checkbox"
            checked={tab.autoGb}
            disabled={busy}
            onChange={(e) => updateTab(tab.id, { autoGb: e.target.checked })}
          />
          {t("param.autoGb")}
        </label>
        <label className="inline" title={t("param.endCorrectionHint")}>
          <input
            type="checkbox"
            checked={tab.endCorrection ?? false}
            disabled={busy}
            onChange={(e) => updateTab(tab.id, { endCorrection: e.target.checked })}
          />
          {t("param.endCorrection")}
        </label>
        {tab.endCorrection && endBlocker && (
          <span className="small warn">
            {t("param.endCorrectionOff", { reason: t(`param.endBlocker.${endBlocker}`) })}
          </span>
        )}
        <label className="inline">
          <input
            type="checkbox"
            checked={tab.useCpe}
            disabled={busy}
            onChange={(e) => updateTab(tab.id, { useCpe: e.target.checked })}
          />
          {t("param.useCpe")}
        </label>
      </div>
    </section>
  );
}
