import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Button as UiButton } from "./button";
import { Textarea as UiTextarea } from "./textarea";
import { cn } from "../lib/utils";
import { EyeIcon, EyeOffIcon, LoadingIcon, SearchIcon } from "./icons";
import {
  statusClass,
  type InputProps,
  type InputRef,
  type SearchProps,
  type TextAreaProps,
} from "./input-types";

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function TextArea(
    {
      autoSize,
      showCount,
      status,
      size = "middle",
      className,
      onChange,
      value,
      defaultValue,
      maxLength,
      onPressEnter,
      ...rest
    },
    ref,
  ) {
    const innerRef = useRef<HTMLTextAreaElement>(null);
    const [innerValue, setInnerValue] = useState(String(defaultValue ?? ""));
    const currentValue = value === undefined ? innerValue : String(value ?? "");
    useImperativeHandle(ref, () => innerRef.current as HTMLTextAreaElement, []);

    const resize = useCallback(() => {
      const node = innerRef.current;
      if (!node || !autoSize) return;
      const config = typeof autoSize === "object" ? autoSize : {};
      const lineHeight = 20;
      const minRows = config.minRows ?? 2;
      const maxRows = config.maxRows ?? 8;
      node.style.height = "auto";
      const next = Math.min(
        Math.max(node.scrollHeight, minRows * lineHeight + 18),
        maxRows * lineHeight + 18,
      );
      node.style.height = `${next}px`;
    }, [autoSize]);

    useEffect(() => {
      resize();
    }, [resize, currentValue]);

    return (
      <div className="relative w-full">
        <UiTextarea
          ref={innerRef}
          value={currentValue}
          maxLength={maxLength}
          onChange={(event) => {
            if (value === undefined) setInnerValue(event.target.value);
            onChange?.(event);
            resize();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) onPressEnter?.(event);
            rest.onKeyDown?.(event);
          }}
          className={cn(
            "resize-y text-sm leading-5",
            autoSize && "resize-none overflow-y-auto",
            size === "small" && "text-xs",
            statusClass(status),
            showCount && "pb-5",
            className,
          )}
          {...rest}
        />
        {showCount ? (
          <span className="pointer-events-none absolute bottom-1.5 right-2 text-xs tabular-nums text-muted-foreground">
            {currentValue.length}
            {maxLength ? ` / ${maxLength}` : ""}
          </span>
        ) : null}
      </div>
    );
  },
);

export function createPasswordComponent(
  InputInner: React.ForwardRefExoticComponent<
    InputProps & React.RefAttributes<InputRef>
  >,
) {
  return forwardRef<InputRef, InputProps & { visibilityToggle?: boolean }>(
    function Password({ visibilityToggle = true, suffix, ...rest }, ref) {
      const [visible, setVisible] = useState(false);
      return (
        <InputInner
          ref={ref}
          type={visible ? "text" : "password"}
          suffix={
            visibilityToggle ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={visible ? "hide password" : "show password"}
                onClick={() => setVisible((prev) => !prev)}
                className="flex size-4 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              >
                {visible ? (
                  <EyeOffIcon className="size-4" />
                ) : (
                  <EyeIcon className="size-4" />
                )}
              </button>
            ) : (
              suffix
            )
          }
          {...rest}
        />
      );
    },
  );
}

export function createSearchComponent(
  InputInner: React.ForwardRefExoticComponent<
    InputProps & React.RefAttributes<InputRef>
  >,
) {
  return forwardRef<InputRef, SearchProps>(function Search(
    {
      onSearch,
      enterButton,
      loading,
      onPressEnter,
      value,
      defaultValue,
      ...rest
    },
    ref,
  ) {
    const innerRef = useRef<InputRef>(null);
    useImperativeHandle(ref, () => innerRef.current as InputRef, []);
    const triggerSearch = (
      event?: MouseEvent<HTMLElement> | KeyboardEvent<HTMLInputElement>,
    ) => {
      const next = value ?? innerRef.current?.input?.value ?? "";
      onSearch?.(String(next ?? ""), event, { source: "input" });
    };

    return (
      <InputInner
        ref={innerRef}
        value={value}
        defaultValue={defaultValue}
        onPressEnter={(event) => {
          onPressEnter?.(event);
          triggerSearch(event);
        }}
        suffix={
          enterButton ? undefined : (
            <button
              type="button"
              aria-label="search"
              onClick={(event) => triggerSearch(event)}
              className="flex size-4 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            >
              {loading ? (
                <LoadingIcon className="size-3.5 animate-spin" />
              ) : (
                <SearchIcon className="size-3.5" />
              )}
            </button>
          )
        }
        {...rest}
        addonAfter={
          enterButton ? (
            <UiButton
              type="button"
              variant="default"
              size="sm"
              onClick={(event) => triggerSearch(event)}
              className="h-full rounded-l-none rounded-r-md px-3"
            >
              {loading ? (
                <LoadingIcon className="size-3.5 animate-spin" />
              ) : enterButton === true ? (
                <SearchIcon className="size-3.5" />
              ) : (
                enterButton
              )}
            </UiButton>
          ) : undefined
        }
      />
    );
  });
}
