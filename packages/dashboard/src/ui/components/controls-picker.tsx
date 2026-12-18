/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import dayjs, { type Dayjs } from "dayjs";
import { CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import { Portal, useDismiss, useFloating } from "../lib/floating";
import { Slider as UiSlider } from "@octop/ui";
import { XIcon } from "./icons";

/* ---------------------------------- Slider --------------------------------- */

export function Slider({
  value,
  defaultValue,
  onChange,
  onChangeComplete,
  min = 0,
  max = 100,
  step = 1,
  marks,
  disabled,
  range,
  className,
  style,
  tooltip,
  ...rest
}: {
  value?: number | number[];
  defaultValue?: number | number[];
  onChange?: (value: number | number[]) => void;
  onChangeComplete?: (value: number | number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  marks?: Record<string | number, ReactNode>;
  disabled?: boolean;
  range?: boolean;
  className?: string;
  style?: CSSProperties;
  tooltip?: { formatter?: (value?: number) => ReactNode };
  [key: string]: any;
}) {
  const initial = defaultValue ?? (range ? [min, max] : min);
  const [inner, setInner] = useState<number | number[]>(initial);
  const current = value ?? inner;
  const markEntries = Object.entries(marks ?? {}).map(([key, label]) => ({
    value: Number(key),
    label,
  }));
  const percent = (v: number) => ((v - min) / Math.max(1, max - min)) * 100;
  void tooltip;

  return (
    <div
      className={cn("w-full py-2", disabled && "opacity-50", className)}
      style={style}
      {...rest}
    >
      <UiSlider
        value={current}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(next) => {
          const resolved = range
            ? Array.isArray(next)
              ? [...next]
              : [Number(next)]
            : Array.isArray(next)
              ? next[0]
              : Number(next);
          if (value === undefined) setInner(resolved);
          onChange?.(resolved);
        }}
        onValueCommitted={(next) => {
          const resolved = range
            ? Array.isArray(next)
              ? [...next]
              : [Number(next)]
            : Array.isArray(next)
              ? next[0]
              : Number(next);
          onChangeComplete?.(resolved);
        }}
      />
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
/* -------------------------------- DatePicker ------------------------------- */

function toDayjs(input: unknown): Dayjs | null {
  if (!input) return null;
  if (dayjs.isDayjs(input)) return input as Dayjs;
  const parsed = dayjs(input as string);
  return parsed.isValid() ? parsed : null;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function CalendarPanel({
  value,
  onSelect,
  allowClear,
  onClear,
}: {
  value: Dayjs | null;
  onSelect: (date: Dayjs) => void;
  allowClear?: boolean;
  onClear: () => void;
}) {
  const [view, setView] = useState(() => (value ?? dayjs()).startOf("month"));
  useEffect(() => {
    if (value) setView(value.startOf("month"));
  }, [value]);
  const start = view.startOf("month");
  const startWeekday = start.day();
  const daysInMonth = view.daysInMonth();
  const cells: Array<number | null> = [
    ...Array.from({ length: startWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="w-63 p-3">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label={uiText("上个月", "Previous month")}
          onClick={() => setView(view.subtract(1, "month"))}
          className="flex size-7 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ChevronLeft className="size-4" />
        </button>
        <div className="text-sm font-medium text-foreground">
          {view.format("YYYY MMM")}
        </div>
        <button
          type="button"
          aria-label={uiText("下个月", "Next month")}
          onClick={() => setView(view.add(1, "month"))}
          className="flex size-7 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-y-1">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className="py-1 text-center text-[0.8rem] font-normal text-muted-foreground"
          >
            {day}
          </div>
        ))}
        {cells.map((day, index) => {
          if (day === null) return <div key={`empty-${index}`} />;
          const date = view.date(day);
          const selected = value?.isSame(date, "day");
          const today = date.isSame(dayjs(), "day");
          return (
            <button
              key={day}
              type="button"
              onClick={() => onSelect(date)}
              className={cn(
                "mx-auto flex size-8 items-center justify-center rounded-md text-sm transition-colors hover:bg-accent hover:text-accent-foreground",
                !selected &&
                  today &&
                  "bg-accent font-medium text-accent-foreground",
                selected &&
                  "bg-primary font-medium text-primary-foreground hover:bg-primary hover:text-primary-foreground",
              )}
            >
              {day}
            </button>
          );
        })}
      </div>
      {allowClear ? (
        <div className="mt-2 flex justify-end border-t border-border pt-2">
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-sm"
          >
            {uiText("清除", "Clear")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function DatePicker({
  value,
  defaultValue,
  onChange,
  format = "YYYY-MM-DD",
  showTime,
  placeholder = uiText("选择日期", "Select date"),
  disabled,
  allowClear = true,
  picker: _picker,
  disabledDate,
  size = "middle",
  status,
  className,
  style,
  ...rest
}: {
  value?: unknown;
  defaultValue?: unknown;
  onChange?: (date: Dayjs | null, dateString: string) => void;
  format?: string;
  showTime?: boolean | Record<string, unknown>;
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  picker?: string;
  disabledDate?: (date: Dayjs) => boolean;
  size?: "small" | "middle" | "large";
  status?: "error" | "warning";
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const [inner, setInner] = useState<Dayjs | null>(() => toDayjs(defaultValue));
  const current = value !== undefined ? toDayjs(value) : inner;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const { surfaceRef, style: popupStyle } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 4,
    minWidth: 250,
  });
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);
  const realFormat = showTime === true ? `${format} HH:mm:ss` : format;

  const pick = (date: Dayjs) => {
    if (disabledDate?.(date)) return;
    setInner(date);
    onChange?.(date, date.format(realFormat));
    if (!showTime) setOpen(false);
  };

  return (
    <div className={cn("relative w-full", className)} style={style} {...rest}>
      <div
        ref={anchorRef}
        onClick={() => !disabled && setOpen(!open)}
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 rounded-md border border-input bg-transparent px-3 shadow-xs transition-[color,box-shadow] dark:bg-input/30 dark:hover:bg-input/50",
          size === "small" ? "h-8 text-xs" : size === "large" ? "h-10" : "h-9",
          open && "border-ring ring-[3px] ring-ring/50",
          status === "error" && "border-destructive",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <input
          readOnly
          value={current ? current.format(realFormat) : ""}
          placeholder={placeholder}
          className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground"
        />
        {allowClear && current ? (
          <button
            type="button"
            aria-label="clear"
            onClick={(event) => {
              event.stopPropagation();
              setInner(null);
              onChange?.(null, "");
            }}
            className="text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : (
          <CalendarIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
      </div>
      {open ? (
        <Portal>
          <div
            ref={surfaceRef}
            style={popupStyle}
            className="rounded-md border border-border bg-popover text-popover-foreground shadow-md animate-in"
          >
            <CalendarPanel
              value={current}
              allowClear={allowClear}
              onSelect={pick}
              onClear={() => {
                setInner(null);
                onChange?.(null, "");
                setOpen(false);
              }}
            />
          </div>
        </Portal>
      ) : null}
    </div>
  );
}

function RangePicker({
  value,
  defaultValue,
  onChange,
  format = "YYYY-MM-DD",
  placeholder = [
    uiText("开始日期", "Start date"),
    uiText("结束日期", "End date"),
  ],
  disabled,
  allowClear = true,
  disabledDate,
  size = "middle",
  status,
  className,
  style,
  ...rest
}: {
  value?: unknown;
  defaultValue?: unknown;
  onChange?: (
    dates: Array<Dayjs | null> | null,
    dateStrings: [string, string],
  ) => void;
  format?: string;
  placeholder?: [string, string] | string;
  disabled?: boolean;
  allowClear?: boolean;
  disabledDate?: (date: Dayjs) => boolean;
  size?: "small" | "middle" | "large";
  status?: "error" | "warning";
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const readPair = (input: unknown): [Dayjs | null, Dayjs | null] => {
    if (!Array.isArray(input) || input.length === 0) return [null, null];
    return [toDayjs(input[0]), toDayjs(input[1])];
  };
  const [inner, setInner] = useState<[Dayjs | null, Dayjs | null]>(() =>
    readPair(defaultValue),
  );
  const current = value !== undefined ? readPair(value) : inner;
  const [startPlaceholder, endPlaceholder] = Array.isArray(placeholder)
    ? placeholder
    : [placeholder, placeholder];

  const emit = (next: [Dayjs | null, Dayjs | null]) => {
    if (value === undefined) setInner(next);
    onChange?.(next[0] || next[1] ? next : null, [
      next[0]?.format(format) ?? "",
      next[1]?.format(format) ?? "",
    ]);
  };

  const update = (index: 0 | 1, raw: string) => {
    const parsed = raw ? toDayjs(raw) : null;
    if (parsed && disabledDate?.(parsed)) return;
    const next: [Dayjs | null, Dayjs | null] = [current[0], current[1]];
    next[index] = parsed;
    emit(next);
  };

  const height = size === "small" ? "h-8" : size === "large" ? "h-10" : "h-9";

  return (
    <div
      className={cn(
        "flex w-full items-center gap-1.5 rounded-md border bg-transparent px-3 shadow-xs transition-[color,box-shadow] dark:bg-input/30",
        height,
        status === "error" && "border-destructive",
        status === "warning" && "border-warning",
        !status &&
          "border-input focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
      style={style}
      {...rest}
    >
      {[startPlaceholder, endPlaceholder].map((hint, index) => {
        const part = current[index];
        return (
          <Fragment key={index}>
            {index === 1 ? (
              <span className="shrink-0 text-xs text-muted-foreground">~</span>
            ) : null}
            <span className="relative flex min-w-0 flex-1 items-center">
              {/* A native date input cannot take a placeholder, so the hint is
                  painted on top and swapped out as soon as the field has text. */}
              <input
                type="date"
                disabled={disabled}
                aria-label={hint}
                value={part ? part.format("YYYY-MM-DD") : ""}
                onChange={(event) => update(index as 0 | 1, event.target.value)}
                className={cn(
                  "peer w-full min-w-0 border-0 bg-transparent p-0 text-sm outline-none disabled:cursor-not-allowed",
                  // The native picker glyph renders as a heavy black box on
                  // macOS; tone it down to match the lucide icon used by the
                  // single DatePicker.
                  "[&::-webkit-calendar-picker-indicator]:size-3.5 [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-45 [&::-webkit-calendar-picker-indicator]:transition-opacity hover:[&::-webkit-calendar-picker-indicator]:opacity-80",
                  part
                    ? "text-foreground"
                    : "text-transparent focus:text-foreground",
                )}
              />
              {!part ? (
                <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center text-sm text-muted-foreground peer-focus:opacity-0">
                  {hint}
                </span>
              ) : null}
            </span>
          </Fragment>
        );
      })}
      {allowClear && (current[0] || current[1]) && !disabled ? (
        <button
          type="button"
          aria-label="Clear range"
          onClick={() => emit([null, null])}
          className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

DatePicker.RangePicker = RangePicker;

/* -------------------------------- TimePicker ------------------------------- */

export function TimePicker({
  value,
  defaultValue,
  onChange,
  format = "HH:mm:ss",
  placeholder = uiText("选择时间", "Select time"),
  disabled,
  className,
  style,
  ...rest
}: {
  value?: unknown;
  defaultValue?: unknown;
  onChange?: (time: Dayjs | null, timeString: string) => void;
  format?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const [inner, setInner] = useState<Dayjs | null>(() => toDayjs(defaultValue));
  const current = value !== undefined ? toDayjs(value) : inner;
  return (
    <input
      type="time"
      step={format.includes("ss") ? 1 : undefined}
      disabled={disabled}
      value={current ? current.format("HH:mm:ss") : ""}
      placeholder={placeholder}
      onChange={(event) => {
        const next = event.target.value
          ? dayjs(`2000-01-01T${event.target.value}`)
          : null;
        setInner(next);
        onChange?.(next, next ? next.format(format) : "");
      }}
      className={cn(
        "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30",
        className,
      )}
      style={style}
      {...rest}
    />
  );
}
