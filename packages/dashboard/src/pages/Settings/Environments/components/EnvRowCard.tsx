import { useState } from "react";
import { Checkbox, Input } from "@/ui";
import { Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { isSensitiveKey } from "../utils";
import {
  ENV_ROW_ERROR_CLASS,
  ENV_ROW_ICON_BTN_CLASS,
  ENV_ROW_ICON_BTN_DANGER_CLASS,
  type Row,
} from "./EnvRow";

const CARD_FIELD_CLASS = "flex min-w-0 flex-col gap-1.5";
const CARD_LABEL_CLASS = "text-xs font-semibold text-muted-foreground";

interface EnvRowCardProps {
  row: Row;
  idx: number;
  checked: boolean;
  error?: string;
  onToggle: (idx: number) => void;
  onChange: (idx: number, field: "key" | "value", val: string) => void;
  onInsert: (idx: number) => void;
  onRemove: (idx: number) => void;
}

/** Mobile-friendly card layout for one environment variable row. */
export function EnvRowCard({
  row,
  idx,
  checked,
  error,
  onToggle,
  onChange,
  onInsert,
  onRemove,
}: EnvRowCardProps) {
  const { t } = useTranslation();
  const [isValueVisible, setIsValueVisible] = useState(false);
  const isSensitive = isSensitiveKey(row.key);

  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 border-b border-border bg-background p-3 transition-[background] duration-150 last:border-b-0",
        checked &&
          "border-l-[3px] border-l-primary bg-primary/5",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <Checkbox checked={checked} onChange={() => onToggle(idx)} />
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={ENV_ROW_ICON_BTN_CLASS}
            onClick={() => onInsert(idx)}
            title={t("environments.insertRowBelow")}
            aria-label={t("environments.insertRowBelow")}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className={cn(
              ENV_ROW_ICON_BTN_CLASS,
              ENV_ROW_ICON_BTN_DANGER_CLASS,
            )}
            onClick={() => onRemove(idx)}
            title={t("environments.deleteRow")}
            aria-label={t("environments.deleteRow")}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>

      <div className={CARD_FIELD_CLASS}>
        <label className={CARD_LABEL_CLASS}>Key</label>
        <Input
          value={row.key}
          placeholder="Variable Name"
          disabled={!row.isNew}
          onChange={(e) => onChange(idx, "key", e.target.value)}
          status={error ? "error" : undefined}
          autoFocus={row.isNew}
        />
      </div>

      <div className={CARD_FIELD_CLASS}>
        <label className={CARD_LABEL_CLASS}>Value</label>
        <div className="flex min-w-0 items-center gap-1">
          <Input
            value={row.value}
            placeholder="Value"
            onChange={(e) => onChange(idx, "value", e.target.value)}
            type={isSensitive && !isValueVisible ? "password" : "text"}
          />
          {isSensitive && (
            <button
              type="button"
              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-input bg-muted text-muted-foreground hover:text-foreground"
              onClick={() => setIsValueVisible(!isValueVisible)}
              title={
                isValueVisible
                  ? t("environments.hideValue")
                  : t("environments.showValue")
              }
              aria-label={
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

      {error && <div className={ENV_ROW_ERROR_CLASS}>{error}</div>}
    </div>
  );
}
