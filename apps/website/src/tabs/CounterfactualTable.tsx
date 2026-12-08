import type { Counterfactuals, Mechanism } from "@eis/core";
import { useT, type MessageKey } from "../i18n/index.ts";
import { formatSi } from "../plot/ticks.ts";

const NAME: Record<Mechanism, MessageKey> = {
  gb: "cf.m.gb",
  crack: "cf.m.crack",
  contact: "cf.m.contact",
  interphase: "cf.m.interphase",
  chargeTransfer: "cf.m.chargeTransfer",
};

/**
 * Resistance with ∞ for a blocked path (formatSi shows non-finite values as "—"),
 * kept on one line so narrow tables wrap between values, not inside one.
 */
export function ohm(v: number): string {
  return v === Infinity ? "∞" : formatSi(v, "Ω").replace(" ", "\u00a0");
}

/**
 * DC resistance change when each degradation mechanism is removed. The shares
 * depend on the removal order because the mechanisms interact; the table shows
 * both one-at-a-time changes, the Shapley average and its range over the orders.
 */
export function CounterfactualTable({ cf, stale }: { cf: Counterfactuals; stale: boolean }) {
  const t = useT();
  const total = cf.rTotal - cf.rClean;
  const pct = (v: number) =>
    Number.isFinite(v) && Number.isFinite(total) && total > 0
      ? ` (${((100 * v) / total).toFixed(0)} %)`
      : "";
  return (
    <div className={`counterfactuals${stale ? " stale" : ""}`} aria-busy={stale}>
      <h3>{t("cf.title")}</h3>
      <div className="cf-scroll">
        <table className="param-table cf-table">
          <thead>
            <tr>
              <th>{t("cf.mechanism")}</th>
              <th title={t("cf.removeOneHint")}>{t("cf.removeOne")}</th>
              <th title={t("cf.aloneHint")}>{t("cf.alone")}</th>
              <th title={t("cf.shapleyHint")}>{t("cf.shapley")}</th>
              <th title={t("cf.rangeHint")}>{t("cf.range")}</th>
            </tr>
          </thead>
          <tbody>
            {cf.mechanisms.map((m) => {
              const s = cf.shares[m]!;
              return (
                <tr key={m}>
                  <th scope="row">{t(NAME[m])}</th>
                  <td>{ohm(s.removeOne)}</td>
                  <td>{ohm(s.alone)}</td>
                  <td>
                    {ohm(s.shapley)}
                    <span className="muted">{pct(s.shapley).replace(" %", "\u00a0%")}</span>
                  </td>
                  <td>
                    {ohm(s.min)} – {ohm(s.max)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <table className="kv-table">
        <tbody>
          <tr>
            <th scope="row">{t("cf.rTotal")}</th>
            <td>{ohm(cf.rTotal)}</td>
          </tr>
          <tr>
            <th scope="row">{t("cf.rClean")}</th>
            <td>{ohm(cf.rClean)}</td>
          </tr>
          <tr>
            <th scope="row" title={t("cf.interactionHint")}>
              {t("cf.interaction")}
            </th>
            <td>{Number.isFinite(cf.interaction) ? ohm(cf.interaction) : "—"}</td>
          </tr>
        </tbody>
      </table>
      <p className="hint small muted">{t("cf.hint")}</p>
    </div>
  );
}
