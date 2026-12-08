import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ShieldAlert, ShieldOff } from "lucide-react";
import { Popover, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import type { HitlSessionPolicy } from "../utils/hitlSessionPolicy";

const MODE_MENU_ITEM_CLASS =
  "flex w-full cursor-pointer flex-col items-stretch gap-1 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left transition-[background] duration-150 hover:bg-accent";
const MODE_MENU_TITLE_CLASS =
  "flex items-center gap-2 text-[13px] leading-[1.3] font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]";
const MODE_MENU_HINT_CLASS =
  "pl-6 text-[12px] leading-[1.45] text-muted-foreground";

interface ManagedApprovalPickerProps {
  policy: HitlSessionPolicy;
  onChange: (policy: HitlSessionPolicy) => void;
  disabled?: boolean;
  disabledHint?: string;
}

/** Approval switch for a chat whose replies come from an external agent. */
export default function ManagedApprovalPicker({
  policy,
  onChange,
  disabled = false,
  disabledHint,
}: ManagedApprovalPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const yolo = policy.mode === "allow_all";
  const triggerLabel = yolo
    ? t("chat.managedApproval.yolo")
    : t("chat.managedApproval.ask");

  const choose = (next: HitlSessionPolicy) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover
      trigger="click"
      placement="topLeft"
      open={disabled ? false : open}
      onOpenChange={disabled ? undefined : setOpen}
      content={
        <div className="flex max-w-[320px] min-w-[260px] flex-col gap-0.5">
          <button
            type="button"
            className={cn(
              MODE_MENU_ITEM_CLASS,
              !yolo &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => choose({ mode: "ask" })}
          >
            <span
              className={cn(
                MODE_MENU_TITLE_CLASS,
                !yolo && "text-primary",
              )}
            >
              <ShieldAlert size={16} />
              {t("chat.managedApproval.ask")}
            </span>
            <span className={MODE_MENU_HINT_CLASS}>
              {t("chat.managedApproval.askHint")}
            </span>
          </button>
          <button
            type="button"
            className={cn(
              MODE_MENU_ITEM_CLASS,
              yolo &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => choose({ mode: "allow_all" })}
          >
            <span
              className={cn(
                MODE_MENU_TITLE_CLASS,
                yolo && "text-primary",
              )}
            >
              <ShieldOff size={16} />
              {t("chat.managedApproval.yolo")}
            </span>
            <span className={MODE_MENU_HINT_CLASS}>
              {t("chat.managedApproval.yoloHint")}
            </span>
          </button>
        </div>
      }
    >
      <Tooltip
        title={disabled ? disabledHint || triggerLabel : triggerLabel}
        mouseEnterDelay={0.4}
      >
        <button
          className={cn(
            "relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-muted-foreground transition-[color,background,box-shadow] duration-150 hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
            yolo &&
              "!text-[var(--primary)] !bg-primary/10 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] hover:!text-primary hover:!bg-[var(--accent)]",
          )}
          type="button"
          aria-label={`${t("chat.managedApproval.picker")}: ${triggerLabel}`}
          data-testid="managed-approval-picker"
        >
          {yolo ? <ShieldOff size={16} /> : <ShieldAlert size={16} />}
        </button>
      </Tooltip>
    </Popover>
  );
}
