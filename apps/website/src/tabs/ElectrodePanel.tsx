import {
  DEFAULT_CHARGE_TRANSFER,
  DEFAULT_INTERPHASE,
  EPS0,
  GB,
  contactFraction,
  inContact,
  type ContactSurface,
  type ElectrodeContacts,
} from "@eis/core";
import { useT } from "../i18n/index.ts";
import { formatSi } from "../plot/ticks.ts";
import { defaultContacts, updateTab, type PressureTab } from "../state/project.ts";
import { NumInput } from "./ParamForm.tsx";

/** Three significant digits for derived area-specific values. */
const fmt = (v: number) => String(Number(v.toPrecision(3)));

export function ElectrodePanel({ tab, busy }: { tab: PressureTab; busy: boolean }) {
  const t = useT();
  const contacts = tab.electrodes;
  const change = (electrodes: ElectrodeContacts | undefined) => updateTab(tab.id, { electrodes });
  return (
    <section className="card electrode-card">
      <h2>{t("contact.title")}</h2>
      <label className="inline">
        <input
          type="checkbox"
          checked={!!contacts}
          disabled={busy}
          onChange={(e) => change(e.target.checked ? defaultContacts(tab) : undefined)}
        />
        {t("contact.enable")}
      </label>
      <p className="small muted">{t("contact.hint")}</p>
      {contacts && tab.structure.cells.includes(GB) && (
        <p className="small warn">{t("contact.legacyGb")}</p>
      )}
      {contacts && <p className="small muted">{t("contact.layersHint")}</p>}
      {contacts &&
        tab.useCpe &&
        (contacts.top.chargeTransfer || contacts.bottom.chargeTransfer) && (
          <p className="small warn">{t("contact.cpeDouble")}</p>
        )}
      {contacts &&
        (["top", "bottom"] as const).map((key) => {
          const side = contacts[key];
          const set = (patch: Partial<ContactSurface>) => {
            const next = { ...side, ...patch };
            // Switched-off layers are left out (as in files saved before they existed).
            for (const k of ["interphase", "chargeTransfer", "interphaseUnderGap"] as const)
              if (next[k] === undefined || next[k] === false) delete next[k];
            change({ ...contacts, [key]: next });
          };
          const l = side.interphase;
          const ct = side.chargeTransfer;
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
              <div className="interface-layers">
                <span className="small">{t("contact.layers")}</span>
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={!!l}
                    onChange={(e) =>
                      set({
                        interphase: e.target.checked ? { ...DEFAULT_INTERPHASE } : undefined,
                        ...(e.target.checked ? {} : { interphaseUnderGap: undefined }),
                      })
                    }
                  />
                  {t("contact.interphase")}
                </label>
                {l && (
                  <>
                    <div className="form-row">
                      <label className="inline">
                        d
                        <NumInput
                          value={l.thickness / 1e-9}
                          width={64}
                          accept={(v) => v > 0}
                          onCommit={(v) => set({ interphase: { ...l, thickness: v * 1e-9 } })}
                        />
                        nm
                      </label>
                      <label className="inline">
                        σ
                        <NumInput
                          value={l.sigma}
                          width={72}
                          accept={(v) => v >= 0}
                          onCommit={(v) => set({ interphase: { ...l, sigma: v } })}
                        />
                        S/m
                      </label>
                      <label className="inline">
                        ε_r
                        <NumInput
                          value={l.eps}
                          width={56}
                          accept={(v) => v > 0}
                          onCommit={(v) => set({ interphase: { ...l, eps: v } })}
                        />
                      </label>
                      <label className="inline">
                        <input
                          type="checkbox"
                          checked={!!side.interphaseUnderGap}
                          onChange={(e) => set({ interphaseUnderGap: e.target.checked })}
                        />
                        {t("contact.interphaseUnderGap")}
                      </label>
                    </div>
                    <p className="small muted">
                      {t("contact.interphaseArea", {
                        r: l.sigma > 0 ? fmt((l.thickness / l.sigma) * 1e4) : "∞",
                        c: fmt(((EPS0 * l.eps) / l.thickness) * 1e2),
                        f: formatSi(
                          l.sigma > 0 ? l.sigma / (2 * Math.PI * EPS0 * l.eps) : NaN,
                          "Hz",
                        ),
                      })}
                    </p>
                  </>
                )}
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={!!ct}
                    onChange={(e) =>
                      set({
                        chargeTransfer: e.target.checked
                          ? { ...DEFAULT_CHARGE_TRANSFER }
                          : undefined,
                      })
                    }
                  />
                  {t("contact.chargeTransfer")}
                </label>
                {ct && (
                  <div className="form-row">
                    <label className="inline">
                      r_ct
                      <NumInput
                        value={ct.r * 1e4}
                        width={72}
                        accept={(v) => v > 0}
                        onCommit={(v) => set({ chargeTransfer: { ...ct, r: v * 1e-4 } })}
                      />
                      Ω cm²
                    </label>
                    <label className="inline">
                      c_dl
                      <NumInput
                        value={ct.c * 1e2}
                        width={72}
                        accept={(v) => v >= 0}
                        onCommit={(v) => set({ chargeTransfer: { ...ct, c: v * 1e-2 } })}
                      />
                      µF cm⁻²
                    </label>
                    <span className="small muted">
                      {t("contact.ctFreq", {
                        f: formatSi(ct.c > 0 ? 1 / (2 * Math.PI * ct.r * ct.c) : NaN, "Hz"),
                      })}
                    </span>
                  </div>
                )}
              </div>
            </fieldset>
          );
        })}
    </section>
  );
}
