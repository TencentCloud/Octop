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
    <div className="flex w-max max-w-[min(440px,calc(100vw-48px))] min-w-[8rem] flex-col gap-1 p-1 group-[]/flyout:p-0">
      {modes.map((mode) => {
        const Icon = sessionModeIcon(mode.id);
        const active = modeId === mode.id;
        return (
          <button
            key={mode.id}
            type="button"
            className={cn(
              "flex w-full cursor-pointer select-none items-start gap-2 rounded-[8px] border-0 bg-transparent px-2.5 py-1.5 text-left text-[13px] leading-4 outline-none transition-colors duration-[120ms] hover:bg-accent",
              active && "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)]",
            )}
            onClick={() => onChange(mode.id)}
          >
            <Icon size={16} className="mt-0.5 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className={cn(
                  "font-normal text-[color-mix(in_srgb,var(--foreground)_35%,var(--muted-foreground))]",
                  active && "text-primary",
                )}
              >
                {acpSessionModeText(mode, language, "name")}
              </span>
              <span className="text-[11px] leading-4 whitespace-normal text-muted-foreground">
                {acpSessionModeText(mode, language, "hint")}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
