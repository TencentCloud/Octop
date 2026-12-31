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
} from "@/api/modules/acp";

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
    <div className="flex w-[280px] max-w-[min(320px,calc(100vw-48px))] min-w-[260px] flex-col gap-0.5 p-1.5 group-[]/flyout:w-full group-[]/flyout:min-w-0 group-[]/flyout:p-0 group-[]/fullwidth:grid group-[]/fullwidth:w-full group-[]/fullwidth:max-w-none group-[]/fullwidth:min-w-0 group-[]/fullwidth:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] group-[]/fullwidth:gap-1.5 group-[]/fullwidth:p-1.5">
      {modes.map((mode) => {
        const Icon = sessionModeIcon(mode.id);
        const active = modeId === mode.id;
        const hint = acpSessionModeText(mode, language, "hint");
        return (
          <button
            key={mode.id}
            type="button"
            className={cn(
              "flex w-full cursor-pointer select-none flex-col items-start gap-0.5 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] leading-[1.35] outline-none transition-colors duration-120 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              active &&
                "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
            )}
            onClick={() => onChange(mode.id)}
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
                {acpSessionModeText(mode, language, "name")}
              </span>
            </span>
            {hint ? (
              <span className="pl-[23px] text-[11.5px] leading-[1.4] text-muted-foreground">
                {hint}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
