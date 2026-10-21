import { useT, type T } from "../i18n/index.ts";
import {
  SUMMARY,
  canAddTabs,
  addProcess,
  addTab,
  currentProcessId,
  duplicateTab,
  duplicateProcess,
  moveProcess,
  moveTab,
  ordinal,
  removeProcess,
  removeTab,
  setActive,
  setActiveProcess,
  sortTabsByPressure,
  tabTitle,
  tabsOf,
  updateProcess,
  type Process,
  type Project,
} from "../state/project.ts";

/** Display name of a process, e.g. "1st loading" / "2nd 除圧". */
export function processName(p: Process, t: T): string {
  return p.label || t(`process.${p.kind}`, { n: ordinal(p.cycle) });
}

export function TabBar({ project }: { project: Project }) {
  const t = useT();
  const pid = currentProcessId(project);
  const proc = project.processes.find((x) => x.id === pid) ?? project.processes[0];
  const tabs = tabsOf(project, proc.id);
  const canAppend = canAddTabs(project);
  const canCopyProcess = canAddTabs(
    project,
    tabs.length,
    tabs.reduce((n, tab) => n + (tab.data?.freq.length ?? 0), 0),
  );
  const onSummary = project.active === SUMMARY;
  const active = tabs.find((x) => x.id === project.active);

  return (
    <nav className="tabbar" aria-label={t("tab.list")} data-tour="tabs">
      <div className="tab-row process-row">
        <span className="row-label">{t("process.label")}</span>
        <div className="tabs" role="tablist" aria-label={t("process.label")}>
          {project.processes.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={!onSummary && p.id === proc.id}
              className={`tab process ${p.kind}`}
              onClick={() => setActiveProcess(p.id)}
            >
              <span className="kind-icon" aria-hidden="true">
                {p.kind === "load" ? "▲" : "▼"}
              </span>
              {processName(p, t)}
              <span className="count">{tabsOf(project, p.id).length}</span>
            </button>
          ))}
          <button
            type="button"
            className="tab add"
            disabled={!canAppend}
            onClick={addProcess}
            title={t("process.add")}
          >
            ＋ {t("process.addShort")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={onSummary}
            className="tab summary"
            onClick={() => setActive(SUMMARY)}
            data-tour="summary"
          >
            Σ {t("tab.summary")}
          </button>
        </div>
        {!onSummary && (
          <div className="tab-actions">
            <select
              value={proc.kind}
              aria-label={t("process.kind")}
              onChange={(e) => updateProcess(proc.id, { kind: e.target.value as Process["kind"] })}
            >
              <option value="load">{t("process.kind.load")}</option>
              <option value="unload">{t("process.kind.unload")}</option>
            </select>
            <label className="inline">
              {t("process.cycle")}
              <input
                type="number"
                min={1}
                max={99}
                value={proc.cycle}
                onChange={(e) =>
                  updateProcess(proc.id, {
                    cycle: Math.min(99, Math.max(1, Math.round(Number(e.target.value) || 1))),
                  })
                }
                style={{ width: 48 }}
              />
            </label>
            <input
              type="text"
              value={proc.label}
              placeholder={t(`process.${proc.kind}`, { n: ordinal(proc.cycle) })}
              aria-label={t("process.name")}
              onChange={(e) => updateProcess(proc.id, { label: e.target.value })}
              style={{ width: 120 }}
            />
            <button
              type="button"
              className="btn small"
              onClick={() => moveProcess(proc.id, -1)}
              title={t("tab.left")}
            >
              ←
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => moveProcess(proc.id, 1)}
              title={t("tab.right")}
            >
              →
            </button>
            <button
              type="button"
              className="btn small"
              disabled={!canCopyProcess}
              onClick={() => duplicateProcess(proc.id)}
            >
              {t("process.duplicate")}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={project.processes.length <= 1}
              onClick={() => {
                if (
                  confirm(
                    t("process.confirmDelete", { name: processName(proc, t), n: tabs.length }),
                  )
                )
                  removeProcess(proc.id);
              }}
            >
              {t("process.delete")}
            </button>
          </div>
        )}
      </div>

      {!onSummary && (
        <div className="tab-row">
          <span className="row-label">{t("tab.pressure")}</span>
          <div className="tabs" role="tablist" aria-label={t("tab.list")}>
            {tabs.map((tab) => (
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
            <button
              type="button"
              className="tab add"
              disabled={!canAppend}
              onClick={addTab}
              title={t("tab.add")}
            >
              ＋
            </button>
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
              <button
                type="button"
                className="btn small"
                disabled={!canAddTabs(project, 1, active.data?.freq.length ?? 0)}
                onClick={() => duplicateTab(active.id)}
              >
                {t("tab.duplicate")}
              </button>
              <button
                type="button"
                className="btn small"
                disabled={tabs.length <= 1}
                onClick={() => {
                  if (confirm(t("tab.confirmDelete", { name: tabTitle(active) })))
                    removeTab(active.id);
                }}
              >
                {t("tab.delete")}
              </button>
            </div>
          )}
        </div>
      )}
    </nav>
  );
}
