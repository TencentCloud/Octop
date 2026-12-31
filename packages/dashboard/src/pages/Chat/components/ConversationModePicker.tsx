import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Hammer,
  ListTodo,
  MessageCircleQuestion,
  type LucideIcon,
} from "lucide-react";
import { Popover, Tooltip, cn } from "@octop/ui";
import type { ConversationMode } from "../utils/conversationMode";

const SECONDARY_BTN_CLASS =
  "relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[7px] border border-transparent bg-transparent text-muted-foreground transition-[color,background,box-shadow] duration-150 hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";
const SECONDARY_BTN_MODEL_ACTIVE_CLASS =
  "text-(--primary)! bg-primary/10! ring-1 ring-inset ring-primary/35 hover:text-primary! hover:bg-(--accent)!";
const MODE_MENU_ITEM_CLASS =
  "flex w-full cursor-pointer select-none flex-col items-start gap-0.5 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] leading-[1.35] outline-none transition-colors duration-120 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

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
    <div className="flex w-[280px] max-w-[min(320px,calc(100vw-48px))] min-w-[260px] flex-col gap-0.5 p-1.5 group-[]/flyout:w-full group-[]/flyout:min-w-0 group-[]/flyout:p-0 group-[]/fullwidth:grid group-[]/fullwidth:w-full group-[]/fullwidth:max-w-none group-[]/fullwidth:min-w-0 group-[]/fullwidth:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] group-[]/fullwidth:gap-1.5 group-[]/fullwidth:p-1.5">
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
            <span className="flex items-center gap-2">
              <Icon
                size={15}
                className={cn(
                  "shrink-0 text-muted-foreground",
                  active && "text-primary",
                )}
              />
              <span
                className={cn(
                  "font-medium text-foreground",
                  active && "text-primary",
                )}
              >
                {t(`chat.conversationMode.${mode}`)}
              </span>
            </span>
            <span className="pl-[23px] text-[11.5px] leading-[1.4] text-muted-foreground">
              {t(hintKey)}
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
