import { useEffect, useState, type ReactNode } from "react";
import { setLang, useLang, useT, type MessageKey } from "../i18n/index.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { demoProject } from "../state/demo.ts";
import { setProject } from "../state/project.ts";

const KEY = "eis-voxel.onboarded";

export function shouldShowOnboarding(): boolean {
  return readStorage(KEY) !== "1";
}

type Glyph = "bulk" | "gb" | "void";

/**
 * Circuit symbol of one element: R‖C (bulk half voxel or δ-thick GB) or a pure
 * capacitor (void half voxel), drawn along a horizontal or vertical link.
 */
function Element({
  x,
  y,
  vertical,
  kind,
  scale = 1,
}: {
  x: number;
  y: number;
  vertical?: boolean;
  kind: Glyph;
  scale?: number;
}) {
  const color =
    kind === "gb" ? "var(--cell-gb)" : kind === "void" ? "var(--text-muted)" : "var(--cell-bulk)";
  return (
    <g transform={`translate(${x},${y})${vertical ? " rotate(90)" : ""} scale(${scale})`}>
      <rect x={-10} y={-6.5} width={20} height={13} rx={2} fill="var(--surface)" stroke={color} />
      {kind === "void" ? (
        <path
          d="M-10,0H-1.6M1.6,0H10M-1.6,-4.5V4.5M1.6,-4.5V4.5"
          stroke="var(--text)"
          strokeWidth={0.9}
          fill="none"
        />
      ) : (
        <>
          <path
            d="M-10,0H-7M7,0H10M-7,-3V3M7,-3V3M-7,-3H-4M4,-3H7M-7,3H-1.3M1.3,3H7M-1.3,0.6V5.4M1.3,0.6V5.4"
            stroke="var(--text)"
            strokeWidth={0.9}
            fill="none"
          />
          <rect
            x={-4}
            y={-4.6}
            width={8}
            height={3.2}
            fill={color}
            stroke="var(--text)"
            strokeWidth={0.6}
          />
        </>
      )}
    </g>
  );
}

/** Plot-label markup ($italic$, _{sub}) as SVG tspans. */
function SvgRich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let k = 0;
  for (const m of text.matchAll(/(\$[^$]+\$|_\{[^}]*\}|[^$_]+|[$_])/g)) {
    const tok = m[0];
    if (tok.startsWith("$") && tok.length > 1)
      out.push(
        <tspan key={k++} fontStyle="italic">
          {tok.slice(1, -1)}
        </tspan>,
      );
    else if (tok.startsWith("_{"))
      out.push(
        <tspan key={k++} baselineShift="sub" fontSize="75%">
          {tok.slice(2, -1)}
        </tspan>,
      );
    else out.push(tok);
  }
  return <>{out}</>;
}

/** Grains of the 3×3 example ("V" = void). */
const GRAINS = [
  ["A", "A", "B"],
  ["C", "A", "B"],
  ["C", "C", "V"],
];
const SHADE: Record<string, number> = { A: 1, B: 0.75, C: 0.55 };
/** Element symbols inside the grid are drawn smaller so three fit on one link. */
const IN_GRID = 0.8;

/**
 * Detail of the nodal network after Eckhardt et al. 2021, Fig. 1d: every voxel
 * node links to its four neighbours through two half-voxel elements; a face
 * between grains (or towards a void) adds one δ-thick GB element to that link only.
 * The top and bottom rows connect to the electrodes; the side walls carry no current.
 */
function ModelSchematic({ t }: { t: ReturnType<typeof useT> }) {
  const S = 72;
  const gx = 34;
  const gy = 30;
  const n = 3;
  const cx = (x: number) => gx + (x + 0.5) * S;
  const cy = (y: number) => gy + (y + 0.5) * S;
  const kind = (x: number, y: number): Glyph => (GRAINS[y][x] === "V" ? "void" : "bulk");
  const boundary = (a: string, b: string) => a !== b;
  const links: ReactNode[] = [];
  const faces: ReactNode[] = [];
  const glyphs: ReactNode[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
      ] as const) {
        const x2 = x + dx;
        const y2 = y + dy;
        if (x2 >= n || y2 >= n) continue;
        const vertical = dy === 1;
        const key = `${x}-${y}-${dx}`;
        links.push(
          <path
            key={key}
            d={`M${cx(x)},${cy(y)}L${cx(x2)},${cy(y2)}`}
            stroke="var(--text-muted)"
          />,
        );
        // Half elements a quarter voxel from each node.
        glyphs.push(
          <Element
            key={`${key}a`}
            x={cx(x) + (dx * S) / 4}
            y={cy(y) + (dy * S) / 4}
            vertical={vertical}
            kind={kind(x, y)}
            scale={IN_GRID}
          />,
          <Element
            key={`${key}b`}
            x={cx(x2) - (dx * S) / 4}
            y={cy(y2) - (dy * S) / 4}
            vertical={vertical}
            kind={kind(x2, y2)}
            scale={IN_GRID}
          />,
        );
        if (boundary(GRAINS[y][x], GRAINS[y2][x2])) {
          const fx = gx + x2 * S;
          const fy = gy + y2 * S;
          faces.push(
            <path
              key={key}
              d={vertical ? `M${gx + x * S},${fy}h${S}` : `M${fx},${gy + y * S}v${S}`}
              stroke="var(--cell-gb)"
              strokeWidth={4}
              strokeLinecap="round"
            />,
          );
          glyphs.push(
            <Element
              key={`${key}g`}
              x={(cx(x) + cx(x2)) / 2}
              y={(cy(y) + cy(y2)) / 2}
              vertical={vertical}
              kind="gb"
              scale={IN_GRID}
            />,
          );
        }
      }
    }
  // Electrode branches: half voxel from the top and bottom rows.
  for (let x = 0; x < n; x++)
    for (const [y, ey, dir] of [
      [0, gy - 8, -1],
      [n - 1, gy + n * S + 8, 1],
    ] as const) {
      links.push(
        <path key={`e${x}${y}`} d={`M${cx(x)},${cy(y)}V${ey}`} stroke="var(--text-muted)" />,
      );
      glyphs.push(
        <Element
          key={`e${x}${y}g`}
          x={cx(x)}
          y={cy(y) + (dir * S) / 4}
          vertical
          kind={kind(x, y)}
          scale={IN_GRID}
        />,
      );
    }

  const legend: { sym: ReactNode; label: string; detail: string }[] = [
    {
      sym: <Element x={0} y={0} kind="bulk" />,
      label: t("onb.model.lgBulk"),
      detail: "$L$ = $d$/2, $A$ = $d$²",
    },
    {
      sym: <Element x={0} y={0} kind="gb" />,
      label: t("onb.model.lgGb"),
      detail: "$L$ = $δ$, $A$ = $d$²",
    },
    {
      sym: <Element x={0} y={0} kind="void" />,
      label: t("onb.model.lgVoid"),
      detail: "$L$ = $d$/2, $σ$ = 0",
    },
    {
      sym: <path d="M-10,0H10" stroke="var(--cell-gb)" strokeWidth={4} strokeLinecap="round" />,
      label: t("onb.model.lgFace"),
      detail: t("onb.model.lgFaceDetail"),
    },
    {
      sym: <path d="M-10,-6V6M10,-6V6" stroke="var(--text-muted)" strokeDasharray="2 2" />,
      label: t("onb.model.lgSides"),
      detail: "$R$ = $L$/($σA$), $C$ = $ε$_{0}$ε$_{r}$A$/$L$",
    },
  ];

  return (
    <svg viewBox="0 0 490 298" className="onb-figure" role="img" aria-label={t("onb.model.title")}>
      {/* Electrodes */}
      {[gy - 14, gy + n * S + 8].map((y, i) => (
        <g key={y}>
          <rect x={gx} y={y} width={n * S} height={6} rx={1} fill="var(--text-muted)" />
          <text x={gx + n * S + 6} y={y + 6} fontSize={9} fill="var(--text-muted)">
            {i === 0 ? "WE" : "CE"}
          </text>
        </g>
      ))}
      {GRAINS.map((row, y) =>
        row.map((g, x) => (
          <rect
            key={`${x}-${y}`}
            x={gx + x * S + 0.5}
            y={gy + y * S + 0.5}
            width={S - 1}
            height={S - 1}
            fill={g === "V" ? "var(--cell-void)" : "var(--cell-bulk)"}
            fillOpacity={g === "V" ? 1 : SHADE[g]}
            stroke={g === "V" ? "var(--cell-void-edge)" : "none"}
          />
        )),
      )}
      {/* Side walls: no branches leave the grid sideways. */}
      {[gx, gx + n * S].map((x) => (
        <path
          key={x}
          d={`M${x},${gy}V${gy + n * S}`}
          stroke="var(--text-muted)"
          strokeDasharray="2 2"
        />
      ))}
      {faces}
      {links}
      {glyphs}
      {GRAINS.map((row, y) =>
        row.map((_, x) => (
          <circle key={`n${x}-${y}`} cx={cx(x)} cy={cy(y)} r={2.4} fill="var(--text)" />
        )),
      )}
      <text
        x={gx + 1.5 * S}
        y={gy + n * S + 30}
        fontSize={9}
        textAnchor="middle"
        fill="var(--text-muted)"
      >
        ← <tspan fontStyle="italic">d</tspan> = <tspan fontStyle="italic">D</tspan>
        <tspan baselineShift="sub" fontSize="75%">
          p
        </tspan>{" "}
        / <tspan fontStyle="italic">k</tspan> →
      </text>
      {legend.map((l, i) => (
        <g key={i} transform={`translate(${gx + n * S + 36},${30 + i * 50})`}>
          <g transform="translate(12,0)">{l.sym}</g>
          <text x={30} y={3.5} fontSize={10} fill="var(--text)">
            <SvgRich text={l.label} />
          </text>
          <text x={30} y={17} fontSize={9} fill="var(--text-muted)">
            <SvgRich text={l.detail} />
          </text>
        </g>
      ))}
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
