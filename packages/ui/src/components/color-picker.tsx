/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";

import { Portal, useDismiss, useFloating } from "../lib/floating";
import { cn } from "../lib/utils";

export interface AggregationColor {
  toHexString: () => string;
  toRgbString?: () => string;
  setAlpha?: (alpha: number) => AggregationColor;
  isEmpty?: () => boolean;
}

type ColorSpace = "hex" | "rgb" | "hsl" | "hsb";

interface HsbColor {
  /** 0..360 */
  h: number;
  /** 0..100 */
  s: number;
  /** 0..100 */
  b: number;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface HslColor {
  h: number;
  s: number;
  l: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function normalizeHex(input: string): string | null {
  const trimmed = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const expanded = trimmed
      .split("")
      .map((c) => c + c)
      .join("");
    return `#${expanded.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): RgbColor {
  const norm = normalizeHex(hex) ?? "#000000";
  const raw = norm.slice(1);
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: RgbColor): string {
  const toByte = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function rgbToHsb({ r, g, b }: RgbColor): HsbColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, b: v };
}

function hsbToRgb({ h, s, b }: HsbColor): RgbColor {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(b, 0, 100) / 100;

  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) [r1, g1, b1] = [c, x, 0];
  else if (hn < 120) [r1, g1, b1] = [x, c, 0];
  else if (hn < 180) [r1, g1, b1] = [0, c, x];
  else if (hn < 240) [r1, g1, b1] = [0, x, c];
  else if (hn < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function hsbToHex(hsb: HsbColor): string {
  return rgbToHex(hsbToRgb(hsb));
}

function makeColor(hex: string): AggregationColor {
  const rgb = hexToRgb(hex);
  return {
    toHexString: () => hex,
    toRgbString: () => `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
    isEmpty: () => !hex,
  };
}

function toHexInput(input: string | AggregationColor | undefined): string {
  const raw = typeof input === "string" ? input : input?.toHexString?.();
  return (raw && normalizeHex(raw)) || "#000000";
}

function ChannelField({
  label,
  value,
  min,
  max,
  suffix,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onCommit: (next: number) => void;
}) {
  const rounded = Math.round(value);
  const [draft, setDraft] = useState(String(rounded));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(rounded));
  }, [rounded, focused]);

  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      const clamped = clamp(Math.round(parsed), min, max);
      onCommit(clamped);
      setDraft(String(clamped));
    } else {
      setDraft(String(rounded));
    }
  };

  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          aria-label={label}
          value={draft}
          onFocus={(e) => {
            setFocused(true);
            e.currentTarget.select();
          }}
          onBlur={() => {
            setFocused(false);
            commit(draft);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            const parsed = Number(next);
            if (next.trim() !== "" && Number.isFinite(parsed)) {
              onCommit(clamp(Math.round(parsed), min, max));
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commit(draft);
              e.currentTarget.blur();
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              const next = clamp(rounded + (e.shiftKey ? 10 : 1), min, max);
              onCommit(next);
              setDraft(String(next));
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              const next = clamp(rounded - (e.shiftKey ? 10 : 1), min, max);
              onCommit(next);
              setDraft(String(next));
            }
          }}
          className={cn(
            "h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2 font-mono text-xs text-foreground shadow-xs outline-none transition-colors focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 dark:bg-input/30",
            suffix && "pr-5",
          )}
        />
        {suffix ? (
          <span className="pointer-events-none absolute right-1.5 text-[10px] text-muted-foreground">
            {suffix}
          </span>
        ) : null}
      </div>
    </label>
  );
}

export function ColorPicker({
  value,
  defaultValue,
  onChange,
  onChangeComplete,
  children,
  disabled,
  disabledAlpha,
  presets = [],
  showText,
  className,
  style,
  ...rest
}: Omit<React.HTMLAttributes<HTMLSpanElement>, "onChange" | "defaultValue"> & {
  value?: string | AggregationColor;
  defaultValue?: string;
  onChange?: (value: AggregationColor, hex: string) => void;
  onChangeComplete?: (value: AggregationColor) => void;
  children?: ReactNode;
  disabled?: boolean;
  disabledAlpha?: boolean;
  presets?: Array<{ label?: ReactNode; colors?: string[] }>;
  showText?: boolean | ((color: AggregationColor) => ReactNode);
  className?: string;
  style?: CSSProperties;
}) {
  void disabledAlpha;

  const initialHex = toHexInput(value ?? defaultValue);
  const [hsb, setHsb] = useState<HsbColor>(() =>
    rgbToHsb(hexToRgb(initialHex)),
  );
  const [space, setSpace] = useState<ColorSpace>("hex");
  const [hexDraft, setHexDraft] = useState(initialHex);
  const [hexFocused, setHexFocused] = useState(false);
  const [open, setOpen] = useState(false);

  const anchorRef = useRef<HTMLSpanElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const latestHsbRef = useRef(hsb);
  useLayoutEffect(() => {
    latestHsbRef.current = hsb;
  });

  const { surfaceRef, style: popupStyle } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 6,
    alignEnd: true,
    minWidth: 248,
  });
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  const currentHex = hsbToHex(hsb);

  // Sync external controlled `value` into HSB without losing hue during drag
  useEffect(() => {
    if (value === undefined) return;
    const extHex = toHexInput(value);
    if (extHex.toLowerCase() !== hsbToHex(latestHsbRef.current).toLowerCase()) {
      const nextHsb = rgbToHsb(hexToRgb(extHex));
      setHsb(nextHsb);
    }
  }, [value]);

  useEffect(() => {
    if (!hexFocused) setHexDraft(currentHex);
  }, [currentHex, hexFocused]);

  const emit = (nextHsb: HsbColor, complete: boolean) => {
    latestHsbRef.current = nextHsb;
    setHsb(nextHsb);
    const hex = hsbToHex(nextHsb);
    const color = makeColor(hex);
    onChange?.(color, hex);
    if (complete) onChangeComplete?.(color);
  };

  const updateAreaFromClient = (
    clientX: number,
    clientY: number,
    complete: boolean,
  ) => {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
    const b = clamp((1 - (clientY - rect.top) / rect.height) * 100, 0, 100);
    emit({ h: latestHsbRef.current.h, s, b }, complete);
  };

  const updateHueFromClient = (clientX: number, complete: boolean) => {
    const rect = hueRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 360);
    emit({ ...latestHsbRef.current, h }, complete);
  };

  const handleAreaPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    updateAreaFromClient(e.clientX, e.clientY, false);
  };

  const handleAreaPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    updateAreaFromClient(e.clientX, e.clientY, false);
  };

  const handleAreaPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    updateAreaFromClient(e.clientX, e.clientY, true);
  };

  const handleAreaKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    let { s, b } = latestHsbRef.current;
    if (e.key === "ArrowRight") s = clamp(s + step, 0, 100);
    else if (e.key === "ArrowLeft") s = clamp(s - step, 0, 100);
    else if (e.key === "ArrowUp") b = clamp(b + step, 0, 100);
    else if (e.key === "ArrowDown") b = clamp(b - step, 0, 100);
    else return;
    e.preventDefault();
    emit({ h: latestHsbRef.current.h, s, b }, true);
  };

  const handleHuePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    updateHueFromClient(e.clientX, false);
  };

  const handleHuePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    updateHueFromClient(e.clientX, false);
  };

  const handleHuePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    updateHueFromClient(e.clientX, true);
  };

  const handleHueKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 15 : 3;
    let h = latestHsbRef.current.h;
    if (e.key === "ArrowRight" || e.key === "ArrowUp")
      h = clamp(h + step, 0, 360);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown")
      h = clamp(h - step, 0, 360);
    else return;
    e.preventDefault();
    emit({ ...latestHsbRef.current, h }, true);
  };

  const rgb = hsbToRgb(hsb);
  const hsl = rgbToHsl(rgb);
  const swatches = presets.flatMap((preset) => preset.colors ?? []);

  return (
    <>
      <span
        ref={anchorRef}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5",
          disabled && "cursor-not-allowed opacity-50",
          className,
        )}
        style={style}
        {...rest}
      >
        {children ?? (
          <>
            <span
              className="inline-block size-5 rounded-[4px] border border-border"
              style={{ background: currentHex }}
            />
            {showText ? (
              <span className="text-xs text-muted-foreground">
                {typeof showText === "function"
                  ? showText(makeColor(currentHex))
                  : currentHex}
              </span>
            ) : null}
          </>
        )}
      </span>
      {open ? (
        <Portal>
          <div
            ref={surfaceRef}
            style={popupStyle}
            className="w-62 rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-lg animate-in"
          >
            {/* ColorArea (HSB Saturation x Brightness) */}
            <div
              ref={areaRef}
              role="slider"
              tabIndex={0}
              aria-label="Color area"
              aria-valuetext={currentHex}
              onPointerDown={handleAreaPointerDown}
              onPointerMove={handleAreaPointerMove}
              onPointerUp={handleAreaPointerUp}
              onKeyDown={handleAreaKeyDown}
              className="relative h-39 w-full cursor-crosshair touch-none select-none overflow-hidden rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                backgroundColor: `hsl(${hsb.h}, 100%, 50%)`,
                backgroundImage:
                  "linear-gradient(to bottom, transparent, #000), linear-gradient(to right, #fff, transparent)",
              }}
            >
              <span
                className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.28),0_2px_4px_rgba(0,0,0,0.25)]"
                style={{
                  left: `${hsb.s}%`,
                  top: `${100 - hsb.b}%`,
                  backgroundColor: currentHex,
                }}
              />
            </div>

            {/* Hue ColorSlider */}
            <div
              ref={hueRef}
              role="slider"
              tabIndex={0}
              aria-label="Hue"
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={Math.round(hsb.h)}
              onPointerDown={handleHuePointerDown}
              onPointerMove={handleHuePointerMove}
              onPointerUp={handleHuePointerUp}
              onKeyDown={handleHueKeyDown}
              className="relative mt-3 h-3 w-full cursor-pointer touch-none select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                background:
                  "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
              }}
            >
              <span
                className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.28),0_1px_3px_rgba(0,0,0,0.25)]"
                style={{
                  left: `${(hsb.h / 360) * 100}%`,
                  backgroundColor: `hsl(${hsb.h}, 100%, 50%)`,
                }}
              />
            </div>

            {/* Color space selector + swatch (+ HEX field inline) */}
            <div className="mt-3 flex items-center gap-1.5">
              <span
                className="size-8 shrink-0 rounded-lg border border-border/80 shadow-xs"
                style={{ backgroundColor: currentHex }}
                aria-hidden
              />
              <div className="relative shrink-0">
                <select
                  aria-label="Color space"
                  value={space}
                  onChange={(e) => setSpace(e.target.value as ColorSpace)}
                  className="h-8 appearance-none rounded-lg border border-input bg-background pr-6 pl-2 text-xs font-medium text-foreground shadow-xs outline-none transition-colors focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 dark:bg-input/30"
                >
                  <option value="hex">HEX</option>
                  <option value="rgb">RGB</option>
                  <option value="hsl">HSL</option>
                  <option value="hsb">HSB</option>
                </select>
                <ChevronDown className="pointer-events-none absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              </div>

              {space === "hex" ? (
                <input
                  type="text"
                  aria-label="Hex color"
                  value={hexDraft}
                  onFocus={(e) => {
                    setHexFocused(true);
                    e.currentTarget.select();
                  }}
                  onBlur={() => {
                    setHexFocused(false);
                    const norm = normalizeHex(hexDraft);
                    if (norm) {
                      emit(rgbToHsb(hexToRgb(norm)), true);
                      setHexDraft(norm);
                    } else {
                      setHexDraft(currentHex);
                    }
                  }}
                  onChange={(e) => {
                    const next = e.target.value;
                    setHexDraft(next);
                    const norm = normalizeHex(next);
                    if (norm && next.replace(/^#/, "").length === 6) {
                      emit(rgbToHsb(hexToRgb(norm)), true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const norm = normalizeHex(hexDraft);
                      if (norm) {
                        emit(rgbToHsb(hexToRgb(norm)), true);
                        setHexDraft(norm);
                      } else {
                        setHexDraft(currentHex);
                      }
                      e.currentTarget.blur();
                    }
                  }}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 font-mono text-xs text-foreground uppercase shadow-xs outline-none transition-colors focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 dark:bg-input/30"
                />
              ) : (
                <span className="ml-auto font-mono text-[11px] text-muted-foreground uppercase">
                  {currentHex}
                </span>
              )}
            </div>

            {/* Channel ColorFields for RGB / HSL / HSB */}
            {space === "rgb" ? (
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <ChannelField
                  label="R"
                  value={rgb.r}
                  min={0}
                  max={255}
                  onCommit={(r) => emit(rgbToHsb({ ...rgb, r }), true)}
                />
                <ChannelField
                  label="G"
                  value={rgb.g}
                  min={0}
                  max={255}
                  onCommit={(g) => emit(rgbToHsb({ ...rgb, g }), true)}
                />
                <ChannelField
                  label="B"
                  value={rgb.b}
                  min={0}
                  max={255}
                  onCommit={(b) => emit(rgbToHsb({ ...rgb, b }), true)}
                />
              </div>
            ) : null}

            {space === "hsl" ? (
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <ChannelField
                  label="H"
                  value={hsl.h}
                  min={0}
                  max={360}
                  suffix="°"
                  onCommit={(h) =>
                    emit(rgbToHsb(hslToRgb({ ...hsl, h })), true)
                  }
                />
                <ChannelField
                  label="S"
                  value={hsl.s}
                  min={0}
                  max={100}
                  suffix="%"
                  onCommit={(s) =>
                    emit(rgbToHsb(hslToRgb({ ...hsl, s })), true)
                  }
                />
                <ChannelField
                  label="L"
                  value={hsl.l}
                  min={0}
                  max={100}
                  suffix="%"
                  onCommit={(l) =>
                    emit(rgbToHsb(hslToRgb({ ...hsl, l })), true)
                  }
                />
              </div>
            ) : null}

            {space === "hsb" ? (
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <ChannelField
                  label="H"
                  value={hsb.h}
                  min={0}
                  max={360}
                  suffix="°"
                  onCommit={(h) => emit({ ...hsb, h }, true)}
                />
                <ChannelField
                  label="S"
                  value={hsb.s}
                  min={0}
                  max={100}
                  suffix="%"
                  onCommit={(s) => emit({ ...hsb, s }, true)}
                />
                <ChannelField
                  label="B"
                  value={hsb.b}
                  min={0}
                  max={100}
                  suffix="%"
                  onCommit={(b) => emit({ ...hsb, b }, true)}
                />
              </div>
            ) : null}

            {/* Optional preset swatches */}
            {swatches.length > 0 ? (
              <div className="mt-3 grid grid-cols-8 gap-1.5 border-t border-border/60 pt-2.5">
                {swatches.map((color) => {
                  const norm = normalizeHex(color) ?? color;
                  const active =
                    norm.toLowerCase() === currentHex.toLowerCase();
                  return (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      onClick={() => emit(rgbToHsb(hexToRgb(norm)), true)}
                      className={cn(
                        "size-5 rounded-md border transition-transform hover:scale-110",
                        active
                          ? "border-foreground ring-1 ring-foreground"
                          : "border-black/10",
                      )}
                      style={{ background: color }}
                    />
                  );
                })}
              </div>
            ) : null}
          </div>
        </Portal>
      ) : null}
    </>
  );
}
