/* eslint-disable @typescript-eslint/no-explicit-any */
import * as React from "react";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";

import { cn } from "../lib/utils";

export interface SliderProps extends Omit<
  SliderPrimitive.Root.Props<number | readonly number[]>,
  "onChange" | "value" | "defaultValue" | "style"
> {
  value?: number | readonly number[];
  defaultValue?: number | readonly number[];
  onChange?: (value: number | number[]) => void;
  onChangeComplete?: (value: number | number[]) => void;
  marks?: Record<string | number, React.ReactNode>;
  range?: boolean;
  tooltip?: { formatter?: (value?: number) => React.ReactNode };
  style?: React.CSSProperties;
  [key: string]: any;
}

function Slider({
  className,
  style,
  defaultValue,
  value,
  onChange,
  onChangeComplete,
  onValueChange,
  onValueCommitted,
  min = 0,
  max = 100,
  step = 1,
  marks,
  disabled,
  range,
  tooltip,
  ...props
}: SliderProps) {
  const initial = defaultValue ?? (range ? [min, max] : min);
  const [inner, setInner] = React.useState<number | readonly number[]>(initial);
  const current = value ?? inner;
  const thumbValues = Array.isArray(current) ? current : [current];
  const markEntries = Object.entries(marks ?? {}).map(([key, label]) => ({
    value: Number(key),
    label,
  }));
  const percent = (v: number) => ((v - min) / Math.max(1, max - min)) * 100;
  void tooltip;

  return (
    <div
      className={cn(
        markEntries.length > 0 || onChange !== undefined ? "w-full py-2" : "",
        disabled && "opacity-50",
        className,
      )}
      style={style}
    >
      <SliderPrimitive.Root
        data-slot="slider"
        value={current}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50"
        onValueChange={(next, details) => {
          const resolved = range
            ? Array.isArray(next)
              ? [...next]
              : [Number(next)]
            : Array.isArray(next)
              ? next[0]!
              : Number(next);
          if (value === undefined) setInner(resolved);
          onValueChange?.(next, details);
          onChange?.(resolved);
        }}
        onValueCommitted={(next, details) => {
          const resolved = range
            ? Array.isArray(next)
              ? [...next]
              : [Number(next)]
            : Array.isArray(next)
              ? next[0]!
              : Number(next);
          onValueCommitted?.(next, details);
          onChangeComplete?.(resolved);
        }}
        {...props}
      >
        <SliderPrimitive.Control className="flex w-full items-center py-1">
          <SliderPrimitive.Track
            data-slot="slider-track"
            className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted"
          >
            <SliderPrimitive.Indicator
              data-slot="slider-range"
              className="absolute h-full bg-primary"
            />
          </SliderPrimitive.Track>
          {thumbValues.map((_, index) => (
            <SliderPrimitive.Thumb
              key={index}
              index={index}
              data-slot="slider-thumb"
              className="block size-4 shrink-0 cursor-pointer rounded-full border border-primary bg-background shadow-sm ring-ring/50 transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
            />
          ))}
        </SliderPrimitive.Control>
      </SliderPrimitive.Root>
      {markEntries.length > 0 ? (
        <div className="relative mt-2 h-4">
          {markEntries.map((entry) => (
            <span
              key={entry.value}
              className="absolute -translate-x-1/2 whitespace-nowrap text-xs text-muted-foreground"
              style={{ left: `${percent(entry.value)}%` }}
            >
              {entry.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export { Slider };
