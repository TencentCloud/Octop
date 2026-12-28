import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from "@octop/ui";
import { Check, ChevronDown, Sparkles, UserX, X } from "lucide-react";
import type { OctopAgent } from "../../../context/AgentContext";
import { resolveExpertPortability } from "../../../api/modules/workspaces";

export interface ProjectExpertPickerProps {
  agents: OctopAgent[];
  selectedExpertId: string | null;
  disabled?: boolean;
  onSelectExpert: (expertId: string | null) => void;
}

export default function ProjectExpertPicker({
  agents,
  selectedExpertId,
  disabled = false,
  onSelectExpert,
}: ProjectExpertPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const options = useMemo(
    () =>
      agents
        .filter((a) => !a.kind || a.kind === "expert" || a.kind === "managed")
        .map((agent) => ({
          agent,
          portability: resolveExpertPortability(agent),
        })),
    [agents],
  );

  const selected = useMemo(
    () => options.find((o) => o.agent.agent_id === selectedExpertId) ?? null,
    [options, selectedExpertId],
  );

  return (
    <div className="inline-flex max-w-[260px] items-center gap-0.5 rounded-full border border-border/60 bg-muted/50 px-1 py-0.5">
      {selected && !disabled && (
        <button
          type="button"
          onClick={() => onSelectExpert(null)}
          aria-label={t("project.expertPicker.clear", "解除关联专家")}
          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground hover:bg-background hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              data-testid="project-expert-picker-trigger"
              className="h-6 max-w-56 gap-1.5 rounded-full border-0 bg-transparent px-2 text-xs font-normal text-foreground hover:bg-background/70"
            >
              {selected ? (
                <Sparkles className="size-3.5 shrink-0 text-primary" />
              ) : (
                <UserX className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate">
                {selected
                  ? selected.agent.name
                  : t("project.expertPicker.none", "无专家")}
              </span>
              <ChevronDown className="ml-0.5 size-3 shrink-0 opacity-60" />
            </Button>
          }
        />

        <PopoverContent align="start" side="top" className="w-72 p-1.5">
          <button
            type="button"
            onClick={() => {
              onSelectExpert(null);
              setOpen(false);
            }}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs hover:bg-accent",
              selectedExpertId === null && "bg-accent/70 font-medium",
            )}
          >
            <UserX className="size-3.5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate">
                {t("project.expertPicker.noneOption", "无专家（纯净项目对话）")}
              </div>
              <div className="truncate text-[10px] text-muted-foreground">
                {t(
                  "project.expertPicker.noneDesc",
                  "直接以项目工作区与 AGENTS.md 运行",
                )}
              </div>
            </div>
            {selectedExpertId === null && (
              <Check className="size-3.5 shrink-0 text-primary" />
            )}
          </button>

          {options.length > 0 && (
            <div className="my-1 border-t border-border/60" />
          )}

          <div className="max-h-56 space-y-0.5 overflow-y-auto">
            {options.map(({ agent, portability }) => {
              const supported = portability.supports_project_overlay;
              const isSelected = selectedExpertId === agent.agent_id;
              return (
                <button
                  key={agent.agent_id}
                  type="button"
                  disabled={!supported}
                  onClick={() => {
                    onSelectExpert(agent.agent_id);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs",
                    supported
                      ? "cursor-pointer hover:bg-accent"
                      : "cursor-not-allowed opacity-50",
                    isSelected && "bg-accent/70 font-medium",
                  )}
                >
                  <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{agent.name}</div>
                    {!supported && (
                      <div className="truncate text-[10px] text-muted-foreground">
                        {t(
                          "project.expertPicker.mentionOnly",
                          "外部/专属环境专家，仅支持 @ 提及",
                        )}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="size-3.5 shrink-0 text-primary" />
                  )}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
