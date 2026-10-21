import { useT } from "../i18n/index.ts";
import {
  SUMMARY,
  addTab,
  duplicateTab,
  moveTab,
  removeTab,
  setActive,
  sortTabsByPressure,
  tabTitle,
  type Project,
} from "../state/project.ts";

export function TabBar({ project, showSummary }: { project: Project; showSummary: boolean }) {
  const t = useT();
  const active = project.tabs.find((x) => x.id === project.active);
  return (
    <nav className="tabbar" aria-label={t("tab.list")} data-tour="tabs">
      <div className="tabs" role="tablist">
        {project.tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={project.active === tab.id}
            className="tab"
            onClick={() => setActive(tab.id)}
          >
            {tabTitle(tab)}
            {tab.result && <span className="dot ok" title={t("tab.fitted")} />}
            {!tab.data && <span className="dot" title={t("tab.noData")} />}
          </button>
        ))}
        <button type="button" className="tab add" onClick={addTab} title={t("tab.add")}>
          ＋
        </button>
        {showSummary && (
          <button
            type="button"
            role="tab"
            aria-selected={project.active === SUMMARY}
            className="tab summary"
            onClick={() => setActive(SUMMARY)}
            data-tour="summary"
          >
            Σ {t("tab.summary")}
          </button>
        )}
      </div>
      {active && (
        <div className="tab-actions">
          <button
            type="button"
            className="btn small"
            onClick={() => moveTab(active.id, -1)}
            title={t("tab.left")}
          >
            ←
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => moveTab(active.id, 1)}
            title={t("tab.right")}
          >
            →
          </button>
          <button type="button" className="btn small" onClick={sortTabsByPressure}>
            {t("tab.sort")}
          </button>
          <button type="button" className="btn small" onClick={() => duplicateTab(active.id)}>
            {t("tab.duplicate")}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={project.tabs.length <= 1}
            onClick={() => {
              if (confirm(t("tab.confirmDelete", { name: tabTitle(active) }))) removeTab(active.id);
            }}
          >
            {t("tab.delete")}
          </button>
        </div>
      )}
    </nav>
  );
}
