import { useState } from "react";
import { Checkbox, Input } from "@/ui";
import { Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { isSensitiveKey } from "../utils";

const INPUT_GROUP_CLASS =
  "group flex h-10 min-w-[180px] flex-1 basis-0 items-center overflow-hidden rounded-md border border-input bg-background transition-all duration-150 has-[input:disabled]:bg-background focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25 max-md:w-full max-md:min-w-0 max-md:flex-none";
const INPUT_LABEL_CLASS =
  "min-w-[60px] shrink-0 select-none border-r border-border bg-background px-3.5 text-center text-[13px] font-medium leading-10 whitespace-nowrap text-muted-foreground transition-all duration-150 group-focus-within:bg-primary/10 group-focus-within:text-primary max-md:min-w-[48px] max-md:px-2.5 max-md:text-[13px]";
const INPUT_FIELD_CLASS =
  "!h-[38px] min-w-0 flex-1 !border-0 bg-transparent pl-3 font-mono text-[13px] !shadow-none !outline-none transition-all duration-150 placeholder:text-muted-foreground disabled:cursor-default disabled:!bg-transparent disabled:text-muted-foreground disabled:opacity-100";

export const ENV_ROW_ICON_BTN_CLASS =
  "inline-flex size-[34px] cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-base text-muted-foreground transition-all duration-150 hover:bg-primary/10 hover:text-primary";
export const ENV_ROW_ICON_BTN_DANGER_CLASS =
  "hover:bg-destructive/10 hover:text-destructive";
export const ENV_ROW_ERROR_CLASS =
  "-mt-0.5 basis-full pl-9 text-xs text-destructive max-md:order-4 max-md:pl-0";

export interface Row {
  key: string;
  value: string;
  isNew?: boolean;
}

interface EnvRowProps {
  row: Row;
  idx: number;
  checked: boolean;
  error?: string;
  onToggle: (idx: number) => void;
  onChange: (idx: number, field: "key" | "value", val: string) => void;
  onInsert: (idx: number) => void;
  onRemove: (idx: number) => void;
}

export function EnvRow({
  row,
  idx,
  checked,
  error,
  onToggle,
  onChange,
  onInsert,
  onRemove,
}: EnvRowProps) {
  const { t } = useTranslation();
  const [isValueVisible, setIsValueVisible] = useState(false);
  const isSensitive = isSensitiveKey(row.key);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-4 border-b border-border px-6 py-[11px] transition-all duration-150 last:border-b-0 hover:bg-accent max-md:items-start max-md:gap-2 max-md:px-3 max-md:py-2.5",
        checked &&
          "border-l-[3px] border-l-primary bg-primary/5 hover:bg-primary/10",
      )}
    >
      <Checkbox
        checked={checked}
        onChange={() => onToggle(idx)}
        className="shrink-0 max-md:order-1 max-md:mt-1"
      />

      <div className="flex min-w-0 flex-1 gap-4 max-md:order-2 max-md:basis-[calc(100%-40px)] max-md:flex-col max-md:gap-2">
        <div
          className={cn(
            INPUT_GROUP_CLASS,
            error &&
              "animate-[env-shake_0.3s_ease-in-out] border-destructive focus-within:border-destructive focus-within:shadow-[0_0_0_2px_rgba(239,68,68,0.15)]",
          )}
        >
          <span className={INPUT_LABEL_CLASS}>Key</span>
          <Input
            value={row.key}
            placeholder="Variable Name"
            disabled={!row.isNew}
            onChange={(e) => onChange(idx, "key", e.target.value)}
            className={INPUT_FIELD_CLASS}
            autoFocus={row.isNew}
          />
        </div>

        <div className={INPUT_GROUP_CLASS}>
          <span className={INPUT_LABEL_CLASS}>Value</span>
          <div className="flex min-w-0 flex-1 items-center rounded-none bg-transparent transition-all duration-150 hover:bg-muted/50 focus-within:bg-transparent">
            <Input
              value={row.value}
              placeholder="Value"
              onChange={(e) => onChange(idx, "value", e.target.value)}
              className={INPUT_FIELD_CLASS}
              type={isSensitive && !isValueVisible ? "password" : "text"}
            />
            {isSensitive && (
              <button
                className="inline-flex size-[38px] shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent pr-2 pl-0 text-muted-foreground transition-colors duration-150 hover:text-foreground active:text-primary"
                onClick={() => setIsValueVisible(!isValueVisible)}
                title={
                  isValueVisible
                    ? t("environments.hideValue")
                    : t("environments.showValue")
                }
              >
                {isValueVisible ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 max-md:order-3 max-md:w-full max-md:justify-end max-md:pt-0.5">
        <button
          className={ENV_ROW_ICON_BTN_CLASS}
          onClick={() => onInsert(idx)}
          title={t("environments.insertRowBelow")}
        >
          <Plus size={16} />
        </button>
        <button
          className={cn(ENV_ROW_ICON_BTN_CLASS, ENV_ROW_ICON_BTN_DANGER_CLASS)}
          onClick={() => onRemove(idx)}
          title={t("environments.deleteRow")}
        >
          <Trash2 size={16} />
        </button>
      </div>

      {error && <div className={ENV_ROW_ERROR_CLASS}>{error}</div>}
    </div>
  );
}
