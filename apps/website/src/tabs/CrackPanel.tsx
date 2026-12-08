import { DEFAULT_CRACK, crackStats, emptyEdges, type CrackProps } from "@eis/core";
import { waitForEditor } from "../editor/bus.ts";
import { useT } from "../i18n/index.ts";
import { formatSi } from "../plot/ticks.ts";
import { updateTab, type PressureTab } from "../state/project.ts";
import { NumInput } from "./ParamForm.tsx";

/** Opening and statistics of the cracks drawn in a tab (shown while there are any). */
export function CrackPanel({ tab, busy }: { tab: PressureTab; busy: boolean }) {
  const t = useT();
  const stats = crackStats(tab.structure);
  if (!stats.faces) return null;
  const crack = tab.crack ?? DEFAULT_CRACK;
  const set = (patch: Partial<CrackProps>) => updateTab(tab.id, { crack: { ...crack, ...patch } });
  const d = tab.specs.particleSize.value / Math.max(1, tab.cellsPerParticle);
  return (
    <section className="card crack-card">
      <h2>{t("crack.title")}</h2>
      <p className="small muted">{t("crack.hint")}</p>
      <fieldset disabled={busy} className="form-row">
        <label className="inline">
          {t("crack.width")}
          <NumInput
            value={crack.width / 1e-9}
            width={72}
            accept={(v) => v >= 0}
            onCommit={(v) => set({ width: v * 1e-9 })}
          />
          nm
        </label>
        <label className="inline">
          {t("crack.eps")}
          <NumInput
            value={crack.eps}
            width={56}
            accept={(v) => v > 0}
            onCommit={(v) => set({ eps: v })}
          />
        </label>
        <label className="inline">
          {t("crack.sigma")}
          <NumInput
            value={crack.sigma}
            width={72}
            accept={(v) => v >= 0}
            onCommit={(v) => set({ sigma: v })}
          />
          S/m
        </label>
      </fieldset>
      <p className="small">
        {t("crack.stats", {
          faces: stats.faces,
          perpendicular: stats.perpendicular,
          parallel: stats.parallel,
          blocking: (100 * stats.projectedBlocking).toFixed(1),
          length: formatSi(stats.faces * d, "m"),
        })}
      </p>
      <p className="small muted">{t("crack.note2d")}</p>
      <button
        type="button"
        className="btn small"
        disabled={busy}
        // Through the editor, so Undo brings them back.
        onClick={() =>
          void waitForEditor(tab.id).then((h) =>
            h.commit({ cracks: emptyEdges(tab.structure.nx, tab.structure.ny) }),
          )
        }
      >
        {t("crack.clear")}
      </button>
    </section>
  );
}
