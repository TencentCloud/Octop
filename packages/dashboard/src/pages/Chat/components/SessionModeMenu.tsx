import {
  Hammer,
  ListTodo,
  MessageCircleQuestion,
  ShieldOff,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@octop/ui";
import {
  acpSessionModeText,
  isUnattendedSessionMode,
  type AcpSessionMode,
} from "../../../api/modules/acp";

export function sessionModeIcon(modeId: string): LucideIcon {
  const folded = modeId.toLowerCase();
  if (isUnattendedSessionMode(modeId)) {
    return ShieldOff;
  }
  if (folded.includes("plan")) return ListTodo;
  if (
    folded.includes("read-only") ||
    folded.includes("readonly") ||
    folded === "default" ||
    folded.includes("ask")
  ) {
    return MessageCircleQuestion;
  }
  return Hammer;
}

export function SessionModeMenu({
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
    <div className="flex max-w-[320px] min-w-[8rem] flex-col gap-0.5 p-1 group-[]/flyout:p-0">
      {modes.map((mode) => {
        const Icon = sessionModeIcon(mode.id);
        const active = modeId === mode.id;
        return (
          <button
            key={mode.id}
            type="button"
            className={cn(
              "relative flex w-full cursor-pointer select-none flex-col items-stretch gap-0.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent",
              active && "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => onChange(mode.id)}
          >
            <span
              className={cn(
                "flex items-center gap-2 leading-5 font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]",
                active && "text-primary",
              )}
            >
              <Icon size={16} />
              {acpSessionModeText(mode, language, "name")}
            </span>
            <span className="pl-6 text-xs leading-4 text-muted-foreground">
              {acpSessionModeText(mode, language, "hint")}
            </span>
          </button>
        );
      })}
    </div>
  );
}
