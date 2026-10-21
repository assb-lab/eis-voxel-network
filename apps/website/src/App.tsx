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
          <a
            className="btn small github-link"
            href="https://github.com/assb-lab/eis-voxel-network"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("app.repoHint")}
            title={t("app.repoHint")}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="currentColor"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M12 .75a11.25 11.25 0 0 0-3.558 21.923c.563.104.768-.244.768-.542 0-.267-.01-.974-.015-1.913-3.13.68-3.79-1.508-3.79-1.508-.511-1.3-1.249-1.646-1.249-1.646-1.022-.699.077-.685.077-.685 1.13.08 1.725 1.16 1.725 1.16 1.004 1.72 2.633 1.223 3.275.935.102-.727.393-1.223.715-1.504-2.498-.284-5.124-1.249-5.124-5.565 0-1.23.44-2.233 1.16-3.02-.116-.284-.503-1.43.11-2.98 0 0 .945-.303 3.094 1.153A10.79 10.79 0 0 1 12 6.18c.956.004 1.919.129 2.818.379 2.148-1.456 3.09-1.153 3.09-1.153.616 1.55.229 2.696.113 2.98.722.787 1.157 1.79 1.157 3.02 0 4.327-2.63 5.278-5.136 5.556.404.35.764 1.042.764 2.1 0 1.516-.014 2.739-.014 3.11 0 .3.203.65.774.54A11.25 11.25 0 0 0 12 .75Z" />
            </svg>
          </a>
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
