/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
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
import {
  Checkbox as UiCheckbox,
  RadioGroup as UiRadioGroup,
  RadioGroupItem as UiRadioGroupItem,
  Slider as UiSlider,
  Switch as UiSwitch,
} from "@octop/ui";
import { XIcon } from "./icons";

/* --------------------------------- Switch ---------------------------------- */

export function Switch({
  checked,
  defaultChecked,
  onChange,
  onClick,
  disabled,
  loading,
  size = "default",
  checkedChildren,
  unCheckedChildren,
  className,
  style,
  id,
  ...rest
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean, event: React.MouseEvent) => void;
  onClick?: (checked: boolean, event: React.MouseEvent) => void;
  disabled?: boolean;
  loading?: boolean;
  size?: "default" | "small";
  checkedChildren?: ReactNode;
  unCheckedChildren?: ReactNode;
  className?: string;
  style?: CSSProperties;
  id?: string;
  [key: string]: any;
}) {
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const value = checked ?? inner;
  const hasLabels = Boolean(checkedChildren || unCheckedChildren);
  const buttonRenderProps = id
    ? {
        render: <button type="button" id={id} />,
        nativeButton: true as const,
      }
    : {};

  if (!hasLabels && !loading && size === "default") {
    return (
      <UiSwitch
        checked={value}
        disabled={disabled || loading}
        onCheckedChange={(next, details) => {
          if (checked === undefined) setInner(next);
          const ev = details.event as unknown as React.MouseEvent;
          onChange?.(next, ev);
          onClick?.(next, ev);
        }}
        className={className}
        style={style}
        {...buttonRenderProps}
        {...rest}
      />
    );
  }

  return (
    <UiSwitch
      checked={value}
      disabled={disabled || loading}
      onCheckedChange={(next, details) => {
        if (checked === undefined) setInner(next);
        const ev = details.event as unknown as React.MouseEvent;
        onChange?.(next, ev);
        onClick?.(next, ev);
      }}
      className={cn(
        size === "small" &&
          "h-4 w-7 [&_[data-slot=switch-thumb]]:size-3.5 data-[checked]:[&_[data-slot=switch-thumb]]:translate-x-[calc(100%-2px)]",
        hasLabels && "w-auto min-w-11 px-1 gap-1",
        className,
      )}
      style={style}
      {...buttonRenderProps}
      {...rest}
    >
      {hasLabels ? (
        <span
          className={cn(
            "text-[10px] font-medium leading-none select-none",
            value ? "text-background" : "text-muted-foreground",
          )}
        >
          {value ? checkedChildren : unCheckedChildren}
        </span>
      ) : null}
    </UiSwitch>
  );
}

/* -------------------------------- Checkbox --------------------------------- */

interface CheckboxGroupCtx {
  values: Array<string | number>;
  disabled?: boolean;
  toggle: (key: string | number, checked: boolean) => void;
}

const CheckboxCtx = createContext<CheckboxGroupCtx | null>(null);

export interface CheckboxProps {
  checked?: boolean;
  defaultChecked?: boolean;
  indeterminate?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  value?: string | number;
  name?: string;
  [key: string]: any;
}

export function Checkbox({
  checked,
  defaultChecked,
  indeterminate,
  onChange,
  onClick,
  disabled,
  children,
  className,
  style,
  value: ownValue,
  ...rest
}: CheckboxProps) {
  const ctx = useContext(CheckboxCtx);
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const fromCtx =
    ctx && ownValue !== undefined ? ctx.values.includes(ownValue) : undefined;
  const value = checked ?? fromCtx ?? inner;
  const isDisabled = disabled || ctx?.disabled;

  return (
    <label
      onClick={onClick}
      data-slot="checkbox-label"
      className={cn(
        "inline-flex cursor-pointer items-center gap-2 text-sm text-foreground",
        isDisabled && "cursor-not-allowed opacity-50",
        className,
      )}
      style={style}
    >
      <UiCheckbox
        checked={value}
        indeterminate={Boolean(indeterminate) && !value}
        disabled={isDisabled}
        onCheckedChange={(next) => {
          if (ctx && ownValue !== undefined) ctx.toggle(ownValue, next);
          else if (checked === undefined) setInner(next);
          onChange?.({
            target: { checked: next, value: ownValue },
          } as unknown as React.ChangeEvent<HTMLInputElement>);
        }}
        {...rest}
      />
      {children ? <span className="min-w-0 text-left">{children}</span> : null}
    </label>
  );
}

Checkbox.Group = function CheckboxGroup({
  value,
  defaultValue,
  onChange,
  options,
  disabled,
  className,
  style,
  children,
}: {
  value?: Array<string | number>;
  defaultValue?: Array<string | number>;
  onChange?: (values: any[]) => void;
  options?: Array<
    | { label?: ReactNode; value?: string | number; disabled?: boolean }
    | string
    | number
  >;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: any;
}) {
  const [inner, setInner] = useState<Array<string | number>>(
    defaultValue ?? [],
  );
  const current = value ?? inner;

  const toggle = (key: string | number, checked: boolean) => {
    const next = checked
      ? [...current, key]
      : current.filter((item) => item !== key);
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  const ctx: CheckboxGroupCtx = { values: current, disabled, toggle };

  return (
    <CheckboxCtx.Provider value={ctx}>
      <div
        className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", className)}
        style={style}
      >
        {options
          ? options.map((option) => {
              const item =
                typeof option === "object" && option !== null
                  ? option
                  : { label: String(option), value: option };
              return (
                <Checkbox
                  key={String(item.value)}
                  value={item.value as string | number}
                  disabled={disabled || item.disabled}
                >
                  {item.label}
                </Checkbox>
              );
            })
          : children}
      </div>
    </CheckboxCtx.Provider>
  );
};

/* ---------------------------------- Radio ---------------------------------- */

interface RadioGroupCtx {
  value?: string | number;
  disabled?: boolean;
  name?: string;
  optionType: "default" | "button";
  buttonStyle: "outline" | "solid";
  select: (next: string | number) => void;
}

const RadioCtx = createContext<RadioGroupCtx | null>(null);

export interface RadioProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  children?: ReactNode;
  value?: string | number;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}

export function Radio({
  checked,
  defaultChecked,
  onChange,
  onClick,
  disabled,
  children,
  className,
  style,
  value: ownValue,
  id,
  ...rest
}: RadioProps) {
  const ctx = useContext(RadioCtx);
  const generatedId = useId();
  const radioId = id ?? generatedId;
  const [inner, setInner] = useState(Boolean(defaultChecked));
  const fromCtx =
    ctx && ownValue !== undefined ? ctx.value === ownValue : undefined;
  const value = checked ?? fromCtx ?? inner;
  const isDisabled = disabled || ctx?.disabled;

  const itemNode = (
    <UiRadioGroupItem
      value={ctx ? String(ownValue ?? "") : "checked"}
      disabled={isDisabled}
      nativeButton
      render={<button type="button" id={radioId} />}
      onClick={() => {
        if (!ctx) {
          if (checked === undefined) setInner(true);
          onChange?.({
            target: { checked: true, value: ownValue },
          } as unknown as React.ChangeEvent<HTMLInputElement>);
        }
      }}
      {...rest}
    />
  );

  return (
    <span
      onClick={onClick}
      data-slot="radio"
      className={cn(
        "inline-flex cursor-pointer items-center gap-2 text-sm text-foreground",
        isDisabled && "cursor-not-allowed opacity-50",
        className,
      )}
      style={style}
    >
      {ctx ? (
        itemNode
      ) : (
        <UiRadioGroup
          value={value ? "checked" : ""}
          className="inline-flex gap-0"
        >
          {itemNode}
        </UiRadioGroup>
      )}
      {children ? (
        <label
          htmlFor={radioId}
          className={cn(
            "min-w-0 cursor-pointer text-left",
            isDisabled && "cursor-not-allowed",
          )}
        >
          {children}
        </label>
      ) : null}
    </span>
  );
}

Radio.Group = function RadioGroup({
  value,
  defaultValue,
  onChange,
  options,
  disabled,
  optionType = "default",
  buttonStyle = "outline",
  name,
  className,
  style,
  children,
}: {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: { target: { value: any } } & Record<string, any>) => void;
  options?: Array<
    | { label?: ReactNode; value?: string | number; disabled?: boolean }
    | string
    | number
  >;
  disabled?: boolean;
  optionType?: "default" | "button";
  buttonStyle?: "outline" | "solid";
  name?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: any;
}) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;

  const select = (next: string | number) => {
    if (value === undefined) setInner(next);
    onChange?.({ target: { value: next } });
  };

  const ctx: RadioGroupCtx = {
    value: current,
    disabled,
    name,
    optionType,
    buttonStyle,
    select,
  };

  const optionValueMap = useMemo(() => {
    const map = new Map<string, string | number>();
    for (const option of options ?? []) {
      const val =
        typeof option === "object" && option !== null ? option.value : option;
      if (val !== undefined) map.set(String(val), val);
    }
    return map;
  }, [options]);

  const itemsNode = options
    ? options.map((option) => {
        const item =
          typeof option === "object" && option !== null
            ? option
            : { label: String(option), value: option };
        return optionType === "button" ? (
          <Radio.Button
            key={String(item.value)}
            value={item.value as string | number}
            disabled={disabled || item.disabled}
          >
            {item.label}
          </Radio.Button>
        ) : (
          <Radio
            key={String(item.value)}
            value={item.value as string | number}
            disabled={disabled || item.disabled}
          >
            {item.label}
          </Radio>
        );
      })
    : children;

  return (
    <RadioCtx.Provider value={ctx}>
      {optionType === "button" ? (
        <div
          className={cn(
            "inline-flex h-9 items-center gap-1 rounded-lg bg-muted p-[3px] text-muted-foreground",
            className,
          )}
          style={style}
        >
          {itemsNode}
        </div>
      ) : (
        <UiRadioGroup
          name={name}
          disabled={disabled}
          value={current !== undefined ? String(current) : undefined}
          onValueChange={(nextStr) => {
            const key = String(nextStr);
            const raw = optionValueMap.get(key) ?? key;
            select(raw);
          }}
          className={cn(
            "flex flex-wrap items-center gap-x-4 gap-y-2",
            className,
          )}
          style={style}
        >
          {itemsNode}
        </UiRadioGroup>
      )}
    </RadioCtx.Provider>
  );
};

Radio.Button = function RadioButton({
  value: ownValue,
  disabled,
  children,
  className,
  style,
}: {
  value?: string | number;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const ctx = useContext(RadioCtx);
  const active = ctx ? ctx.value === ownValue : false;
  const isDisabled = disabled || ctx?.disabled;
  const solid = ctx?.buttonStyle === "solid";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={isDisabled}
      onClick={() => {
        if (ownValue !== undefined) ctx?.select(ownValue);
      }}
      className={cn(
        "inline-flex h-[calc(100%-1px)] cursor-pointer items-center justify-center rounded-md border border-transparent px-2.5 py-1 text-sm font-medium transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active
          ? solid
            ? "bg-primary text-primary-foreground shadow-xs"
            : "bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30"
          : "text-muted-foreground hover:text-foreground",
        isDisabled && "pointer-events-none opacity-50",
        className,
      )}
      style={style}
    >
      {children}
    </button>
  );
};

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

/* ------------------------------- ColorPicker ------------------------------- */

interface AggregationColor {
  toHexString: () => string;
  toRgbString?: () => string;
  setAlpha?: (alpha: number) => AggregationColor;
  isEmpty?: () => boolean;
}

function makeColor(hex: string): AggregationColor {
  return {
    toHexString: () => hex,
    toRgbString: () => hex,
    isEmpty: () => !hex,
  };
}

const colorPresets = [
  "#000000",
  "#e11d48",
  "#f97316",
  "#f59e0b",
  "#16a34a",
  "#0d9488",
  "#0ea5e9",
  "#4f46e5",
  "#7c3aed",
  "#db2777",
];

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
}: {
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
  [key: string]: any;
}) {
  void disabledAlpha;
  const toHex = (input: string | AggregationColor | undefined) =>
    typeof input === "string" ? input : input?.toHexString?.() ?? "#000000";
  const [inner, setInner] = useState(defaultValue ?? "#000000");
  const current = value === undefined ? inner : toHex(value);
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const { surfaceRef, style: popupStyle } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 6,
    alignEnd: true,
    minWidth: 216,
  });
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  const update = (hex: string, done = false) => {
    if (value === undefined) setInner(hex);
    onChange?.(makeColor(hex), hex);
    if (done) onChangeComplete?.(makeColor(hex));
  };

  const swatches = presets.flatMap((preset) => preset.colors ?? []);

  return (
    <>
      <span
        ref={anchorRef}
        onClick={() => !disabled && setOpen(!open)}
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
              style={{ background: current }}
            />
            {showText ? (
              <span className="text-xs text-muted-foreground">{current}</span>
            ) : null}
          </>
        )}
      </span>
      {open ? (
        <Portal>
          <div
            ref={surfaceRef}
            style={popupStyle}
            className="rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md animate-in"
          >
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={current}
                onChange={(event) => update(event.target.value)}
                className="size-8 cursor-pointer rounded border border-border bg-transparent p-0"
              />
              <input
                value={current}
                onChange={(event) => update(event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 font-mono text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
              />
            </div>
            {swatches.length > 0 ? (
              <div className="mt-2 grid grid-cols-8 gap-1.5">
                {swatches.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => update(color, true)}
                    className={cn(
                      "size-4 rounded-[4px] border transition-transform hover:scale-110",
                      color.toLowerCase() === current.toLowerCase()
                        ? "border-foreground"
                        : "border-transparent",
                    )}
                    style={{ background: color }}
                  />
                ))}
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-10 gap-1.5">
                {colorPresets.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => update(color, true)}
                    className="size-4 rounded-[4px] border border-transparent transition-transform hover:scale-110"
                    style={{ background: color }}
                  />
                ))}
              </div>
            )}
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  update(current, true);
                  setOpen(false);
                }}
                className="rounded-md border border-input px-2 py-1 text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {uiText("完成", "Done")}
              </button>
            </div>
          </div>
        </Portal>
      ) : null}
    </>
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
    <div className="w-[252px] p-3">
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

/* --------------------------------- Upload ---------------------------------- */

export interface UploadFile {
  uid: string;
  name: string;
  size?: number;
  status?: "uploading" | "done" | "error" | "removed";
  percent?: number;
  originFileObj?: File;
  [key: string]: any;
}

export function Upload({
  children,
  accept,
  multiple,
  disabled,
  maxCount,
  beforeUpload,
  onChange,
  showUploadList = true,
  fileList,
  onRemove,
  className,
  style,
  ...rest
}: {
  children?: ReactNode;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  maxCount?: number;
  beforeUpload?: (
    file: File,
    fileList: File[],
  ) => boolean | Promise<unknown> | unknown;
  onChange?: (info: { file: UploadFile; fileList: UploadFile[] }) => void;
  showUploadList?: boolean | { showRemoveIcon?: boolean };
  fileList?: UploadFile[];
  onRemove?: (file: UploadFile) => void;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [innerList, setInnerList] = useState<UploadFile[]>([]);
  const list = fileList ?? innerList;

  const handleFiles = async (files: File[]) => {
    const next = [...list];
    for (const file of files) {
      const item: UploadFile = {
        uid: `${Date.now()}-${file.name}`,
        name: file.name,
        size: file.size,
        status: "done",
        originFileObj: file,
      };
      next.push(item);
      onChange?.({ file: item, fileList: [...next] });
      await beforeUpload?.(file, files);
    }
    if (fileList === undefined) setInnerList(next);
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div
      className={cn("inline-flex flex-col gap-1.5", className)}
      style={style}
    >
      <span
        onClick={() => !disabled && inputRef.current?.click()}
        className={cn(
          "inline-flex",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {children}
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        maxLength={maxCount}
        className="hidden"
        onChange={(event) =>
          void handleFiles(Array.from(event.target.files ?? []))
        }
        {...rest}
      />
      {showUploadList && list.length > 0 ? (
        <div className="flex flex-col gap-1">
          {list.map((file) => (
            <div
              key={file.uid}
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              <span className="truncate">{file.name}</span>
              {onRemove ? (
                <button
                  type="button"
                  aria-label="remove"
                  onClick={() => onRemove(file)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <XIcon className="size-3" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

Upload.LIST_IGNORE = "LIST_IGNORE";

/* ------------------------------- AutoComplete ------------------------------ */

export function AutoComplete({
  value,
  defaultValue,
  onChange,
  onSelect,
  options = [],
  filterOption,
  placeholder,
  disabled,
  allowClear,
  className,
  style,
  ...rest
}: {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  onSelect?: (value: string, option: unknown) => void;
  options?: Array<{ label?: ReactNode; value?: string; [key: string]: any }>;
  filterOption?:
    | boolean
    | ((input: string, option?: Record<string, unknown>) => boolean);
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onDropdownVisibleChange?: (open: boolean) => void;
  loadData?: (node: any) => Promise<unknown> | unknown;
  notFoundContent?: ReactNode;
  className?: string;
  style?: CSSProperties;
  [key: string]: any;
}) {
  const [inner, setInner] = useState(defaultValue ?? "");
  const current = value ?? inner;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const { surfaceRef, style: popupStyle } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 4,
    matchWidth: true,
  });
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  const filtered = useMemo(() => {
    if (!current) return options;
    if (filterOption === false) return options;
    if (typeof filterOption === "function") {
      return options.filter((option) =>
        filterOption(current, option as Record<string, unknown>),
      );
    }
    const lower = current.toLowerCase();
    return options.filter((option) =>
      `${option.value ?? ""} ${String(option.label ?? "")}`
        .toLowerCase()
        .includes(lower),
    );
  }, [options, current, filterOption]);

  const update = (next: string) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };

  return (
    <div className={cn("relative w-full", className)} style={style}>
      <div ref={anchorRef} className="relative">
        <input
          value={current}
          placeholder={placeholder}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            update(event.target.value);
            setOpen(true);
          }}
          className="h-9 w-full rounded-md border border-input bg-transparent px-3 pr-8 text-sm text-foreground shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
          {...rest}
        />
        {allowClear && current ? (
          <button
            type="button"
            aria-label="clear"
            onClick={() => update("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </div>
      {open && filtered.length > 0 ? (
        <Portal>
          <div
            ref={surfaceRef}
            style={popupStyle}
            className="max-h-[240px] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in"
          >
            {filtered.map((option, index) => (
              <button
                key={`${option.value}-${index}`}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  update(String(option.value ?? ""));
                  onSelect?.(String(option.value ?? ""), option);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-foreground hover:bg-accent hover:text-foreground"
              >
                {option.label ?? option.value}
              </button>
            ))}
          </div>
        </Portal>
      ) : null}
    </div>
  );
}

/* --------------------------------- Exports --------------------------------- */

export type { AggregationColor };
