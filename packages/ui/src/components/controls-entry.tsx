/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";

import { cn } from "../lib/utils";
import { Portal, useDismiss, useFloating } from "../lib/floating";
import { XIcon } from "./icons";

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
}: Omit<HTMLAttributes<HTMLDivElement>, "onChange"> & {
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
}: Omit<
  HTMLAttributes<HTMLInputElement>,
  "onChange" | "onSelect" | "defaultValue"
> & {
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
          className="h-9 w-full rounded-[8px] border border-input bg-background-primary-default px-3 pr-8 text-sm text-foreground shadow-(--shadow-surface) outline-none transition-[color,border-color,box-shadow,background-color] duration-150 placeholder:text-(--faint) hover:border-border-button-hover focus-visible:border-(--border-strong) focus-visible:ring-2 focus-visible:ring-black/8 disabled:opacity-50 dark:focus-visible:ring-white/12"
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
            className="max-h-60 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in"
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
