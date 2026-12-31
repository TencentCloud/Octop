import type {
  ChangeEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";

export type Size = "small" | "middle" | "large";
export type Status = "error" | "warning" | undefined;

/* shadcn/ui default control height is h-9 with `text-sm`; the compact `sm`
   variant is h-8 / `text-xs`. */
export const sizeHeight: Record<Size, string> = {
  small: "h-8 text-xs",
  middle: "h-9 text-sm",
  large: "h-10 text-sm",
};

export function statusClass(status: Status) {
  if (status === "error")
    return "border-destructive focus-visible:border-destructive focus-visible:ring-destructive/20";
  if (status === "warning")
    return "border-warning focus-visible:border-warning focus-visible:ring-warning/20";
  return "";
}

export interface InputRef {
  focus: () => void;
  blur: () => void;
  input: HTMLInputElement | null;
  nativeElement: HTMLInputElement | HTMLTextAreaElement | null;
  select: () => void;
}

export interface InputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "size" | "prefix" | "onChange"
> {
  size?: Size;
  status?: Status;
  prefix?: ReactNode;
  suffix?: ReactNode;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  allowClear?: boolean | { clearIcon?: ReactNode };
  bordered?: boolean;
  variant?: "outlined" | "borderless" | "filled" | "underlined";
  onPressEnter?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onClear?: () => void;
  showCount?:
    | boolean
    | {
        formatter?: (info: {
          value: string;
          count: number;
          maxLength?: number;
        }) => ReactNode;
      };
  count?: {
    show?:
      | boolean
      | ((args: {
          value: string;
          count: number;
          maxLength?: number;
        }) => ReactNode);
    max?: number;
  };
  rootClassName?: string;
}

export interface TextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onChange"
> {
  autoSize?: boolean | { minRows?: number; maxRows?: number };
  showCount?: boolean;
  status?: Status;
  size?: Size;
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onPressEnter?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}

export interface SearchProps extends InputProps {
  onSearch?: (
    value: string,
    event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLInputElement>,
    info?: { source?: "input" | "clear" },
  ) => void;
  enterButton?: ReactNode | boolean;
  loading?: boolean;
}

export interface InputNumberProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "size" | "value" | "onChange" | "prefix"
> {
  value?: number | string | null;
  onChange?: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  controls?: boolean;
  addonBefore?: ReactNode;
  addonAfter?: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  status?: Status;
  size?: Size;
  formatter?: (value: number | string | undefined) => string;
  parser?: (value: string) => number | string;
  stringMode?: boolean;
  keyboard?: boolean;
  decimalSeparator?: string;
}
