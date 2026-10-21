import { useEffect, useState, type RefObject } from "react";
import { useT } from "../i18n/index.ts";

/**
 * Enlarged view of one card: the card is laid over the page (see `.card.expanded`).
 * Escape closes it, and the page behind does not scroll while it is open.
 */
export function useExpanded(card: RefObject<HTMLElement | null>): [boolean, (on: boolean) => void] {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const panel = card.current;
    if (!panel) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const inert = new Map<HTMLElement, boolean>();
    // Keep the card mounted (canvas state and SVG refs survive). Disable siblings
    // at every ancestor level so keyboard and assistive technology stay inside.
    for (let node = panel; node.parentElement; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (!(sibling instanceof HTMLElement) || sibling === node) continue;
        if (sibling.classList.contains("expand-backdrop")) continue;
        inert.set(sibling, sibling.inert);
        sibling.inert = true;
      }
      if (node.parentElement === document.body) break;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setExpanded(false);
      } else if (e.key === "Tab") {
        const controls = [
          ...panel.querySelectorAll<HTMLElement>(
            "button, input, select, textarea, a[href], [tabindex]",
          ),
        ].filter(
          (el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length,
        );
        const first = controls[0];
        const last = controls.at(-1);
        const active = document.activeElement;
        if (!first || !panel.contains(active)) {
          e.preventDefault();
          (first ?? panel).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.querySelector<HTMLElement>(".expand-btn")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      for (const [el, wasInert] of inert) el.inert = wasInert;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [expanded, card]);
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
