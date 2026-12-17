import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Hammer,
  ListTodo,
  MessageCircleQuestion,
  type LucideIcon,
} from "lucide-react";
import { Popover, Tooltip } from "@/ui";
import { cn } from "@octop/ui";
import type { ConversationMode } from "../utils/conversationMode";

const SECONDARY_BTN_CLASS =
  "relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-muted-foreground transition-[color,background,box-shadow] duration-150 hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";
const SECONDARY_BTN_MODEL_ACTIVE_CLASS =
  "!text-[var(--primary)] !bg-primary/10 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--primary)_35%,transparent)] hover:!text-primary hover:!bg-[var(--accent)]";
const MODE_MENU_ITEM_CLASS =
  "flex w-full cursor-pointer select-none items-start gap-2 rounded-[8px] border-0 bg-transparent px-2.5 py-1.5 text-left text-[13px] leading-4 outline-none transition-colors duration-[120ms] hover:bg-accent";

const MODE_OPTIONS: readonly {
  mode: ConversationMode;
  Icon: LucideIcon;
  hintKey: string;
}[] = [
  {
    mode: "craft",
    Icon: Hammer,
    hintKey: "chat.conversationMode.craftHint",
  },
  {
    mode: "plan",
    Icon: ListTodo,
    hintKey: "chat.conversationMode.planHint",
  },
  {
    mode: "ask",
    Icon: MessageCircleQuestion,
    hintKey: "chat.conversationMode.askHint",
  },
];

export function conversationModeIcon(mode: ConversationMode): LucideIcon {
  return MODE_OPTIONS.find((item) => item.mode === mode)?.Icon ?? Hammer;
}

function ModeGlyph({ mode }: { mode: ConversationMode }) {
  const Icon = conversationModeIcon(mode);
  return <Icon size={16} />;
}

export function ConversationModeMenu({
  conversationMode,
  onChange,
}: {
  conversationMode: ConversationMode;
  onChange: (mode: ConversationMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-max max-w-[min(440px,calc(100vw-48px))] min-w-[8rem] flex-col gap-1 p-1 group-[]/flyout:p-0">
      {MODE_OPTIONS.map(({ mode, Icon, hintKey }) => {
        const active = conversationMode === mode;
        return (
          <button
            key={mode}
            type="button"
            className={cn(
              MODE_MENU_ITEM_CLASS,
              active && "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => onChange(mode)}
          >
            <Icon size={16} className="mt-0.5 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className={cn(
                  "font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]",
                  active && "text-primary",
                )}
              >
                {t(`chat.conversationMode.${mode}`)}
              </span>
              <span className="text-[11px] leading-4 whitespace-normal text-muted-foreground">
                {t(hintKey)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface ConversationModePickerProps {
  conversationMode: ConversationMode;
  onChange: (mode: ConversationMode) => void;
}

export default function ConversationModePicker({
  conversationMode,
  onChange,
}: ConversationModePickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const modeLabel = t(`chat.conversationMode.${conversationMode}`);

  return (
    <Popover
      trigger="click"
      placement="topLeft"
      open={open}
      onOpenChange={setOpen}
      content={
        <ConversationModeMenu
          conversationMode={conversationMode}
          onChange={(mode) => {
            onChange(mode);
            setOpen(false);
          }}
        />
      }
    >
      <Tooltip title={modeLabel} mouseEnterDelay={0.4}>
        <button
          className={cn(
            SECONDARY_BTN_CLASS,
            conversationMode !== "craft" && SECONDARY_BTN_MODEL_ACTIVE_CLASS,
          )}
          type="button"
          aria-label={`${t("chat.conversationMode.picker")}: ${modeLabel}`}
          data-testid="conversation-mode-picker"
        >
          <ModeGlyph mode={conversationMode} />
        </button>
      </Tooltip>
    </Popover>
  );
}
