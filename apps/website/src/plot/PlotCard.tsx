import { useRef, type ReactNode, type Ref } from "react";
import { useT } from "../i18n/index.ts";
import { ExpandBackdrop, ExpandButton, useExpanded } from "../lib/expand.tsx";
import { downloadText, exportPng, exportSvg } from "./export.ts";

/** Card with a figure and SVG / PNG (600 dpi) / CSV export buttons. */
export function PlotCard({
  title,
  name,
  csv,
  children,
  className,
  controls,
}: {
  title: ReactNode;
  /** File name stem for exports. */
  name: string;
  csv?: () => string;
  children: (ref: Ref<SVGSVGElement>) => ReactNode;
  className?: string;
  /** Extra header controls (e.g. a view switch), shown before the export buttons. */
  controls?: ReactNode;
}) {
  const t = useT();
  const ref = useRef<SVGSVGElement>(null);
  const [expanded, setExpanded] = useExpanded();
  return (
    <>
      {expanded && <ExpandBackdrop onClose={() => setExpanded(false)} />}
      <section className={`card plot-card ${className ?? ""} ${expanded ? "expanded" : ""}`}>
        <h2>
          {title}
          <span className="spacer" />
          {controls}
          <button
            type="button"
            className="btn small"
            title={t("export.svgHint")}
            onClick={() => ref.current && exportSvg(ref.current, name)}
          >
            SVG
          </button>
          <button
            type="button"
            className="btn small"
            title={t("export.pngHint")}
            onClick={() => ref.current && void exportPng(ref.current, name)}
          >
            PNG
          </button>
          {csv && (
            <button
              type="button"
              className="btn small"
              onClick={() => downloadText(`${name}.csv`, csv(), "text/csv")}
            >
              CSV
            </button>
          )}
          <ExpandButton expanded={expanded} onChange={setExpanded} />
        </h2>
        <div className="plot-wrap">{children(ref)}</div>
      </section>
    </>
  );
}
