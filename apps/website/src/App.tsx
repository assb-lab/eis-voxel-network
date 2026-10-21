import { useRef, useState } from "react";
import logoUrl from "./assets/logo.svg";
import { setLang, useLang, useT, type Lang } from "./i18n/index.ts";
import { setFigSize, useFigSize, type FigSize } from "./lib/figsize.ts";
import { setThemePref, useThemePref, type ThemePref } from "./lib/theme.ts";
import { Onboarding, shouldShowOnboarding } from "./onboarding/Onboarding.tsx";
import { readStorage } from "./lib/storage.ts";
import { downloadText } from "./plot/export.ts";
import { demoProject } from "./state/demo.ts";
import {
  BACKUP_KEY,
  SUMMARY,
  loadFailure,
  deserialize,
  newProject,
  serialize,
  setProject,
  useProject,
} from "./state/project.ts";
import { SummaryView } from "./summary/SummaryView.tsx";
import { PressureTabView } from "./tabs/PressureTabView.tsx";
import { TabBar } from "./tabs/TabBar.tsx";

const THEMES: ThemePref[] = ["auto", "light", "dark"];
const FIG_SIZES: FigSize[] = ["m", "l", "xl"];
const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "EN" },
  { id: "ja", label: "日本語" },
];

function ProjectMenu() {
  const t = useT();
  const project = useProject();
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="toolbar" data-tour="project">
      <button
        type="button"
        className="btn small"
        onClick={() => confirm(t("project.confirmNew")) && setProject(newProject())}
      >
        {t("project.new")}
      </button>
      <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
        {t("project.open")}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            setProject(deserialize(await f.text()));
          } catch (err) {
            alert(`${t("project.openError")}: ${(err as Error).message}`);
          }
        }}
      />
      <button
        type="button"
        className="btn small"
        onClick={() => confirm(t("project.confirmDemo")) && setProject(demoProject())}
      >
        {t("project.demo")}
      </button>
      <button
        type="button"
        className="btn small"
        onClick={() =>
          downloadText(
            `${project.name.replace(/[^\w.-]+/g, "_") || "project"}.eisvoxel.json`,
            serialize(project),
            "application/json",
          )
        }
      >
        {t("project.save")}
      </button>
    </div>
  );
}

export function App() {
  const t = useT();
  const theme = useThemePref();
  const lang = useLang();
  const figSize = useFigSize();
  const project = useProject();
  const tab = project.tabs.find((x) => x.id === project.active) ?? project.tabs[0];
  const [tour, setTour] = useState(shouldShowOnboarding);
  const [loadError, setLoadError] = useState(loadFailure);

  return (
    <div className="app">
      <div className="app-header">
        <header className="topbar">
          <div className="brand">
            <img src={logoUrl} alt="" />
            <div>
              <h1>{t("app.title")}</h1>
              <p>{t("app.subtitle")}</p>
            </div>
          </div>
          <div className="spacer" />
          <ProjectMenu />
          <button
            type="button"
            className="btn small help-btn"
            onClick={() => setTour(true)}
            title={t("onb.help")}
            aria-label={t("onb.help")}
          >
            ?
          </button>
          <div className="toolbar">
            <div
              className="segmented"
              role="group"
              aria-label={t("figsize.label")}
              title={t("figsize.label")}
            >
              {FIG_SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={figSize === s}
                  onClick={() => setFigSize(s)}
                >
                  {t(`figsize.${s}`)}
                </button>
              ))}
            </div>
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
        {loadError && (
          <div className="banner" role="alert">
            <span>{t("project.loadFailed", { error: loadError })}</span>
            <button
              type="button"
              className="btn small"
              onClick={() =>
                downloadText(
                  "eisvoxel-backup.json",
                  readStorage(BACKUP_KEY) ?? "",
                  "application/json",
                )
              }
            >
              {t("project.downloadBackup")}
            </button>
            <button type="button" className="btn small" onClick={() => setLoadError(null)}>
              ×
            </button>
          </div>
        )}
        <TabBar project={project} />
      </div>
      <main>
        {project.active === SUMMARY ? (
          <SummaryView project={project} />
        ) : (
          <PressureTabView key={tab.id} tab={tab} />
        )}
      </main>
      {tour && <Onboarding onClose={() => setTour(false)} />}
    </div>
  );
}
