import { useTranslation } from "react-i18next";
import {
  Check,
  Hammer,
  ListTodo,
  MessageCircleQuestion,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@octop/ui";
import { acpSessionModeText, type AcpSessionMode } from "@/api/modules/acp";
import type { ConversationMode } from "../utils/conversationMode";
import { sessionModeIcon } from "./SessionModeMenu";

const PROJECT_MODE_LIST_CLASS = "flex w-full flex-col gap-0.5 p-1.5";

const PROJECT_MODE_ITEM_CLASS =
  "flex min-h-8 w-full cursor-pointer select-none items-center gap-2 rounded-[10px] border-0 bg-transparent px-2 py-1.5 text-left text-[13px] leading-5 text-foreground/80 outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

const PROJECT_MODE_ITEM_ACTIVE_CLASS =
  "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]";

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

export function ProjectConversationModeMenu({
  conversationMode,
  onChange,
}: {
  conversationMode: ConversationMode;
  onChange: (mode: ConversationMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={PROJECT_MODE_LIST_CLASS} data-testid="project-mode-menu">
      {MODE_OPTIONS.map(({ mode, Icon, hintKey }) => {
        const active = conversationMode === mode;
        return (
          <button
            key={mode}
            type="button"
            className={cn(
              PROJECT_MODE_ITEM_CLASS,
              active && PROJECT_MODE_ITEM_ACTIVE_CLASS,
            )}
            onClick={() => onChange(mode)}
          >
            <span
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/75 [&>svg]:size-4",
                active && "text-primary",
              )}
            >
              <Icon size={16} />
            </span>
            <span
              className={cn("shrink-0 font-normal", active && "text-primary")}
            >
              {t(`chat.conversationMode.${mode}`)}
            </span>
            <span className="min-w-0 truncate text-xs text-muted-foreground/70">
              {t(hintKey)}
            </span>
            {active ? (
              <Check size={14} className="ml-auto shrink-0 text-primary" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function ProjectSessionModeMenu({
  modes,
  modeId,
  language,
  onChange,
}: {
  modes: AcpSessionMode[];
  modeId: string;
  language: string;
  onChange: (modeId: string) => void;
}) {
  return (
    <div className={PROJECT_MODE_LIST_CLASS} data-testid="project-mode-menu">
      {modes.map((mode) => {
        const Icon = sessionModeIcon(mode.id);
        const active = modeId === mode.id;
        const hint = acpSessionModeText(mode, language, "hint");
        return (
          <button
            key={mode.id}
            type="button"
            className={cn(
              PROJECT_MODE_ITEM_CLASS,
              active && PROJECT_MODE_ITEM_ACTIVE_CLASS,
            )}
            onClick={() => onChange(mode.id)}
          >
            <span
              className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/75 [&>svg]:size-4",
                active && "text-primary",
              )}
            >
              <Icon size={16} />
            </span>
            <span
              className={cn("shrink-0 font-normal", active && "text-primary")}
            >
              {acpSessionModeText(mode, language, "name")}
            </span>
            {hint ? (
              <span className="min-w-0 truncate text-xs text-muted-foreground/70">
                {hint}
              </span>
            ) : null}
            {active ? (
              <Check size={14} className="ml-auto shrink-0 text-primary" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
