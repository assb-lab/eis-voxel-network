import {
  GB,
  contactFraction,
  inContact,
  type ContactSurface,
  type ElectrodeContacts,
} from "@eis/core";
import { useT } from "../i18n/index.ts";
import { updateTab, type PressureTab } from "../state/project.ts";
import { NumInput } from "./ParamForm.tsx";

export function ElectrodePanel({ tab, busy }: { tab: PressureTab; busy: boolean }) {
  const t = useT();
  const contacts = tab.electrodes;
  const change = (electrodes: ElectrodeContacts | undefined) => updateTab(tab.id, { electrodes });
  const init = (): ContactSurface => ({
    mask: Array(tab.structure.nx).fill(1),
    gap: tab.specs.thickness.value / 5000,
    eps: 1,
  });
  return (
    <section className="card electrode-card">
      <h2>{t("contact.title")}</h2>
      <label className="inline">
        <input
          type="checkbox"
          checked={!!contacts}
          disabled={busy}
          onChange={(e) => change(e.target.checked ? { top: init(), bottom: init() } : undefined)}
        />
        {t("contact.enable")}
      </label>
      <p className="small muted">{t("contact.hint")}</p>
      {contacts && tab.structure.cells.includes(GB) && (
        <p className="small warn">{t("contact.legacyGb")}</p>
      )}
      {contacts &&
        (["top", "bottom"] as const).map((key) => {
          const side = contacts[key];
          const set = (patch: Partial<ContactSurface>) =>
            change({ ...contacts, [key]: { ...side, ...patch } });
          const rate = 100 * contactFraction(side);
          return (
            <fieldset key={key} disabled={busy} className="subpanel">
              <legend>
                {t(`contact.${key}`)} · {t("contact.rate", { n: rate.toFixed(1) })}
              </legend>
              <div className="form-row">
                <label className="inline">
                  {t("contact.gap")}
                  <NumInput
                    value={side.gap / 1e-9}
                    width={72}
                    onCommit={(v) => v >= 0 && set({ gap: v * 1e-9 })}
                  />
                  nm
                </label>
                <label className="inline">
                  ε_gap
                  <NumInput
                    value={side.eps}
                    width={60}
                    onCommit={(v) => v > 0 && set({ eps: v })}
                  />
                </label>
              </div>
              {!(side.gap > 0) && side.mask.includes(0) && (
                <p className="small muted">{t("contact.zeroGap")}</p>
              )}
              <div className="contact-mask" role="group" aria-label={t(`contact.${key}`)}>
                {side.mask.map((_, x) => (
                  <button
                    key={x}
                    type="button"
                    aria-pressed={inContact(side, x)}
                    aria-label={`${t(`contact.${key}`)} ${t("contact.column", { n: x + 1 })}`}
                    title={inContact(side, x) ? t("contact.touch") : t("contact.void")}
                    onClick={() => set({ mask: side.mask.map((v, i) => (i === x ? 1 - v : v)) })}
                  >
                    {x + 1}
                  </button>
                ))}
              </div>
              <div className="form-row">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => set({ mask: side.mask.map(() => 1) })}
                >
                  {t("contact.all")}
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => set({ mask: side.mask.map(() => 0) })}
                >
                  {t("contact.none")}
                </button>
              </div>
            </fieldset>
          );
        })}
    </section>
  );
}
