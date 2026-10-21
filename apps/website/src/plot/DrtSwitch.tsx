import { useState } from "react";
import type { DrtMode } from "@eis/core";
import { useT } from "../i18n/index.ts";
import { readStorage, writeStorage } from "../lib/storage.ts";

const KEY = "eis-voxel.drtMode";
export function useDrtMode(): [DrtMode, (mode: DrtMode) => void] {
  const [mode, setMode] = useState<DrtMode>(() =>
    readStorage(KEY) === "sample" ? "sample" : "cell",
  );
  return [
    mode,
    (next) => {
      writeStorage(KEY, next);
      setMode(next);
    },
  ];
}

export function DrtSwitch({
  mode,
  onChange,
}: {
  mode: DrtMode;
  onChange: (mode: DrtMode) => void;
}) {
  const t = useT();
  return (
    <div className="segmented" role="group" aria-label={t("drt.source")}>
      {(["cell", "sample"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={value === mode}
          onClick={() => onChange(value)}
          title={t(`drt.${value}Hint`)}
        >
          {t(`drt.${value}`)}
        </button>
      ))}
    </div>
  );
}
