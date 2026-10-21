import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";
import type { NyquistView } from "./nyquist.ts";

const KEY = "eis-voxel.nyquistView";

/** Full / arc view preference for Nyquist plots, remembered locally. */
export function useNyquistView(): [NyquistView, (v: NyquistView) => void] {
  const [view, setView] = useState<NyquistView>(() =>
    readStorage(KEY) === "arc" ? "arc" : "full",
  );
  return [
    view,
    (v) => {
      writeStorage(KEY, v);
      setView(v);
    },
  ];
}

export function NyquistSwitch({
  view,
  onChange,
  disabled,
}: {
  view: NyquistView;
  onChange: (v: NyquistView) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div className="segmented" role="group" aria-label={t("nyquist.view")}>
      {(["full", "arc"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          disabled={disabled && v === "arc"}
          onClick={() => onChange(v)}
          title={t(`nyquist.${v}Hint`)}
        >
          {t(`nyquist.${v}`)}
        </button>
      ))}
    </div>
  );
}
