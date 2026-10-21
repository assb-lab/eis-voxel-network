import { useEffect, useState, type ReactNode } from "react";
import { setLang, useLang, useT, type MessageKey } from "../i18n/index.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { demoProject } from "../state/demo.ts";
import { setProject } from "../state/project.ts";

const KEY = "eis-voxel.onboarded";

export function shouldShowOnboarding(): boolean {
  return readStorage(KEY) !== "1";
}

/** Branch element: R‖C (rc), capacitor only (c) or a δ-thick GB element (gb). */
function Element({ x, y, kind }: { x: number; y: number; kind: "rc" | "c" | "gb" }) {
  const color =
    kind === "gb" ? "var(--cell-gb)" : kind === "c" ? "var(--text-muted)" : "var(--cell-bulk)";
  return (
    <g transform={`translate(${x},${y})`}>
      <rect
        x={-13}
        y={-7}
        width={26}
        height={14}
        rx={3}
        fill="var(--surface)"
        stroke={color}
        strokeWidth={1.4}
      />
      <text x={0} y={3.5} fontSize={8.5} textAnchor="middle" fill="var(--text)">
        {kind === "c" ? "C" : "R‖C"}
      </text>
    </g>
  );
}

function Cell({ x, y, kind }: { x: number; y: number; kind: "bulk" | "gb" | "void" }) {
  const fill =
    kind === "gb" ? "var(--cell-gb)" : kind === "void" ? "var(--cell-void)" : "var(--cell-bulk)";
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={34}
        height={34}
        rx={4}
        fill={fill}
        stroke={kind === "void" ? "var(--cell-void-edge)" : "none"}
      />
      <circle cx={x + 17} cy={y + 17} r={2.6} fill="rgba(0,0,0,0.45)" />
    </g>
  );
}

/** The three link types of the nodal network (Eckhardt et al. 2021, Fig. 1d). */
function ModelSchematic({ t }: { t: ReturnType<typeof useT> }) {
  const rows: {
    a: "bulk" | "gb" | "void";
    b: "bulk" | "gb" | "void";
    els: ("rc" | "c" | "gb")[];
    label: MessageKey;
  }[] = [
    { a: "bulk", b: "bulk", els: ["rc", "rc"], label: "onb.model.bulk" },
    { a: "bulk", b: "bulk", els: ["rc", "gb", "rc"], label: "onb.model.gb" },
    { a: "bulk", b: "void", els: ["rc", "c"], label: "onb.model.void" },
  ];
  return (
    <svg viewBox="0 0 420 150" className="onb-figure" role="img" aria-label={t("onb.model.title")}>
      {rows.map((r, i) => {
        const y = 8 + i * 48;
        const xs = r.els.map((_, k) => 120 + ((k + 1) * 150) / (r.els.length + 1));
        return (
          <g key={i}>
            <Cell x={60} y={y} kind={r.a} />
            {r.els.length === 3 && (
              <rect x={194} y={y} width={4} height={34} fill="var(--cell-gb)" />
            )}
            <Cell x={250} y={y} kind={r.b} />
            <path d={`M77,${y + 17}H267`} stroke="var(--text-muted)" strokeWidth={1} />
            {r.els.map((e, k) => (
              <Element key={k} x={xs[k]} y={y + 17} kind={e} />
            ))}
            <text x={296} y={y + 21} fontSize={10} fill="var(--text)">
              {t(r.label)}
            </text>
          </g>
        );
      })}
      <text x={4} y={146} fontSize={9} fill="var(--text-muted)">
        R = L / (σA), C = εA / L
      </text>
    </svg>
  );
}

interface Step {
  title: MessageKey;
  body: MessageKey;
  figure?: ReactNode;
}

export function Onboarding({ onClose }: { onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const [i, setI] = useState(0);

  const steps: Step[] = [
    { title: "onb.welcome.title", body: "onb.welcome.body" },
    { title: "onb.model.title", body: "onb.model.body", figure: <ModelSchematic t={t} /> },
    { title: "onb.draw.title", body: "onb.draw.body" },
    { title: "onb.data.title", body: "onb.data.body" },
    { title: "onb.fit.title", body: "onb.fit.body" },
    { title: "onb.tabs.title", body: "onb.tabs.body" },
  ];
  const step = steps[i];
  const last = i === steps.length - 1;

  const finish = (demo: boolean) => {
    writeStorage(KEY, "1");
    if (demo) setProject(demoProject());
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
      if (e.key === "ArrowRight") setI((v) => Math.min(steps.length - 1, v + 1));
      if (e.key === "ArrowLeft") setI((v) => Math.max(0, v - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => finish(false)}>
      <div
        className="modal onboarding"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onb-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onb-top">
          <span className="muted small">
            {i + 1} / {steps.length}
          </span>
          <div className="segmented" role="group">
            {(["en", "ja"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
                {l === "en" ? "EN" : "日本語"}
              </button>
            ))}
          </div>
        </div>
        <h2 id="onb-title">{t(step.title)}</h2>
        {step.figure}
        <div className="onb-body">
          {t(step.body)
            .split("\n")
            .map((p, k) => (
              <p key={k}>{p}</p>
            ))}
        </div>
        <div className="onb-dots" aria-hidden="true">
          {steps.map((_, k) => (
            <span key={k} className={k === i ? "on" : undefined} />
          ))}
        </div>
        <div className="onb-actions">
          <button type="button" className="btn" onClick={() => finish(false)}>
            {t("onb.skip")}
          </button>
          <span className="spacer" />
          {i > 0 && (
            <button type="button" className="btn" onClick={() => setI(i - 1)}>
              {t("onb.back")}
            </button>
          )}
          {last ? (
            <>
              <button type="button" className="btn" onClick={() => finish(false)}>
                {t("onb.startEmpty")}
              </button>
              <button type="button" className="btn primary" onClick={() => finish(true)}>
                {t("onb.loadDemo")}
              </button>
            </>
          ) : (
            <button type="button" className="btn primary" onClick={() => setI(i + 1)}>
              {t("onb.next")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
