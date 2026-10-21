import {
  computeDrt,
  gaussian,
  generateGrains,
  logFrequencies,
  rng,
  simulate,
  type ModelParams,
  type Structure,
} from "@eis/core";
import { useMemo, useState } from "react";
import logoUrl from "./assets/logo.svg";
import { setLang, useLang, useT, type Lang } from "./i18n/index.ts";
import { setThemePref, useThemePref, type ThemePref } from "./lib/theme.ts";
import { ModelEditor, type Underlay } from "./editor/ModelEditor.tsx";
import { EisFigures, type EisFigureData } from "./plot/EisFigures.tsx";

// Temporary preview until the pressure tabs land (#7).
const PREVIEW_PARAMS: ModelParams = {
  sigmaBulk: 0.046,
  epsBulk: 150,
  sigmaGb: 4.6e-5,
  epsGb: 150,
  delta: 10e-9,
  epsVoid: 1,
  area: 0.785e-4,
  thickness: 800e-6,
  particleSize: 4e-6,
  cellsPerParticle: 3,
  autoGb: false,
  rs: 2,
  cpeQ: 2e-6,
  cpeN: 0.85,
};
const PREVIEW_FREQ = logFrequencies(7e6, 0.1, 8);
const PREVIEW_STRUCTURE = generateGrains({
  nx: 24,
  ny: 24,
  grain: 3,
  gbLines: true,
  voidFraction: 0.08,
  voidCluster: 3,
  seed: 1,
});
const PREVIEW_MEASURED = (() => {
  const z = simulate(PREVIEW_STRUCTURE, PREVIEW_PARAMS, PREVIEW_FREQ);
  const rand = rng(5);
  return {
    freq: PREVIEW_FREQ,
    re: Array.from(z.re, (v) => v * (1 + 0.01 * gaussian(rand))),
    im: Array.from(z.im, (v) => v * (1 + 0.01 * gaussian(rand))),
  };
})();

function previewData(structure: Structure): EisFigureData {
  const model = simulate(structure, PREVIEW_PARAMS, PREVIEW_FREQ);
  return {
    measured: PREVIEW_MEASURED,
    model,
    drtMeasured: computeDrt(PREVIEW_FREQ, PREVIEW_MEASURED.re, PREVIEW_MEASURED.im),
    drtModel: computeDrt(PREVIEW_FREQ, model.re, model.im),
    area: PREVIEW_PARAMS.area,
    thickness: PREVIEW_PARAMS.thickness,
  };
}

const THEMES: ThemePref[] = ["auto", "light", "dark"];
const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "EN" },
  { id: "ja", label: "日本語" },
];

export function App() {
  const t = useT();
  const theme = useThemePref();
  const lang = useLang();
  const [structure, setStructure] = useState(PREVIEW_STRUCTURE);
  const [underlay, setUnderlay] = useState<Underlay | null>(null);
  const preview = useMemo(() => previewData(structure), [structure]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src={logoUrl} alt="" />
          <div>
            <h1>{t("app.title")}</h1>
            <p>{t("app.subtitle")}</p>
          </div>
        </div>
        <div className="spacer" />
        <div className="toolbar">
          <div className="segmented" role="group" aria-label={t("theme.label")}>
            {THEMES.map((th) => (
              <button
                key={th}
                type="button"
                aria-pressed={theme === th}
                onClick={() => setThemePref(th)}
              >
                {t(`theme.${th}`)}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label={t("lang.label")}>
            {LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={lang === l.id}
                onClick={() => setLang(l.id)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </header>
      <main>
        <div className="workspace">
          <div className="workspace-left">
            <ModelEditor
              structure={structure}
              onChange={setStructure}
              cellsPerParticle={PREVIEW_PARAMS.cellsPerParticle}
              autoGb={PREVIEW_PARAMS.autoGb}
              underlay={underlay}
              onUnderlayChange={setUnderlay}
              name="preview"
            />
          </div>
          <div className="workspace-right">
            <EisFigures data={preview} name="preview" />
          </div>
        </div>
      </main>
    </div>
  );
}
