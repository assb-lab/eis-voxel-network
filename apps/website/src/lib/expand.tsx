import { useEffect, useState } from "react";
import { useT } from "../i18n/index.ts";

/**
 * Enlarged view of one card: the card is laid over the page (see `.card.expanded`).
 * Escape closes it, and the page behind does not scroll while it is open.
 */
export function useExpanded(): [boolean, (on: boolean) => void] {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [expanded]);
  return [expanded, setExpanded];
}

export function ExpandButton({
  expanded,
  onChange,
}: {
  expanded: boolean;
  onChange: (on: boolean) => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className="btn small expand-btn"
      aria-pressed={expanded}
      title={expanded ? t("expand.close") : t("expand.open")}
      aria-label={expanded ? t("expand.close") : t("expand.open")}
      onClick={() => onChange(!expanded)}
    >
      {expanded ? "✕" : "⤢"}
    </button>
  );
}

/** Dimmed page behind an expanded card; clicking it closes the card. */
export function ExpandBackdrop({ onClose }: { onClose: () => void }) {
  return <div className="expand-backdrop" aria-hidden="true" onClick={onClose} />;
}
