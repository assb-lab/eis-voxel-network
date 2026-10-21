import {
  computeDrt,
  gaussian,
  generateGrains,
  logFrequencies,
  rng,
  simulate,
  type ModelParams,
} from "@eis/core";
import { useMemo } from "react";
import logoUrl from "./assets/logo.svg";
import { setLang, useLang, useT, type Lang } from "./i18n/index.ts";
import { setThemePref, useThemePref, type ThemePref } from "./lib/theme.ts";
import { EisFigures, type EisFigureData } from "./plot/EisFigures.tsx";

// Temporary preview data until the pressure tabs land (#7).
function previewData(): EisFigureData {
  const p: ModelParams = {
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
  const s = generateGrains({
    nx: 24,
    ny: 24,
    grain: 3,
    gbLines: true,
    voidFraction: 0.08,
    voidCluster: 3,
    seed: 1,
  });
  const f = logFrequencies(7e6, 0.1, 8);
  const model = simulate(s, p, f);
  const rand = rng(5);
  const measured = {
    freq: f,
    re: Array.from(model.re, (v) => v * (1 + 0.01 * gaussian(rand))),
    im: Array.from(model.im, (v) => v * (1 + 0.01 * gaussian(rand))),
  };
  return {
    measured,
    model,
    drtMeasured: computeDrt(f, measured.re, measured.im),
    drtModel: computeDrt(f, model.re, model.im),
    area: p.area,
    thickness: p.thickness,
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
  const preview = useMemo(previewData, []);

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
        <EisFigures data={preview} name="preview" />
      </main>
    </div>
  );
}
