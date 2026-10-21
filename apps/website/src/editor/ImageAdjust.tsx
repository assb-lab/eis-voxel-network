import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { loadImage } from "./image.ts";
import { boundedCrop, IDENTITY, type ImageTransform } from "./transform.ts";

const PREVIEW_W = 340;
const PREVIEW_H = 240;

type Crop = ImageTransform["crop"];

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="inline grow adjust-row">
      <span className="adjust-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <input
        type="number"
        className="num-input"
        min={min}
        max={max}
        step={step}
        value={Number(value.toFixed(2))}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (e.target.value.trim() && Number.isFinite(v))
            onChange(Math.min(max, Math.max(min, v)));
        }}
      />
      <span className="muted">{unit}</span>
    </label>
  );
}

/**
 * Floating panel to crop, scale (per axis), rotate and shift the underlay
 * image. Changes apply live so the grid behind shows the result.
 */
export function ImageAdjust({
  src,
  transform,
  onChange,
  onClose,
}: {
  src: string;
  transform: ImageTransform;
  onChange: (t: ImageTransform) => void;
  onClose: () => void;
}) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [lockAspect, setLockAspect] = useState(transform.scaleX === transform.scaleY);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadImage(src)
      .then((i) => alive && setImg(i))
      .catch(() => alive && setImg(null));
    return () => {
      alive = false;
    };
  }, [src]);

  // Fit the whole image into the preview box.
  const fit = (() => {
    if (!img) return { x: 0, y: 0, w: PREVIEW_W, h: PREVIEW_H };
    const s = Math.min(PREVIEW_W / img.naturalWidth, PREVIEW_H / img.naturalHeight);
    const w = img.naturalWidth * s;
    const h = img.naturalHeight * s;
    return { x: (PREVIEW_W - w) / 2, y: (PREVIEW_H - h) / 2, w, h };
  })();

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !img) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = PREVIEW_W * dpr;
    c.height = PREVIEW_H * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
    ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
    const { crop } = transform;
    const cx = fit.x + crop.x * fit.w;
    const cy = fit.y + crop.y * fit.h;
    const cw = crop.w * fit.w;
    const ch = crop.h * fit.h;
    // Dim everything outside the crop.
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.rect(fit.x, fit.y, fit.w, fit.h);
    ctx.rect(cx, cy, cw, ch);
    ctx.fill("evenodd");
    ctx.strokeStyle = "#ffd400";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx, cy, cw, ch);
  }, [img, transform, fit.x, fit.y, fit.w, fit.h]);

  const toImage = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp01((((e.clientX - r.left) * PREVIEW_W) / r.width - fit.x) / fit.w),
      y: clamp01((((e.clientY - r.top) * PREVIEW_H) / r.height - fit.y) / fit.h),
    };
  };

  const set = (patch: Partial<ImageTransform>) => onChange({ ...transform, ...patch });
  const setCrop = (c: Crop) => {
    // Keep a minimum size and stay inside the image.
    set({ crop: boundedCrop(c) });
  };

  const pct = (v: number) => Math.round(v * 1000) / 10;

  return (
    <div className="adjust-panel" role="dialog" aria-label={t("adjust.title")}>
      <div className="adjust-head">
        <strong>{t("adjust.title")}</strong>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => onChange(IDENTITY)}>
          {t("adjust.reset")}
        </button>
        <button
          type="button"
          className="btn small"
          onClick={onClose}
          aria-label={t("adjust.close")}
        >
          ×
        </button>
      </div>

      <p className="hint small muted">{t("adjust.cropHint")}</p>
      <canvas
        ref={canvasRef}
        className="adjust-preview"
        style={{ width: PREVIEW_W, maxWidth: "100%", height: "auto" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = toImage(e);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const p = toImage(e);
          const a = drag.current;
          if (Math.abs(p.x - a.x) < 0.005 || Math.abs(p.y - a.y) < 0.005) return;
          setCrop({
            x: Math.min(a.x, p.x),
            y: Math.min(a.y, p.y),
            w: Math.abs(p.x - a.x),
            h: Math.abs(p.y - a.y),
          });
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
      <div className="adjust-crop">
        {(["x", "y", "w", "h"] as const).map((k) => (
          <label key={k} className="inline">
            {t(`adjust.crop.${k}`)}
            <input
              type="number"
              className="num-input"
              min={k === "w" || k === "h" ? 1 : 0}
              max={100}
              step={0.5}
              value={pct(transform.crop[k])}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (e.target.value.trim() && Number.isFinite(v))
                  setCrop({ ...transform.crop, [k]: v / 100 });
              }}
            />
            %
          </label>
        ))}
        <button type="button" className="btn small" onClick={() => setCrop(IDENTITY.crop)}>
          {t("adjust.cropAll")}
        </button>
      </div>

      <Slider
        label={t("adjust.scaleX")}
        value={transform.scaleX * 100}
        min={10}
        max={400}
        step={1}
        unit="%"
        onChange={(v) =>
          lockAspect ? set({ scaleX: v / 100, scaleY: v / 100 }) : set({ scaleX: v / 100 })
        }
      />
      <Slider
        label={t("adjust.scaleY")}
        value={transform.scaleY * 100}
        min={10}
        max={400}
        step={1}
        unit="%"
        onChange={(v) =>
          lockAspect ? set({ scaleX: v / 100, scaleY: v / 100 }) : set({ scaleY: v / 100 })
        }
      />
      <label className="inline">
        <input
          type="checkbox"
          checked={lockAspect}
          onChange={(e) => {
            setLockAspect(e.target.checked);
            if (e.target.checked) set({ scaleY: transform.scaleX });
          }}
        />
        {t("adjust.lock")}
      </label>
      <Slider
        label={t("adjust.rotation")}
        value={transform.rotation}
        min={-180}
        max={180}
        step={0.5}
        unit="°"
        onChange={(v) => set({ rotation: v })}
      />
      <div className="form-row">
        {[-90, 90].map((d) => (
          <button
            key={d}
            type="button"
            className="btn small"
            onClick={() => {
              let r = transform.rotation + d;
              if (r > 180) r -= 360;
              if (r < -180) r += 360;
              set({ rotation: r });
            }}
          >
            {d > 0 ? "↻ 90°" : "↺ 90°"}
          </button>
        ))}
      </div>
      <Slider
        label={t("adjust.offsetX")}
        value={transform.offsetX * 100}
        min={-100}
        max={100}
        step={0.5}
        unit="%"
        onChange={(v) => set({ offsetX: v / 100 })}
      />
      <Slider
        label={t("adjust.offsetY")}
        value={transform.offsetY * 100}
        min={-100}
        max={100}
        step={0.5}
        unit="%"
        onChange={(v) => set({ offsetY: v / 100 })}
      />
    </div>
  );
}
