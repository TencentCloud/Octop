/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Children,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import {
  Portal,
  useDismiss,
  useFloating,
  useFloatingPresence,
} from "../lib/floating";
import { CheckIcon, ChevronDownIcon, LoadingIcon, XIcon } from "./icons";

export interface SelectOption {
  label?: ReactNode;
  value?: string | number | null;
  disabled?: boolean;
  title?: string;
  options?: SelectOption[];
  [key: string]: any;
}

export type DefaultOptionType = SelectOption;

export interface SelectProps {
  value?: unknown;
  defaultValue?: unknown;
  onChange?: (value: any, option?: SelectOption | SelectOption[]) => void;
  onSelect?: (value: any, option: SelectOption) => void;
  options?: SelectOption[];
  children?: ReactNode;
  placeholder?: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  allowClear?: boolean;
  showSearch?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onDropdownVisibleChange?: (open: boolean) => void;
  onOpenChange?: (open: boolean) => void;
  mode?: "multiple" | "tags";
  size?: "small" | "middle" | "large";
  status?: "error" | "warning";
  variant?: "outlined" | "borderless" | "filled" | "underlined";
  bordered?: boolean;
  prefix?: ReactNode;
  suffixIcon?: ReactNode;
  filterOption?: boolean | ((input: string, option?: SelectOption) => boolean);
  optionFilterProp?: string;
  onSearch?: (value: string) => void;
  onClear?: () => void;
  onInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  maxTagCount?: number | "responsive";
  tagRender?: (props: {
    label: ReactNode;
    value: string | number;
    onClose: () => void;
    disabled?: boolean;
    closable?: boolean;
    isMaxTag?: boolean;
  }) => ReactNode;
  optionRender?: (option: any, info: { index: number }) => ReactNode;
  labelRender?: (props: { label: ReactNode; value: any }) => ReactNode;
  notFoundContent?: ReactNode;
  popupMatchSelectWidth?: boolean | number;
  listHeight?: number;
  dropdownStyle?: CSSProperties;
  dropdownRender?: (menu: ReactNode) => ReactNode;
  getPopupContainer?: (node: HTMLElement) => HTMLElement;
  autoFocus?: boolean;
  id?: string;
  name?: string;
  className?: string;
  rootClassName?: string;
  style?: CSSProperties;
  placeholderStyle?: CSSProperties;
  tokenSeparators?: string[];
  maxCount?: number;
  classNamePrefix?: string;
  "aria-label"?: string;
}

type Primitive = string | number;

function nodeToText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (isValidElement<{ children?: ReactNode }>(node))
    return nodeToText(node.props.children);
  return "";
}

function flattenOptions(options: SelectOption[]): SelectOption[] {
  return options.flatMap((option) =>
    Array.isArray(option.options) ? flattenOptions(option.options) : [option],
  );
}

function optionsFromChildren(children: ReactNode): SelectOption[] {
  const result: SelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const element = child as ReactElement<{
      value?: Primitive;
      label?: ReactNode;
      disabled?: boolean;
      children?: ReactNode;
      options?: SelectOption[];
    }>;
    if (element.props.options) {
      result.push(...optionsFromChildren(element.props.children));
    } else {
      result.push({
        value: element.props.value ?? nodeToText(element.props.children),
        label: element.props.label ?? element.props.children,
        disabled: element.props.disabled,
      });
    }
  });
  return result;
}

function useMergedOptions(
  options: SelectOption[] | undefined,
  children: ReactNode,
) {
  return useMemo(
    () =>
      options && options.length > 0 ? options : optionsFromChildren(children),
    [options, children],
  );
}

const sizeClass: Record<string, string> = {
  small: "min-h-8 text-xs",
  middle: "min-h-9 text-sm",
  large: "min-h-10 text-sm",
};

const SelectBase = forwardRef<HTMLDivElement, SelectProps>(function Select(
  {
    value,
    defaultValue,
    onChange,
    onSelect,
    options,
    children,
    placeholder = uiText("请选择", "Please select"),
    disabled,
    loading,
    allowClear,
    showSearch,
    open: controlledOpen,
    defaultOpen,
    onDropdownVisibleChange,
    onOpenChange,
    mode,
    size = "middle",
    status,
    variant,
    bordered = true,
    prefix,
    suffixIcon,
    filterOption,
    optionFilterProp = "label",
    onSearch,
    onClear,
    onInputKeyDown,
    maxTagCount,
    tagRender,
    optionRender,
    labelRender,
    notFoundContent,
    popupMatchSelectWidth = true,
    listHeight = 256,
    dropdownStyle,
    dropdownRender,
    autoFocus,
    id,
    name,
    className,
    rootClassName,
    style,
    ...rest
  },
  ref,
) {
  const mergedOptions = useMergedOptions(options, children);
  const flat = useMemo(() => flattenOptions(mergedOptions), [mergedOptions]);
  const multiple = mode === "multiple" || mode === "tags";
  const [innerOpen, setInnerOpen] = useState(Boolean(defaultOpen));
  const open = controlledOpen ?? innerOpen;
  const [innerValue, setInnerValue] = useState<unknown>(
    defaultValue !== undefined
      ? defaultValue
      : multiple
        ? []
        : children || options
          ? undefined
          : undefined,
  );
  const selected = value !== undefined ? value : innerValue;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = `octop-select-listbox-${useId()}`;
  const pressOpenedRef = useRef(false);
  const {
    surfaceRef,
    style: popupStyle,
    side: actualSide,
  } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 4,
    matchWidth: popupMatchSelectWidth !== false,
    minWidth: 160,
  });
  const { mounted, exiting, animateEnter } = useFloatingPresence(open);

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInnerOpen(next);
      onDropdownVisibleChange?.(next);
      onOpenChange?.(next);
      if (!next) setQuery("");
    },
    [controlledOpen, onDropdownVisibleChange, onOpenChange],
  );

  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const selectedValues: Primitive[] = useMemo(() => {
    if (multiple) {
      return Array.isArray(selected) ? (selected as Primitive[]) : [];
    }
    return selected === undefined || selected === null || selected === ""
      ? []
      : [selected as Primitive];
  }, [multiple, selected]);

  const labelFor = useCallback(
    (val: Primitive) => {
      const found = flat.find((option) => option.value === val);
      return found?.label ?? val;
    },
    [flat],
  );

  const visibleOptions = useMemo(() => {
    if (!query) return mergedOptions;
    const lower = query.toLowerCase();
    const matches = (option: SelectOption) => {
      if (typeof filterOption === "function")
        return filterOption(query, option);
      if (filterOption === false) return true;
      const haystack =
        optionFilterProp === "value"
          ? option.value
          : optionFilterProp === "label"
            ? option.label
            : (option[optionFilterProp] as ReactNode);
      return nodeToText(haystack ?? option.label)
        .toLowerCase()
        .includes(lower);
    };
    return mergedOptions
      .map((option) =>
        Array.isArray(option.options)
          ? { ...option, options: option.options.filter(matches) }
          : option,
      )
      .filter((option) =>
        Array.isArray(option.options)
          ? option.options.length > 0
          : matches(option) || option.value === selected,
      );
  }, [mergedOptions, query, filterOption, optionFilterProp, selected]);

  const visibleFlat = useMemo(
    () => flattenOptions(visibleOptions),
    [visibleOptions],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  const commit = (option: SelectOption) => {
    if (option.disabled) return;
    if (multiple) {
      const exists = selectedValues.includes(option.value as Primitive);
      const next = exists
        ? selectedValues.filter((item) => item !== option.value)
        : [...selectedValues, option.value as Primitive];
      if (value === undefined) setInnerValue(next);
      if (!exists) onSelect?.(option.value, option);
      onChange?.(
        next,
        next.map(
          (item) =>
            flat.find((entry) => entry.value === item) ?? { value: item },
        ),
      );
      if (mode !== "multiple" && mode !== "tags") setOpen(false);
      setQuery("");
      inputRef.current?.focus();
    } else {
      if (value === undefined) setInnerValue(option.value);
      onSelect?.(option.value, option);
      onChange?.(option.value, option);
      setOpen(false);
    }
  };

  const clear = () => {
    const next = multiple ? [] : undefined;
    if (value === undefined) setInnerValue(next);
    onChange?.(next, multiple ? [] : undefined);
    onClear?.();
    setQuery("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onInputKeyDown?.(event);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => Math.min(prev + 1, visibleFlat.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
    } else if (event.key === "Enter") {
      const option = visibleFlat[activeIndex];
      if (open && option) {
        event.preventDefault();
        commit(option);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (
      event.key === "Backspace" &&
      multiple &&
      !query &&
      selectedValues.length > 0
    ) {
      const next = selectedValues.slice(0, -1);
      if (value === undefined) setInnerValue(next);
      onChange?.(next, []);
    }
  };

  const showClear =
    allowClear &&
    !disabled &&
    (multiple ? selectedValues.length > 0 : selectedValues.length > 0);

  const tags = selectedValues.map((val) => {
    const label = labelFor(val);
    const onClose = () => {
      const next = selectedValues.filter((item) => item !== val);
      if (value === undefined) setInnerValue(next);
      onChange?.(next, []);
    };
    if (tagRender) {
      return (
        <span key={String(val)}>
          {tagRender({
            label,
            value: val,
            onClose,
            disabled,
            closable: true,
            isMaxTag: false,
          })}
        </span>
      );
    }
    return (
      <span
        key={String(val)}
        className="inline-flex max-w-full items-center gap-1 rounded-md border border-transparent bg-secondary py-0.5 pl-1.5 pr-1 text-xs font-medium text-secondary-foreground"
      >
        <span className="truncate">{label}</span>
        <button
          type="button"
          tabIndex={-1}
          aria-label="remove"
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className="flex size-3.5 items-center justify-center rounded-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-2.5" />
        </button>
      </span>
    );
  });
  const overflow =
    typeof maxTagCount === "number" && tags.length > maxTagCount
      ? tags.length - maxTagCount
      : 0;
  const visibleTags =
    overflow > 0 ? tags.slice(0, maxTagCount as number) : tags;

  const singleLabel =
    selectedValues.length > 0 ? labelFor(selectedValues[0]) : null;
  const displaySingle =
    singleLabel !== null && labelRender
      ? labelRender({ label: singleLabel, value: selectedValues[0] })
      : singleLabel;

  const optionNode = (option: SelectOption, index: number) => {
    const isSelected = selectedValues.includes(option.value as Primitive);
    const content = optionRender ? (
      optionRender(option, { index })
    ) : (
      <>
        <span className="min-w-0 flex-1 truncate">
          {option.label ?? option.value}
        </span>
        {isSelected ? (
          <CheckIcon className="size-4 shrink-0 text-foreground" />
        ) : null}
      </>
    );
    return (
      <div
        key={`${String(option.value)}-${index}`}
        id={`${listboxId}-opt-${index}`}
        role="option"
        aria-selected={isSelected}
        // Expose the option text as a native tooltip; tests and users
        // both rely on hovering/finding a row by its full label.
        title={
          typeof option.title === "string"
            ? option.title
            : typeof option.label === "string"
              ? option.label
              : undefined
        }
        data-active={index === activeIndex}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={() => commit(option)}
        className={cn(
          "flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-foreground transition-colors",
          "data-[active=true]:bg-accent data-[active=true]:text-accent-foreground",
          option.disabled && "pointer-events-none opacity-50",
          isSelected && "font-medium text-foreground",
        )}
      >
        {content}
      </div>
    );
  };

  let cursor = -1;
  const menu = loading ? (
    <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
      <LoadingIcon className="size-3.5 animate-spin" />{" "}
      {uiText("加载中…", "Loading…")}
    </div>
  ) : visibleFlat.length === 0 ? (
    <div className="py-6 text-center text-xs text-muted-foreground">
      {notFoundContent ?? uiText("暂无数据", "No data")}
    </div>
  ) : (
    <div
      id={listboxId}
      role="listbox"
      aria-multiselectable={multiple || undefined}
      className="max-h-(--select-list-height) overflow-y-auto p-1"
      style={{ "--select-list-height": `${listHeight}px` } as CSSProperties}
    >
      {visibleOptions.map((option, groupIndex) =>
        Array.isArray(option.options) ? (
          <div key={`group-${groupIndex}`} className="pb-1">
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {option.label}
            </div>
            {option.options.map((child) => {
              cursor += 1;
              return optionNode(child, cursor);
            })}
          </div>
        ) : (
          (() => {
            cursor += 1;
            return optionNode(option, cursor);
          })()
        ),
      )}
    </div>
  );

  const borderless = variant === "borderless" || bordered === false;

  return (
    <div
      ref={ref}
      className={cn("relative w-full", rootClassName, className)}
      style={style}
    >
      <div
        ref={anchorRef}
        // Stable hook for callers that must tell a picker apart from its
        // surroundings (e.g. a draggable panel ignoring picker presses).
        data-slot="select-trigger"
        // The combobox node is the inner input (see below): `<label for>` and
        // assistive tech only name labelable elements, and a wrapper div is not.
        // Open on press, and let the following click be a no-op so a
        // single press does not toggle twice.
        onMouseDown={() => {
          if (disabled || open) return;
          pressOpenedRef.current = true;
          setOpen(true);
          inputRef.current?.focus();
        }}
        onClick={() => {
          if (disabled) return;
          if (pressOpenedRef.current) {
            pressOpenedRef.current = false;
            return;
          }
          setOpen(!open);
          if (!open) inputRef.current?.focus();
        }}
        onKeyDown={(event) => {
          if (event.target === inputRef.current) return;
          if (
            event.key === "Enter" ||
            event.key === " " ||
            event.key === "ArrowDown"
          ) {
            event.preventDefault();
            setOpen(true);
            inputRef.current?.focus();
          }
        }}
        className={cn(
          "relative flex w-full cursor-pointer flex-wrap items-center gap-1 rounded-[8px] px-3 py-1 pr-9 transition-[color,border-color,box-shadow,background-color] duration-150",
          sizeClass[size] ?? sizeClass.middle,
          !borderless &&
            variant !== "filled" &&
            "border border-input bg-background-primary-default shadow-(--shadow-surface) hover:border-border-button-hover dark:hover:bg-(--chip)",
          borderless && "border border-transparent bg-transparent shadow-none",
          variant === "filled" &&
            "border border-transparent bg-muted shadow-none",
          !borderless &&
            "focus-within:border-(--border-strong) focus-within:ring-2 focus-within:ring-black/8 dark:focus-within:ring-white/12",
          open &&
            !borderless &&
            "border-(--border-strong) ring-2 ring-black/8 dark:ring-white/12",
          status === "error" && "border-destructive ring-destructive/20",
          status === "warning" && "border-warning ring-warning/20",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {prefix ? (
          <span className="shrink-0 text-muted-foreground">{prefix}</span>
        ) : null}
        {multiple ? (
          <>
            {visibleTags}
            {overflow > 0 ? (
              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
                +{overflow}…
              </span>
            ) : null}
          </>
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 truncate py-0.5",
              singleLabel === null && "text-muted-foreground",
            )}
          >
            {singleLabel === null ? placeholder : displaySingle}
          </span>
        )}
        {/* Always rendered: this input anchors the combobox role,
            the `<label for>` association and keyboard focus. */}
        <input
          ref={inputRef}
          id={id}
          name={name}
          role="combobox"
          aria-expanded={open}
          aria-disabled={disabled || undefined}
          aria-label={rest["aria-label"] as string | undefined}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={
            open && activeIndex >= 0 && activeIndex < visibleFlat.length
              ? `${listboxId}-opt-${activeIndex}`
              : undefined
          }
          value={query}
          disabled={disabled}
          readOnly={!showSearch && !multiple}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            if (!showSearch && !multiple) return;
            setQuery(event.target.value);
            onSearch?.(event.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            "min-w-2 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground",
            !showSearch && !multiple && "absolute inset-0 size-full opacity-0",
            !open &&
              !multiple &&
              showSearch &&
              "pointer-events-none absolute inset-0 opacity-0",
            multiple && visibleTags.length > 0 && "ml-0.5 flex-none basis-15",
          )}
          placeholder={
            multiple && selectedValues.length === 0
              ? String(nodeToText(placeholder))
              : undefined
          }
        />
        <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 text-muted-foreground">
          {loading ? <LoadingIcon className="size-3.5 animate-spin" /> : null}
          {showClear ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label="clear"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                clear();
              }}
              className="pointer-events-auto flex size-4 items-center justify-center rounded-full transition-colors hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          ) : (
            (suffixIcon ?? (
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform",
                  open && "rotate-180",
                )}
              />
            ))
          )}
        </span>
      </div>

      {mounted ? (
        // Portalled: `position: fixed` inside a transformed ancestor (drawer /
        // modal slide-in) would otherwise be measured against that ancestor.
        <Portal>
          <div
            ref={surfaceRef}
            data-side={actualSide}
            data-open={animateEnter ? "" : undefined}
            data-ending-style={exiting ? "" : undefined}
            style={{ ...popupStyle, ...dropdownStyle }}
            className="rounded-md border border-border bg-popover text-popover-foreground shadow-md outline-none octop-overlay-motion"
          >
            {dropdownRender ? dropdownRender(menu) : menu}
          </div>
        </Portal>
      ) : null}
    </div>
  );
});

/* --------------------------------- Option ---------------------------------- */

export function Option(_props: {
  value?: Primitive;
  label?: ReactNode;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return null;
}

export function OptGroup(_props: { label?: ReactNode; children?: ReactNode }) {
  return null;
}

function SelectRoot(props: SelectProps & { ref?: React.Ref<HTMLDivElement> }) {
  return <SelectBase {...props} ref={props.ref} />;
}

export const Select = Object.assign(SelectRoot, { Option, OptGroup });

export default Select;
