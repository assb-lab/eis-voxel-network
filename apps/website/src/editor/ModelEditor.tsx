import {
  BULK,
  GB,
  VOID,
  convertGbCells,
  anyFace,
  copyEdges,
  cracksOf,
  countCells,
  edgesOf,
  emptyEdges,
  encodeEdges,
  fillRectEdges,
  generateGrains,
  hIndex,
  outlineRect,
  resize,
  vIndex,
  voidBoundaries,
  withVoidBoundaries,
  type Structure,
  type ElectrodeContacts,
} from "@eis/core";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";
import { ExpandBackdrop, ExpandButton, useExpanded } from "../lib/expand.tsx";
import { registerEditor } from "./bus.ts";
import { useThemePref } from "../lib/theme.ts";
import { downloadBlob, downloadText } from "../plot/export.ts";
import { drawModel, geometry, hitCell, themePalette, toGrid } from "./draw.ts";
import { IMAGE_ACCEPT, cellLuminance, loadImage, loadImageFile, traceStructure } from "./image.ts";
import { ImageAdjust } from "./ImageAdjust.tsx";
import { modelSvg } from "./modelSvg.ts";
import {
  facesAlong,
  fillRect,
  floodFill,
  lineCells,
  nearestFace,
  paintBrush,
  type Face,
} from "./tools.ts";
import { IDENTITY } from "./transform.ts";
import type { Underlay } from "@eis/project";

export type { Underlay } from "@eis/project";

export interface ModelEditorProps {
  /** Tab id: makes the editor reachable for programmatic edits (editor/bus.ts). */
  tabId?: string;
  endCorrection?: boolean;
  /** Physical grain size D_p [m], to show the voxel size a generation will set. */
  particleSize?: number;
  electrodes?: ElectrodeContacts;
  structure: Structure;
  onChange: (s: Structure, cellsPerParticle?: number) => void;
  cellsPerParticle: number;
  autoGb: boolean;
  underlay: Underlay | null;
  onUnderlayChange: (u: Underlay | null) => void;
  /** Normalised current density per cell, shown as a heat map when given. */
  current?: Float64Array | null;
  name: string;
}

type Tool = "pen" | "rect" | "fill";
/** Pseudo materials that draw / erase grain boundaries or cracks on voxel faces. */
const GB_ADD = 10;
const GB_ERASE = 11;
const CRACK_ADD = 12;
const CRACK_ERASE = 13;
const TYPES = [BULK, VOID, GB_ADD, GB_ERASE, CRACK_ADD, CRACK_ERASE] as const;
const isBoundaryPaint = (p: number) => p >= GB_ADD && p <= CRACK_ERASE;
const isCrackPaint = (p: number) => p === CRACK_ADD || p === CRACK_ERASE;
const isFaceErase = (p: number) => p === GB_ERASE || p === CRACK_ERASE;
/** Swatch class per face paint (cell types use their number). */
const SWATCH: Record<number, string> = {
  [GB_ADD]: "edge",
  [GB_ERASE]: "erase",
  [CRACK_ADD]: "crack",
  [CRACK_ERASE]: "erase",
};

/** Grain-boundary coverage of bulk–bulk faces, matching the active network. */
function boundaryStats(
  s: Structure,
  autoGb: boolean,
  cellsPerParticle: number,
): { gb: number; faces: number } {
  const e = edgesOf(s);
  const k = Math.max(1, Math.round(cellsPerParticle));
  let gb = 0;
  let faces = 0;
  for (let y = 0; y < s.ny; y++)
    for (let x = 0; x < s.nx; x++) {
      if (s.cells[y * s.nx + x] !== BULK) continue;
      if (x + 1 < s.nx && s.cells[y * s.nx + x + 1] === BULK) {
        faces++;
        gb += e.h[hIndex(s.nx, x, y)] || (autoGb && (x + 1) % k === 0) ? 1 : 0;
      }
      if (y + 1 < s.ny && s.cells[(y + 1) * s.nx + x] === BULK) {
        faces++;
        gb += e.v[vIndex(s.nx, x, y)] || (autoGb && (y + 1) % k === 0) ? 1 : 0;
      }
    }
  return { gb, faces };
}

function snapshot(s: Structure): Structure {
  return {
    nx: s.nx,
    ny: s.ny,
    cells: Uint8Array.from(s.cells),
    edges: copyEdges(edgesOf(s)),
    cracks: copyEdges(cracksOf(s)),
  };
}
const MAX_GRID = 96;

/** Length in µm with three significant digits. */
function fmtLen(m: number): string {
  return `${Number((m * 1e6).toPrecision(3))} µm`;
}
const VOID_GB_KEY = "eis-voxel.voidGb";

function useDarkSignal(): number {
  // Re-render when the effective colour scheme changes (theme pref or OS).
  const pref = useThemePref();
  const [n, setN] = useState(0);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setN((v) => v + 1);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return n + (pref === "dark" ? 1000 : pref === "light" ? 2000 : 0);
}

export function ModelEditor(props: ModelEditorProps) {
  const t = useT();
  const { structure, onChange, underlay } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(480);
  const [tool, setTool] = useState<Tool>("pen");
  const [paint, setPaint] = useState<number>(VOID);
  const [brush, setBrush] = useState(1);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [rect, setRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hoverFace, setHoverFace] = useState<Face | null>(null);
  /** Boundary rectangle: outline only (one grain) or every face inside. */
  const [rectFaces, setRectFaces] = useState<"outline" | "all">("outline");
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [showGen, setShowGen] = useState(false);
  const [showTrace, setShowTrace] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);
  const [gen, setGen] = useState({
    grain: props.cellsPerParticle,
    gbLines: true,
    voidFraction: 0.08,
    voidCluster: 3,
    seed: 1,
  });
  // The generator starts from the current k; generating sets k to g (keeping D_p).
  useEffect(() => {
    setGen((g) =>
      g.grain === props.cellsPerParticle ? g : { ...g, grain: props.cellsPerParticle },
    );
  }, [props.cellsPerParticle]);
  const [trace, setTrace] = useState({
    voidBelow: 0.3,
    gbBelow: 0.3,
    invert: false,
    /** What the mid-brightness lines become: grain boundaries or cracks. */
    midAs: "gb" as "gb" | "crack",
  });
  const [error, setError] = useState<string | null>(null);
  /** Line every pore with a grain boundary after each edit. */
  const [voidGb, setVoidGb] = useState(() => readStorage(VOID_GB_KEY) !== "0");
  const themeSignal = useDarkSignal();

  // Working copy while dragging; committed on pointer up.
  const work = useRef<Structure | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const lastPt = useRef<{ u: number; v: number } | null>(null);
  // History entries; `k` records a change of cells per particle made by the same step.
  type Step = { s: Structure; k?: { from: number; to: number } };
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const [, bump] = useState(0);
  const [expanded, setExpanded] = useExpanded(cardRef);
  /** Height left for the canvas in the expanded view (the card fills the window). */
  const [roomHeight, setRoomHeight] = useState(0);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      setWidth(el.clientWidth);
      setRoomHeight(el.clientHeight);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    if (underlay?.src)
      loadImage(underlay.src)
        .then((img) => alive && setImage(img))
        .catch(() => alive && setImage(null));
    else setImage(null);
    return () => {
      alive = false;
    };
  }, [underlay?.src]);

  const geo = useMemo(
    () =>
      geometry(
        structure,
        width,
        expanded ? Math.max(320, roomHeight) : Math.min(620, Math.max(320, width * 1.1)),
      ),
    [structure, width, expanded, roomHeight],
  );

  const labels = useMemo(
    () => ({
      area: "A",
      thickness: "L",
      top: t("model.electrodeTop"),
      bottom: t("model.electrodeBottom"),
    }),
    [t],
  );

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(geo.width * dpr);
    c.height = Math.round(geo.height * dpr);
    c.style.width = `${geo.width}px`;
    c.style.height = `${geo.height}px`;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = work.current ?? structure;
    drawModel(ctx, s, geo, {
      palette: themePalette(),
      autoGb: props.autoGb,
      cellsPerParticle: props.cellsPerParticle,
      image: underlay?.visible ? image : null,
      imageOpacity: underlay?.opacity ?? 0.5,
      imageInFront: underlay?.front ?? true,
      imageTransform: underlay?.transform,
      current: props.current,
      hover:
        hover && !isBoundaryPaint(paint) ? { ...hover, size: tool === "pen" ? brush : 1 } : null,
      hoverFace: isBoundaryPaint(paint) && tool === "pen" ? hoverFace : null,
      rect,
      labels,
      electrodes: props.electrodes,
      endCorrection: props.endCorrection,
    });
    // themeSignal is read so theme changes trigger a redraw.
    void themeSignal;
  }, [
    geo,
    structure,
    props.autoGb,
    props.cellsPerParticle,
    props.current,
    underlay,
    image,
    hover,
    rect,
    tool,
    brush,
    paint,
    hoverFace,
    labels,
    themeSignal,
    props.electrodes,
    props.endCorrection,
  ]);

  useEffect(redraw, [redraw]);

  /** Commit new cells and/or boundaries (missing parts keep their current state). */
  const commit = useCallback(
    (
      next: { cells?: Uint8Array; edges?: Structure["edges"]; cracks?: Structure["cracks"] },
      cellsPerParticle?: number,
    ) => {
      past.current.push({
        s: snapshot(structure),
        ...(cellsPerParticle !== undefined
          ? { k: { from: props.cellsPerParticle, to: cellsPerParticle } }
          : {}),
      });
      if (past.current.length > 100) past.current.shift();
      future.current = [];
      const s: Structure = {
        nx: structure.nx,
        ny: structure.ny,
        cells: next.cells ?? Uint8Array.from(structure.cells),
        edges: next.edges ?? copyEdges(edgesOf(structure)),
      };
      // Cracks are stored only while there are any (older files have none).
      const cracks = next.cracks ?? structure.cracks;
      if (anyFace(cracks)) s.cracks = copyEdges(cracks!);
      onChange(voidGb ? withVoidBoundaries(s) : s, cellsPerParticle);
      bump((v) => v + 1);
    },
    [structure, onChange, voidGb, props.cellsPerParticle],
  );

  /** Faces around voids that differ from the rule (e.g. in projects saved before it). */
  const voidPending = useMemo(() => {
    if (!voidGb) return 0;
    const want = encodeEdges(voidBoundaries(structure));
    const have = encodeEdges(edgesOf(structure));
    let n = 0;
    for (let i = 0; i < want.length; i++) if (want[i] !== have[i]) n++;
    return n;
  }, [structure, voidGb]);

  const toggleVoidGb = (on: boolean) => {
    setVoidGb(on);
    writeStorage(VOID_GB_KEY, on ? "1" : "0");
    if (on) {
      const edges = voidBoundaries(structure);
      if (encodeEdges(edges) !== encodeEdges(edgesOf(structure))) commit({ edges });
    }
  };

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev || prev.s.nx !== structure.nx || prev.s.ny !== structure.ny) return;
    future.current.push({ s: snapshot(structure), k: prev.k });
    // Restore k only if nobody changed it after this step (e.g. in the parameter form).
    onChange(prev.s, prev.k && props.cellsPerParticle === prev.k.to ? prev.k.from : undefined);
    bump((v) => v + 1);
  }, [structure, onChange, props.cellsPerParticle]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next || next.s.nx !== structure.nx || next.s.ny !== structure.ny) return;
    past.current.push({ s: snapshot(structure), k: next.k });
    onChange(next.s, next.k && props.cellsPerParticle === next.k.from ? next.k.to : undefined);
    bump((v) => v + 1);
  }, [structure, onChange, props.cellsPerParticle]);

  // Programmatic edits (e.g. WebMCP) use this editor's commit and history.
  useEffect(() => {
    if (!props.tabId) return;
    return registerEditor({
      tabId: props.tabId,
      structure,
      commit: (next) => commit(next),
      undo: () => {
        if (!past.current.length) return false;
        undo();
        return true;
      },
      redo: () => {
        if (!future.current.length) return false;
        redo();
        return true;
      },
    });
  }, [props.tabId, structure, commit, undo, redo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const modal = target?.closest('[aria-modal="true"]');
      if (modal && modal !== cardRef.current) return;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod) return;
      const k = e.key.toLowerCase();
      if (k === "b") setPaint(BULK);
      else if (k === "g" || k === "e" || k === "c" || k === "x") {
        setPaint(k === "g" ? GB_ADD : k === "e" ? GB_ERASE : k === "c" ? CRACK_ADD : CRACK_ERASE);
        setTool((current) => (current === "fill" ? "pen" : current));
      } else if (k === "v") setPaint(VOID);
      else if (k === "p") setTool("pen");
      else if (k === "r") setTool("rect");
      else if (k === "f" && !isBoundaryPaint(paint)) setTool("fill");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, paint]);

  const cellFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return hitCell(geo, structure, e.clientX - r.left, e.clientY - r.top);
  };

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return toGrid(geo, e.clientX - r.left, e.clientY - r.top);
  };

  /** Set or clear grain boundaries (or cracks) on the faces along a drag segment. */
  const paintFaces = (s: Structure, a: { u: number; v: number }, b: { u: number; v: number }) => {
    const e = isCrackPaint(paint) ? s.cracks! : s.edges!;
    const value = isFaceErase(paint) ? 0 : 1;
    for (const f of facesAlong(a, b, s.nx, s.ny)) {
      if (f.dir === "h") e.h[hIndex(s.nx, f.x, f.y)] = value;
      else e.v[vIndex(s.nx, f.x, f.y)] = value;
    }
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const c = cellFromEvent(e);
    const pt = pointFromEvent(e);
    const boundary = isBoundaryPaint(paint);
    if (!c && !(boundary && tool === "pen")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const draft = snapshot(structure);
    if (tool === "fill" && !boundary && c) {
      floodFill(draft.cells, structure.nx, structure.ny, c.x, c.y, paint);
      commit({ cells: draft.cells });
      return;
    }
    work.current = draft;
    if (tool === "pen") {
      if (boundary) {
        paintFaces(draft, pt, pt);
        lastPt.current = pt;
      } else if (c) {
        paintBrush(draft.cells, structure.nx, structure.ny, c.x, c.y, brush, paint);
        last.current = c;
      }
      redraw();
    } else if (c) {
      setRect({ x0: c.x, y0: c.y, x1: c.x, y1: c.y });
    }
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = cellFromEvent(e);
    const pt = pointFromEvent(e);
    setHover(c);
    setHoverFace(nearestFace(pt.u, pt.v, structure.nx, structure.ny));
    if (!work.current) return;
    if (tool === "pen" && isBoundaryPaint(paint) && lastPt.current) {
      paintFaces(work.current, lastPt.current, pt);
      lastPt.current = pt;
      redraw();
    } else if (tool === "pen" && last.current && c) {
      for (const [x, y] of lineCells(last.current.x, last.current.y, c.x, c.y))
        paintBrush(work.current.cells, structure.nx, structure.ny, x, y, brush, paint);
      last.current = c;
      redraw();
    } else if (tool === "rect" && rect && c) {
      setRect({ ...rect, x1: c.x, y1: c.y });
    }
  };

  const onUp = () => {
    const draft = work.current;
    if (!draft) return;
    if (tool === "rect" && rect) {
      const { x0, y0, x1, y1 } = rect;
      if (isBoundaryPaint(paint)) {
        // The same rectangle tools act on the GB faces or on the crack faces.
        const crack = isCrackPaint(paint);
        const layer = { ...draft, edges: crack ? draft.cracks : draft.edges };
        const faces = isFaceErase(paint)
          ? fillRectEdges(
              { ...layer, edges: outlineRect(layer, x0, y0, x1, y1, 0) },
              x0,
              y0,
              x1,
              y1,
              0,
            )
          : rectFaces === "outline"
            ? outlineRect(layer, x0, y0, x1, y1, 1)
            : fillRectEdges(layer, x0, y0, x1, y1, 1);
        if (crack) draft.cracks = faces;
        else draft.edges = faces;
      } else fillRect(draft.cells, structure.nx, x0, y0, x1, y1, paint);
    }
    work.current = null;
    last.current = null;
    lastPt.current = null;
    setRect(null);
    commit(draft);
  };

  const setSize = (nx: number, ny: number) => {
    nx = Math.max(2, Math.min(MAX_GRID, Math.round(nx) || 2));
    ny = Math.max(2, Math.min(MAX_GRID, Math.round(ny) || 2));
    if (nx === structure.nx && ny === structure.ny) return;
    past.current = [];
    future.current = [];
    const s = resize(structure, nx, ny);
    onChange(voidGb ? withVoidBoundaries(s) : s);
  };

  // Generate, trace and clear replace the whole model, cracks included (Undo restores them).
  const noCracks = () => emptyEdges(structure.nx, structure.ny);

  const generate = () => {
    const s = generateGrains({ nx: structure.nx, ny: structure.ny, ...gen, voidGb });
    commit({ cells: s.cells, edges: s.edges, cracks: noCracks() }, gen.grain);
  };

  const onImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const src = await loadImageFile(file);
      props.onUnderlayChange({ src, name: file.name, opacity: 0.5, visible: true, front: true });
    } catch (err) {
      setError(`${t("model.imageError")}: ${(err as Error).message}`);
    }
  };

  const applyTrace = async () => {
    if (!underlay) return;
    const lum = await cellLuminance(underlay.src, structure.nx, structure.ny, underlay.transform);
    // Mid-brightness cells become grain boundaries (or cracks) on their faces.
    const traced = convertGbCells(traceStructure(lum, structure.nx, structure.ny, trace));
    if (trace.midAs === "crack")
      commit({
        cells: traced.cells,
        edges: emptyEdges(structure.nx, structure.ny),
        cracks: traced.edges,
      });
    else commit({ cells: traced.cells, edges: traced.edges, cracks: noCracks() });
  };

  const counts = countCells(structure);
  const faces = boundaryStats(structure, props.autoGb, props.cellsPerParticle);
  const total = structure.nx * structure.ny;
  const pct = (n: number) => `${((100 * n) / total).toFixed(1)}%`;
  const typeLabel = (c: number) =>
    c === GB_ADD
      ? t("model.gb")
      : c === GB_ERASE
        ? t("model.gbErase")
        : c === CRACK_ADD
          ? t("model.crack")
          : c === CRACK_ERASE
            ? t("model.crackErase")
            : c === GB
              ? t("model.gbCell")
              : c === VOID
                ? t("model.void")
                : t("model.bulk");
  const typeKey = (c: number) =>
    ({
      [BULK]: "B",
      [VOID]: "V",
      [GB_ADD]: "G",
      [GB_ERASE]: "E",
      [CRACK_ADD]: "C",
      [CRACK_ERASE]: "X",
    })[c] ?? "";

  const exportFigure = () =>
    downloadText(
      `${props.name}_model${props.endCorrection ? "_end_corrected" : ""}.svg`,
      modelSvg(structure, themePalette(), {
        autoGb: props.autoGb,
        cellsPerParticle: props.cellsPerParticle,
        electrodes: props.electrodes,
        endCorrection: props.endCorrection,
        labels: {
          bulk: t("model.bulk"),
          gb: t("model.gb"),
          void: t("model.void"),
          top: t("model.electrodeTop"),
          bottom: t("model.electrodeBottom"),
          area: "A",
          thickness: "L",
        },
      }),
      "image/svg+xml",
    );

  const exportPng = () =>
    canvasRef.current?.toBlob(
      (b) =>
        b &&
        downloadBlob(`${props.name}_model${props.endCorrection ? "_end_corrected" : ""}.png`, b),
    );

  return (
    <>
      {expanded && <ExpandBackdrop onClose={() => setExpanded(false)} />}
      <section
        ref={cardRef}
        className={`card model-card ${expanded ? "expanded" : ""}`}
        role={expanded ? "dialog" : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? t("model.title") : undefined}
        tabIndex={expanded ? -1 : undefined}
      >
        <h2>
          {t("model.title")}
          <span className="spacer" />
          <button
            type="button"
            className="btn small"
            onClick={exportFigure}
            title={t("export.svgHint")}
          >
            SVG
          </button>
          <button type="button" className="btn small" onClick={exportPng}>
            PNG
          </button>
          <ExpandButton expanded={expanded} onChange={setExpanded} />
        </h2>

        <div className="editor-toolbar">
          <div className="segmented" role="group" aria-label={t("model.material")}>
            {TYPES.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={paint === c}
                onClick={() => {
                  setPaint(c);
                  if (isBoundaryPaint(c) && tool === "fill") setTool("pen");
                }}
                title={`${typeLabel(c)} (${typeKey(c)})`}
              >
                <span className={`swatch swatch-${SWATCH[c] ?? c}`} />
                {typeLabel(c)}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label={t("model.tool")}>
            {(["pen", "rect", "fill"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={tool === k}
                disabled={k === "fill" && isBoundaryPaint(paint)}
                onClick={() => setTool(k)}
                title={`${t(`model.tool.${k}`)} (${k[0].toUpperCase()})`}
              >
                {t(`model.tool.${k}`)}
              </button>
            ))}
          </div>
          {tool === "rect" && (paint === GB_ADD || paint === CRACK_ADD) && (
            <div className="segmented" role="group" aria-label={t("model.rectFaces")}>
              {(["outline", "all"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={rectFaces === m}
                  onClick={() => setRectFaces(m)}
                  title={t(`model.rectFaces.${m}Hint`)}
                >
                  {t(`model.rectFaces.${m}`)}
                </button>
              ))}
            </div>
          )}
          {tool === "pen" && !isBoundaryPaint(paint) && (
            <label className="inline">
              {t("model.brush")}
              <select value={brush} onChange={(e) => setBrush(Number(e.target.value))}>
                {[1, 2, 3, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}×{n}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="btn small"
            onClick={undo}
            disabled={!past.current.length}
            title="Ctrl/⌘+Z"
          >
            ↶ {t("model.undo")}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={redo}
            disabled={!future.current.length}
            title="Ctrl/⌘+Shift+Z"
          >
            ↷ {t("model.redo")}
          </button>
          <label className="inline" title={t("model.voidGbHint")}>
            <input
              type="checkbox"
              checked={voidGb}
              onChange={(e) => toggleVoidGb(e.target.checked)}
            />
            {t("model.voidGb")}
          </label>
        </div>

        <div className="editor-body">
          <div className="editor-canvas" ref={wrapRef}>
            <canvas
              ref={canvasRef}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onPointerLeave={() => setHover(null)}
              aria-label={t("model.title")}
            />
          </div>
          <div className="editor-side">
            {isBoundaryPaint(paint) && (
              <p className="hint small muted">
                {t(isCrackPaint(paint) ? "model.crackDrawHint" : "model.gbDrawHint")}
              </p>
            )}
            {voidPending > 0 && (
              <div className="subpanel legacy-gb">
                <span className="small">{t("model.voidGbPending", { n: voidPending })}</span>
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => commit({ edges: voidBoundaries(structure) })}
                >
                  {t("model.voidGbApply")}
                </button>
              </div>
            )}
            {counts.gb > 0 && (
              <div className="subpanel legacy-gb">
                <span className="small">{t("model.legacyGb", { n: counts.gb })}</span>
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => {
                    const c = convertGbCells(structure);
                    commit({ cells: c.cells, edges: c.edges });
                  }}
                >
                  {t("model.convertGb")}
                </button>
              </div>
            )}
            <div className="editor-stats small">
              <span>
                <span className="swatch swatch-0" /> {t("model.bulk")} {pct(counts.bulk)}
              </span>
              <span title={t("model.gbFacesHint")}>
                <span className="swatch swatch-edge" /> {t("model.gb")}{" "}
                {faces.faces ? `${((100 * faces.gb) / faces.faces).toFixed(1)}%` : "—"}
              </span>
              <span>
                <span className="swatch swatch-2" /> {t("model.void")} {pct(counts.void)}
              </span>
              {hover && (
                <span className="muted">
                  ({hover.x}, {hover.y}){" "}
                  {typeLabel(structure.cells[hover.y * structure.nx + hover.x])}
                </span>
              )}
            </div>

            <div className="editor-row">
              <label className="inline">
                N<sub>x</sub>
                <input
                  type="number"
                  min={2}
                  max={MAX_GRID}
                  value={structure.nx}
                  onChange={(e) => setSize(Number(e.target.value), structure.ny)}
                  style={{ width: 56 }}
                />
              </label>
              <label className="inline">
                N<sub>y</sub>
                <input
                  type="number"
                  min={2}
                  max={MAX_GRID}
                  value={structure.ny}
                  onChange={(e) => setSize(structure.nx, Number(e.target.value))}
                  style={{ width: 56 }}
                />
              </label>
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  commit({
                    cells: new Uint8Array(total).fill(BULK),
                    edges: emptyEdges(structure.nx, structure.ny),
                    cracks: noCracks(),
                  })
                }
              >
                {t("model.clear")}
              </button>
              <button
                type="button"
                className={`btn small ${showGen ? "active" : ""}`}
                onClick={() => setShowGen(!showGen)}
              >
                {t("model.generator")}
              </button>
            </div>

            {showGen && (
              <div className="subpanel">
                <label className="inline">
                  {t("model.gen.grain")}
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={gen.grain}
                    onChange={(e) =>
                      setGen({
                        ...gen,
                        grain: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)),
                      })
                    }
                    style={{ width: 52 }}
                  />
                </label>
                {props.particleSize !== undefined && (
                  <span className="small muted" title={t("model.gen.sizeHint")}>
                    {t("model.gen.size", {
                      dp: fmtLen(props.particleSize),
                      d: fmtLen(props.particleSize / gen.grain),
                    })}
                  </span>
                )}
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={gen.gbLines}
                    onChange={(e) => setGen({ ...gen, gbLines: e.target.checked })}
                  />
                  {t("model.gen.gbLines")}
                </label>
                <label className="inline">
                  {t("model.gen.voidFraction")}
                  <input
                    type="number"
                    min={0}
                    max={90}
                    step={1}
                    value={Math.round(gen.voidFraction * 100)}
                    onChange={(e) => setGen({ ...gen, voidFraction: Number(e.target.value) / 100 })}
                    style={{ width: 52 }}
                  />
                  %
                </label>
                <label className="inline">
                  {t("model.gen.cluster")}
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={gen.voidCluster}
                    onChange={(e) =>
                      setGen({ ...gen, voidCluster: Math.max(1, Number(e.target.value)) })
                    }
                    style={{ width: 52 }}
                  />
                </label>
                <label className="inline">
                  {t("model.gen.seed")}
                  <input
                    type="number"
                    value={gen.seed}
                    onChange={(e) => setGen({ ...gen, seed: Number(e.target.value) })}
                    style={{ width: 60 }}
                  />
                </label>
                <button type="button" className="btn small primary" onClick={generate}>
                  {t("model.gen.run")}
                </button>
                <p className="hint small muted">{t("model.gen.hint")}</p>
              </div>
            )}

            <div className="editor-row underlay">
              <label className="btn small file-btn">
                {t("model.image.load")}
                <input
                  type="file"
                  accept={IMAGE_ACCEPT}
                  onChange={(e) => {
                    void onImage(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {underlay && (
                <>
                  <span className="muted small ellipsis" title={underlay.name}>
                    {underlay.name}
                  </span>
                  <label className="inline">
                    <input
                      type="checkbox"
                      checked={underlay.visible}
                      onChange={(e) =>
                        props.onUnderlayChange({ ...underlay, visible: e.target.checked })
                      }
                    />
                    {t("model.image.show")}
                  </label>
                  <label className="inline grow">
                    {t("model.image.opacity")}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(underlay.opacity * 100)}
                      onChange={(e) =>
                        props.onUnderlayChange({
                          ...underlay,
                          opacity: Number(e.target.value) / 100,
                        })
                      }
                    />
                    <span className="num">{Math.round(underlay.opacity * 100)}%</span>
                  </label>
                  <div className="segmented" role="group">
                    <button
                      type="button"
                      aria-pressed={underlay.front}
                      onClick={() => props.onUnderlayChange({ ...underlay, front: true })}
                    >
                      {t("model.image.front")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={!underlay.front}
                      onClick={() => props.onUnderlayChange({ ...underlay, front: false })}
                    >
                      {t("model.image.back")}
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`btn small ${showAdjust ? "active" : ""}`}
                    onClick={() => setShowAdjust(!showAdjust)}
                  >
                    {t("model.image.adjust")}
                  </button>
                  <button
                    type="button"
                    className={`btn small ${showTrace ? "active" : ""}`}
                    onClick={() => setShowTrace(!showTrace)}
                  >
                    {t("model.trace")}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => props.onUnderlayChange(null)}
                  >
                    {t("model.image.remove")}
                  </button>
                </>
              )}
            </div>
            {error && <p className="error small">{error}</p>}
            {underlay && showAdjust && (
              <ImageAdjust
                src={underlay.src}
                transform={underlay.transform ?? IDENTITY}
                onChange={(transform) => props.onUnderlayChange({ ...underlay, transform })}
                onClose={() => setShowAdjust(false)}
              />
            )}

            {underlay && showTrace && (
              <div className="subpanel">
                <label className="inline grow">
                  {t("model.trace.void")}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(trace.voidBelow * 100)}
                    onChange={(e) => {
                      const v = Number(e.target.value) / 100;
                      setTrace({ ...trace, voidBelow: v, gbBelow: Math.max(v, trace.gbBelow) });
                    }}
                  />
                  <span className="num">{Math.round(trace.voidBelow * 100)}</span>
                </label>
                <label className="inline grow">
                  {t("model.trace.gb")}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(trace.gbBelow * 100)}
                    onChange={(e) =>
                      setTrace({
                        ...trace,
                        gbBelow: Math.max(trace.voidBelow, Number(e.target.value) / 100),
                      })
                    }
                  />
                  <span className="num">{Math.round(trace.gbBelow * 100)}</span>
                </label>
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={trace.invert}
                    onChange={(e) => setTrace({ ...trace, invert: e.target.checked })}
                  />
                  {t("model.trace.invert")}
                </label>
                <label className="inline">
                  {t("model.trace.midAs")}
                  <select
                    value={trace.midAs}
                    onChange={(e) =>
                      setTrace({ ...trace, midAs: e.target.value as "gb" | "crack" })
                    }
                  >
                    <option value="gb">{t("model.gb")}</option>
                    <option value="crack">{t("model.crack")}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => void applyTrace()}
                >
                  {t("model.trace.apply")}
                </button>
                <p className="hint small muted">{t("model.trace.hint")}</p>
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
