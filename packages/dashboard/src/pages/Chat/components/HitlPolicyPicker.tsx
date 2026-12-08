import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Shield, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { Popover, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import { useToolDisplayNames } from "../hooks/toolDisplayNames";
import {
  isHitlBypassPolicy,
  withoutAllowTools,
  type HitlSessionPolicy,
} from "../utils/hitlSessionPolicy";

const MODE_MENU_ITEM_CLASS =
  "flex w-full cursor-pointer flex-col items-stretch gap-1 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left transition-[background] duration-150 hover:bg-accent";
const MODE_MENU_TITLE_CLASS =
  "flex items-center gap-2 text-[13px] leading-[1.3] font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]";
const MODE_MENU_HINT_CLASS =
  "pl-6 text-[12px] leading-[1.45] text-muted-foreground";

/** Same Lucide shield as the other approval modes, with AI in the center. */
function ShieldAi({ size = 16 }: { size?: number }) {
  return (
    <Shield size={size} aria-hidden>
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6.6 14.7 8.9 9.15 11.2 14.7" />
        <path d="M7.75 12.6h2.3" />
        <path d="M13.55 9.25h3.2" />
        <path d="M15.15 9.25v5.45" />
        <path d="M13.55 14.7h3.2" />
      </g>
    </Shield>
  );
}

interface HitlPolicyPickerProps {
  policy: HitlSessionPolicy;
  onChange: (policy: HitlSessionPolicy) => void;
  disabled?: boolean;
  disabledHint?: string;
}

export default function HitlPolicyPicker({
  policy,
  onChange,
  disabled = false,
  disabledHint,
}: HitlPolicyPickerProps) {
  const { t } = useTranslation();
  const toolLabelOf = useToolDisplayNames();
  const [open, setOpen] = useState(false);
  const bypass = isHitlBypassPolicy(policy);
  const toolNames =
    policy.mode === "allow_tools" || policy.mode === "smart"
      ? policy.tools ?? []
      : [];
  const triggerLabel =
    policy.mode === "allow_all"
      ? t("chat.hitl.policy.allowAll")
      : policy.mode === "smart"
      ? t("chat.hitl.policy.smart")
      : policy.mode === "allow_tools"
      ? t("chat.hitl.policy.allowToolsCount", { count: toolNames.length })
      : t("chat.hitl.policy.ask");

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
              policy.mode === "ask" &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => {
              onChange({ mode: "ask" });
              setOpen(false);
            }}
          >
            <span
              className={cn(
                MODE_MENU_TITLE_CLASS,
                policy.mode === "ask" && "text-primary",
              )}
            >
              <ShieldAlert size={16} />
              {t("chat.hitl.policy.ask")}
            </span>
            <span className={MODE_MENU_HINT_CLASS}>
              {t("chat.hitl.policy.askHint")}
            </span>
          </button>
          <button
            type="button"
            className={cn(
              MODE_MENU_ITEM_CLASS,
              policy.mode === "smart" &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => {
              onChange({ mode: "smart" });
              setOpen(false);
            }}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
              <ShieldAi />
              {t("chat.hitl.policy.smart")}
            </span>
            <span className="text-[11px] leading-[1.35] text-muted-foreground">
              {t("chat.hitl.policy.smartHint")}
            </span>
          </button>
          <button
            type="button"
            className={cn(
              MODE_MENU_ITEM_CLASS,
              policy.mode === "allow_all" &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => {
              onChange({ mode: "allow_all" });
              setOpen(false);
            }}
          >
            <span
              className={cn(
                MODE_MENU_TITLE_CLASS,
                policy.mode === "allow_all" && "text-primary",
              )}
            >
              <ShieldCheck size={16} />
              {t("chat.hitl.policy.allowAll")}
            </span>
            <span className={MODE_MENU_HINT_CLASS}>
              {t("chat.hitl.policy.allowAllHint")}
            </span>
          </button>
          {toolNames.length > 0 ? (
            <div className="mt-1 border-t border-border px-1 pt-2 pb-0">
              <div className="px-2 pt-0 pb-1.5 text-[11px] font-normal tracking-[0.02em] text-muted-foreground">
                {t("chat.hitl.policy.allowedTools")}
              </div>
              {toolNames.map((name) => {
                const label = toolLabelOf(name) || name;
                return (
                  <div
                    key={name}
                    className="flex min-h-8 items-center gap-2 px-2 py-0"
                  >
                    <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-muted-foreground">
                      {label}
                    </span>
                    <button
                      type="button"
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={t("chat.hitl.policy.removeTool", {
                        tool: label,
                      })}
                      onClick={() => onChange(withoutAllowTools(policy, name))}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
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
            bypass &&
              "!text-[var(--primary)] !bg-primary/10 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] hover:!text-primary hover:!bg-[var(--accent)]",
          )}
          type="button"
          aria-label={`${t("chat.hitl.policy.picker")}: ${triggerLabel}`}
          data-testid="hitl-policy-picker"
        >
          {policy.mode === "ask" ? (
            <ShieldAlert size={16} />
          ) : policy.mode === "smart" ? (
            <ShieldAi />
          ) : (
            <ShieldCheck size={16} />
          )}
        </button>
      </Tooltip>
    </Popover>
  );
}
