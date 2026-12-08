import {
  describeModel,
  rveCheck,
  type RveCheck,
  endCorrectionBlocker,
  specValues,
  toModelParams,
  type ModelDescription,
  type Structure,
} from "@eis/core";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { Rich } from "../lib/Rich.tsx";
import { formatSi } from "../plot/ticks.ts";
import { tabModelOptions, type PressureTab } from "../state/project.ts";

type T = ReturnType<typeof useT>;

/** Length with an SI prefix (µm, nm, …). */
const len = (m: number) => formatSi(m, "m");

/**
 * Area in µm², or mm² from 1 mm² (electrode patches); an SI prefix on m² would
 * read as a squared prefix.
 */
const um2 = (a: number) =>
  a >= 1e-6
    ? `${Number((a * 1e6).toPrecision(3))} mm²`
    : `${Number((a * 1e12).toPrecision(3))} µm²`;

/** Count with thousands separators, or scientific notation when large. */
function count(v: number): string {
  if (!Number.isFinite(v)) return "—";
  return v >= 1e5 ? v.toExponential(2) : String(Number(v.toPrecision(4)));
}

/**
 * The sample as copies of the drawn grid: the highlighted block is the grid
 * (W × H, depth d); the conversion stacks L/H of them in series and A/(W·d)
 * side by side (across the width and the depth).
 */
function TilingFigure({ m, t }: { m: ModelDescription; t: T }) {
  const cols = 9;
  const rows = 5;
  const bw = 34;
  const bh = 26;
  const x0 = 40;
  const y0 = 22;
  const W = cols * bw;
  const H = rows * bh;
  const cells: ReactNode[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      cells.push(
        <rect
          key={`${r}-${c}`}
          x={x0 + c * bw + 1}
          y={y0 + r * bh + 1}
          width={bw - 2}
          height={bh - 2}
          rx={2}
          fill={r === 0 && c === 0 ? "var(--cell-bulk)" : "var(--surface)"}
          stroke="var(--cell-bulk)"
          strokeDasharray={r === 0 && c === 0 ? undefined : "3 2"}
        />,
      );
  return (
    <svg viewBox="0 0 460 210" className="onb-figure" role="img" aria-label={t("explain.figure")}>
      <rect x={x0} y={y0 - 8} width={W} height={6} fill="var(--text-muted)" />
      <rect x={x0} y={y0 + H + 2} width={W} height={6} fill="var(--text-muted)" />
      {cells}
      {/* The drawn grid as a small voxel texture */}
      {Array.from({ length: 4 }, (_, i) => (
        <path
          key={i}
          d={`M${x0 + 1 + ((i + 1) * (bw - 2)) / 5},${y0 + 1}v${bh - 2}M${x0 + 1},${y0 + 1 + ((i + 1) * (bh - 2)) / 5}h${bw - 2}`}
          stroke="var(--surface)"
          strokeWidth={0.6}
        />
      ))}
      <text x={x0 + bw / 2} y={y0 + bh + 12} fontSize={9} textAnchor="middle" fill="var(--text)">
        W×H
      </text>
      {/* Thickness: copies in series */}
      <path
        d={`M${x0 - 14},${y0}V${y0 + H}M${x0 - 18},${y0 + 5}L${x0 - 14},${y0}L${x0 - 10},${y0 + 5}M${x0 - 18},${y0 + H - 5}L${x0 - 14},${y0 + H}L${x0 - 10},${y0 + H - 5}`}
        stroke="var(--text-muted)"
        fill="none"
      />
      <text
        transform={`translate(${x0 - 20},${y0 + H / 2}) rotate(-90)`}
        fontSize={10}
        textAnchor="middle"
        fill="var(--text)"
      >
        L = {count(m.series)} × H
      </text>
      {/* Width (and depth): copies in parallel */}
      <path
        d={`M${x0},${y0 + H + 22}H${x0 + W}M${x0 + 5},${y0 + H + 18}L${x0},${y0 + H + 22}L${x0 + 5},${y0 + H + 26}M${x0 + W - 5},${y0 + H + 18}L${x0 + W},${y0 + H + 22}L${x0 + W - 5},${y0 + H + 26}`}
        stroke="var(--text-muted)"
        fill="none"
      />
      <text x={x0 + W / 2} y={y0 + H + 38} fontSize={10} textAnchor="middle" fill="var(--text)">
        A = {count(m.parallel)} × (W·d)
      </text>
      <text x={x0 + W + 12} y={y0 + 4} fontSize={9} fill="var(--text-muted)">
        WE
      </text>
      <text x={x0 + W + 12} y={y0 + H + 8} fontSize={9} fill="var(--text-muted)">
        CE
      </text>
      <text x={x0 + W + 12} y={y0 + H / 2 - 6} fontSize={9} fill="var(--text-muted)">
        {t("explain.figSeries")}
      </text>
      <text x={x0 + W + 12} y={y0 + H / 2 + 8} fontSize={9} fill="var(--text-muted)">
        {t("explain.figSides")}
      </text>
    </svg>
  );
}

/** σ in mS/cm, or a dash when undefined. */
const ms = (v: number) => (Number.isFinite(v) ? `${Number((v * 10).toPrecision(3))}` : "—");
const pct = (v: number) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)} %` : "—");

function RveTable({ r, t }: { r: RveCheck; t: T }) {
  const q = ["sigmaTotal", "sigmaBulkApparent", "sigmaGbApparent"] as const;
  const head = ["$σ$_{total}", "$σ$_{bulk,app}", "$σ$_{GB,app}"];
  return (
    <>
      <div className="table-scroll">
        <table className="param-table explain-table">
          <thead>
            <tr>
              <th>{t("explain.rveWindow")}</th>
              <th>
                <Rich text="$N$_{x} × $N$_{y}" />
              </th>
              {head.map((h) => (
                <th key={h}>
                  <Rich text={h} /> (mS cm⁻¹)
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.windows.map((w) => (
              <tr key={w.id} className={w.id === "full" ? "rve-full" : undefined}>
                <th scope="row">
                  {t(`explain.rve.${w.id}`)}
                  {!w.connected && <span className="warn"> ({t("explain.rveNoPath")})</span>}
                </th>
                <td>
                  {w.nx} × {w.ny}
                </td>
                {q.map((k) => (
                  <td key={k}>{ms(w.metrics[k])}</td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">{t("explain.rveChange")}</th>
              <td />
              {r.summary.map((s) => (
                <td key={s.quantity} className={`rve-${s.verdict}`}>
                  {s.verdict === "na" ? t("explain.rveNa") : pct(s.change)}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">{t("explain.rveSpread")}</th>
              <td />
              {r.summary.map((s) => (
                <td key={s.quantity} className={`rve-${s.verdict}`}>
                  {s.verdict === "na" ? "—" : pct(s.spread)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {r.percolation && <p className="small warn">{t("explain.rvePercolation")}</p>}
      <p className="small muted">{t("explain.rveHint")}</p>
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <tr>
      <th scope="row">
        <Rich text={k} />
      </th>
      <td>
        <Rich text={v} />
      </td>
    </tr>
  );
}

/** Dialog that explains the voxel model with the numbers of the open tab. */
export function ModelExplain({ tab, onClose }: { tab: PressureTab; onClose: () => void }) {
  const t = useT();
  // The setting as stored: the explanation says when and why it does not apply.
  const params = toModelParams(specValues(tab.specs), {
    ...tabModelOptions(tab),
    endCorrection: tab.endCorrection,
  });
  const key = JSON.stringify(params);
  // params is captured through key.
  const m = useMemo(() => describeModel(tab.structure, params), [tab.structure, key]);
  const [rve, setRve] = useState<{
    key: string;
    structure: Structure;
    result: RveCheck | null;
    error?: string;
  } | null>(null);
  const rveKey = `${key}|${tab.structure.nx}|${tab.structure.ny}`;
  const runRve = () => {
    setRve({ key: rveKey, structure: tab.structure, result: null });
    // Let the "running" state paint before the (short) synchronous computation.
    setTimeout(() => {
      try {
        setRve({ key: rveKey, structure: tab.structure, result: rveCheck(tab.structure, params) });
      } catch (err) {
        setRve({
          key: rveKey,
          structure: tab.structure,
          result: null,
          error: (err as Error).message,
        });
      }
    }, 30);
  };
  // A result belongs to the structure and parameters it was computed for.
  const rveNow = rve && rve.key === rveKey && rve.structure === tab.structure ? rve : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const endText =
    m.endCorrection === "on"
      ? t("explain.endOn")
      : m.endCorrection === "blocked"
        ? t("explain.endBlocked", {
            reason: t(`param.endBlocker.${endCorrectionBlocker(tab.structure, tab) ?? "autoGb"}`),
          })
        : t("explain.endOff");
  const grains =
    m.grainsAcross === null
      ? t("explain.grainsDrawn")
      : t("explain.grainsAuto", {
          n: count(m.grainsAcross),
          inner: count(Math.max(0, Math.ceil(m.grainsAcross) - 1)),
        });

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal explain"
        role="dialog"
        aria-modal="true"
        aria-labelledby="explain-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onb-top">
          <h2 id="explain-title">{t("explain.title")}</h2>
          <button
            type="button"
            className="btn small"
            onClick={onClose}
            aria-label={t("explain.close")}
          >
            ×
          </button>
        </div>
        <p className="small muted">{t("explain.lead")}</p>

        <h3>{t("explain.geometry")}</h3>
        <TilingFigure m={m} t={t} />
        <table className="kv-table">
          <tbody>
            <Row
              k={t("explain.voxel")}
              v={`$d$ = $D$_{p}/$k$ = ${len(tab.specs.particleSize.value)} / ${tab.cellsPerParticle} = ${len(m.d)}`}
            />
            <Row
              k={t("explain.grid")}
              v={`$N$_{x} × $N$_{y} = ${m.nx} × ${m.ny} → $W$ × $H$ × ${t("explain.depth")} = ${len(m.width)} × ${len(m.height)} × ${len(m.depth)}`}
            />
            <Row
              k={t("explain.sample")}
              v={`$A$ = ${Number((tab.specs.area.value * 1e4).toPrecision(3))} cm², $L$ = ${len(tab.specs.thickness.value)}`}
            />
            <Row k={t("explain.series")} v={`$L$/$H$ = ${count(m.series)}`} />
            <Row k={t("explain.parallel")} v={`$A$/($W$·$d$) = ${count(m.parallel)}`} />
            <Row
              k={t("explain.scale")}
              v={`$Z$ = $S$·$Z$_{grid}, $S$ = ($L$/$H$)($W$·$d$/$A$) = ${m.scale.toExponential(3)}`}
            />
            <Row
              k={t("explain.fullThickness")}
              v={`$N$_{y} = $L$/$d$ = ${count(m.rowsForThickness)}`}
            />
          </tbody>
        </table>
        <p className="small">{t("explain.geometryText")}</p>

        <h3>{t("explain.boundaries")}</h3>
        <ul className="small explain-list">
          <li>{t("explain.sides")}</li>
          <li>
            {t("explain.ends")} {grains}
          </li>
          <li>{endText}</li>
          {m.cracks && (
            <li>
              {t("explain.cracks", {
                faces: m.cracks.faces,
                w: len(m.cracks.width),
                eps: String(m.cracks.eps),
                sigma: String(m.cracks.sigma),
                series: count(m.series),
              })}
            </li>
          )}
          <li>
            {m.contacts
              ? m.contacts
                  .map((c) =>
                    t("explain.contactSide", {
                      side: t(`contact.${c.side}`),
                      rate: (c.contact * 100).toFixed(1),
                      gap: len(c.gap),
                      eps: String(c.eps),
                    }),
                  )
                  .join(" ")
              : t("explain.fullContact")}{" "}
            {t("explain.contactNote")}
          </li>
          {m.contacts?.some((c) => c.interphase || c.chargeTransfer) && (
            <li>
              {m.contacts
                .map((c) =>
                  t("explain.interface", {
                    side: t(`contact.${c.side}`),
                    interphase: c.interphase
                      ? t("explain.interphase", {
                          d: len(c.interphase.thickness),
                          sigma: String(c.interphase.sigma),
                          eps: String(c.interphase.eps),
                        }) + (c.interphaseUnderGap ? t("explain.interphaseUnderGap") : "")
                      : t("explain.off"),
                    ct: c.chargeTransfer
                      ? t("explain.ct", {
                          r: String(Number((c.chargeTransfer.r * 1e4).toPrecision(4))),
                          c: String(Number((c.chargeTransfer.c * 1e2).toPrecision(4))),
                        })
                      : t("explain.off"),
                  }),
                )
                .join(" ")}{" "}
              {t("explain.interfaceNote")}
            </li>
          )}
        </ul>

        <h3>{t("explain.elements")}</h3>
        <div className="table-scroll">
          <table className="param-table explain-table">
            <thead>
              <tr>
                <th>{t("explain.element")}</th>
                <th>
                  <Rich text="$L$" />
                </th>
                <th>
                  <Rich text="$A$" />
                </th>
                <th>
                  <Rich text="$R$" />
                </th>
                <th>
                  <Rich text="$C$" />
                </th>
                <th>
                  <Rich text="$f$_{c}" />
                </th>
              </tr>
            </thead>
            <tbody>
              {m.elements.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    {t(`explain.el.${e.id}`)}
                    {!e.scaled && <span className="muted"> *</span>}
                  </th>
                  <td>{len(e.length)}</td>
                  <td>{um2(e.area)}</td>
                  <td>{Number.isFinite(e.r) ? formatSi(e.r, "Ω") : "∞"}</td>
                  <td>{formatSi(e.c, "F")}</td>
                  <td>{formatSi(e.fc, "Hz")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted">{t("explain.elementsNote")}</p>

        <h3>{t("explain.structure")}</h3>
        <table className="kv-table">
          <tbody>
            <Row
              k={t("explain.cells")}
              v={t("explain.cellsValue", {
                bulk: m.cells.bulk,
                void: m.cells.void,
                legacy: m.cells.legacyGb,
              })}
            />
            <Row
              k={t("explain.solidFaces")}
              v={t("explain.facesValue", { gb: m.faces.solidGb, all: m.faces.solid })}
            />
            <Row
              k={t("explain.poreFaces")}
              v={t("explain.facesValue", { gb: m.faces.poreGb, all: m.faces.pore })}
            />
          </tbody>
        </table>

        <h3>{t("explain.rve")}</h3>
        <p className="small">{t("explain.rveText")}</p>
        <div className="form-row">
          <button
            type="button"
            className="btn small primary"
            onClick={runRve}
            disabled={!!rveNow && !rveNow.result && !rveNow.error}
          >
            {rveNow && !rveNow.result && !rveNow.error
              ? t("explain.rveRunning")
              : t("explain.rveRun")}
          </button>
          {rveNow?.result && (
            <span className={`small rve-${rveNow.result.verdict}`}>
              {t(`explain.rveOverall.${rveNow.result.verdict}`)}
            </span>
          )}
        </div>
        {rveNow?.error && <p className="small error">{rveNow.error}</p>}
        {rveNow?.result && <RveTable r={rveNow.result} t={t} />}

        <h3>{t("explain.limits")}</h3>
        <ul className="small explain-list">
          <li>{t("explain.limit2d")}</li>
          <li>{t("explain.limitThin")}</li>
          <li>{t("explain.limitStair")}</li>
          <li>{t("explain.limitPressure")}</li>
          {m.cells.legacyGb > 0 && <li className="warn">{t("explain.limitLegacy")}</li>}
        </ul>
      </div>
    </div>
  );
}
