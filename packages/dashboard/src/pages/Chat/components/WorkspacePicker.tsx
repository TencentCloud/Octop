import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Folder,
  FolderPlus,
  GitBranch,
  Lock,
  Search,
  X,
} from "lucide-react";
import type { OctopAgent } from "../../../context/AgentContext";
import {
  isAgentCompatibleWithWorkspace,
  resolveWorkspaceCapability,
  type WorkspaceRecord,
} from "../../../api/modules/workspaces";
import { computeDistinguishingSuffixes } from "../../../layouts/ProjectWorkspaceLayout/pathSuffix";

export interface WorkspacePickerProps {
  workspaces: WorkspaceRecord[];
  selectedWorkspaceId: string | null;
  activeAgent: OctopAgent | null;
  /** True once a thread exists and has bound/started turns. */
  locked?: boolean;
  onSelectWorkspace: (workspaceId: string | null) => void;
  onAddWorkspace?: () => void;
  variant?: "pill" | "inline";
}

export default function WorkspacePicker({
  workspaces,
  selectedWorkspaceId,
  activeAgent,
  locked = false,
  onSelectWorkspace,
  onAddWorkspace,
  variant = "pill",
}: WorkspacePickerProps) {
  const inline = variant === "inline";
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const capability = useMemo(
    () => (activeAgent ? resolveWorkspaceCapability(activeAgent) : null),
    [activeAgent],
  );
  const isSandboxIsolated = Boolean(
    capability &&
    (!capability.supports_host_workspace ||
      capability.mode === "sandbox_isolated"),
  );

  const suffixes = useMemo(
    () => computeDistinguishingSuffixes(workspaces.map((w) => w.path)),
    [workspaces],
  );

  const selectedWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.workspace_id === selectedWorkspaceId) ?? null,
    [selectedWorkspaceId, workspaces],
  );

  const filteredWorkspaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return workspaces;
    return workspaces.filter(
      (w) =>
        w.title.toLowerCase().includes(q) || w.path.toLowerCase().includes(q),
    );
  }, [query, workspaces]);

  if (isSandboxIsolated) {
    const hint = t(
      "project.picker.sandboxIsolatedHint",
      "该专家运行在独立环境（{{kind}}），将自动使用其自身工作目录。",
      { kind: capability?.backend_kind ?? "" },
    );
    return (
      <TooltipProvider delay={150}>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                data-testid="workspace-picker-sandbox"
                className={cn(
                  "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
                  inline
                    ? "h-6 shrink-0 rounded-md px-1.5 @max-[280px]/composer-footer:gap-0"
                    : "h-7 rounded-md border border-border/70 bg-muted/60 px-2.5",
                )}
              >
                <Lock className="size-3 shrink-0" aria-hidden />
                <span
                  className={cn(
                    inline && "truncate @max-[280px]/composer-footer:hidden",
                  )}
                >
                  {t("project.picker.sandboxIsolatedBadge", "独立环境目录")}
                </span>
              </span>
            }
          />
          <TooltipContent side="top" className="max-w-xs">
            {hint}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  if (locked) {
    const lockedLabel = selectedWorkspace
      ? selectedWorkspace.title
      : t("project.picker.noWorkspaceBound", "未关联项目");
    return (
      <span
        data-testid="workspace-picker-locked"
        title={selectedWorkspace?.path ?? lockedLabel}
        aria-label={lockedLabel}
        className={cn(
          "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
          inline
            ? "h-6 min-w-6 max-w-52 shrink rounded-md px-1.5 @max-[280px]/composer-footer:shrink-0 @max-[280px]/composer-footer:gap-0"
            : "h-7 max-w-65 rounded-md border border-border/70 bg-muted/50 px-2.5",
        )}
      >
        <Folder className="size-3.5 shrink-0" aria-hidden />
        <span
          className={cn(
            "truncate",
            inline && "@max-[280px]/composer-footer:hidden",
          )}
        >
          {lockedLabel}
        </span>
      </span>
    );
  }

  const triggerSuffix = selectedWorkspace
    ? (suffixes.get(selectedWorkspace.path) ?? "")
    : "";
  const triggerLabel = selectedWorkspace
    ? selectedWorkspace.title
    : t("project.picker.defaultDir", "选择项目");
  const triggerTitle = selectedWorkspace
    ? `${selectedWorkspace.title} (${selectedWorkspace.path})`
    : triggerLabel;

  const showClear = Boolean(selectedWorkspace) && !inline;

  return (
    <div
      className={cn(
        "inline-flex items-center gap-0.5",
        inline
          ? "min-w-0 max-w-56 shrink @max-[280px]/composer-footer:shrink-0"
          : "max-w-80 rounded-full border border-border/60 bg-muted/50 px-1 py-0.5",
      )}
    >
      {showClear && (
        <button
          type="button"
          onClick={() => onSelectWorkspace(null)}
          aria-label={t("project.picker.clearSelection", "取消选择项目")}
          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground hover:bg-background hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setQuery("");
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="workspace-picker-trigger"
              title={inline ? triggerTitle : undefined}
              aria-label={inline ? triggerLabel : undefined}
              className={cn(
                "h-6 gap-1.5 border-0 bg-transparent text-xs font-normal",
                inline
                  ? "min-w-6 max-w-full shrink rounded-md px-1.5 text-muted-foreground hover:bg-background/80 hover:text-foreground @max-[280px]/composer-footer:shrink-0 @max-[280px]/composer-footer:gap-0"
                  : "max-w-65 rounded-full px-2 text-foreground hover:bg-background/70",
              )}
            >
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span
                className={cn(
                  "truncate",
                  inline && "@max-[280px]/composer-footer:hidden",
                )}
              >
                {triggerLabel}
              </span>
              {selectedWorkspace?.is_git_repo && (
                <GitBranch
                  className={cn(
                    "size-3 shrink-0 text-muted-foreground/80",
                    inline && "@max-[360px]/composer-footer:hidden",
                  )}
                  aria-hidden
                />
              )}
              {triggerSuffix && (
                <span
                  className={cn(
                    "hidden truncate text-[11px] text-muted-foreground sm:inline",
                    inline && "@max-[440px]/composer-footer:hidden",
                  )}
                >
                  {triggerSuffix}
                </span>
              )}
              <ChevronDown
                className={cn(
                  "ml-0.5 size-3 shrink-0 opacity-60",
                  inline && "@max-[280px]/composer-footer:hidden",
                )}
              />
            </Button>
          }
        />

        <PopoverContent align="start" side="top" className="w-80 p-2">
          <div className="mb-2 flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("project.picker.searchPlaceholder", "搜索项目…")}
              className="h-6 border-0 bg-transparent p-0 text-xs shadow-none focus-visible:ring-0"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="cursor-pointer border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>

          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                onSelectWorkspace(null);
                setOpen(false);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs hover:bg-accent",
                selectedWorkspaceId === null && "bg-accent/70 font-medium",
              )}
            >
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {t("project.picker.noWorkspaceOption", "不关联项目")}
              </span>
              {selectedWorkspaceId === null && (
                <Check className="size-3.5 shrink-0 text-primary" />
              )}
            </button>

            {filteredWorkspaces.map((ws) => {
              const missing = ws.path_status === "missing_dir";
              const compat = activeAgent
                ? isAgentCompatibleWithWorkspace(activeAgent, ws.path)
                : { compatible: true, reason: null };
              const outsideRoot =
                !compat.compatible && compat.reason === "outside_root";
              const disabled = missing || outsideRoot;
              const suffix = suffixes.get(ws.path) ?? "";
              const isSelected = selectedWorkspaceId === ws.workspace_id;

              return (
                <button
                  key={ws.workspace_id}
                  type="button"
                  disabled={disabled}
                  title={
                    missing
                      ? t("project.sidebar.missingDir", "目录不存在")
                      : outsideRoot
                        ? t(
                            "project.picker.outsideRootHint",
                            "超出当前专家允许目录 ({{root}})",
                            {
                              root: capability?.allowed_root_dir ?? "",
                            },
                          )
                        : ws.path
                  }
                  onClick={() => {
                    onSelectWorkspace(ws.workspace_id);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs hover:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
                    isSelected && "bg-accent/70 font-medium",
                  )}
                >
                  {missing ? (
                    <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{ws.title}</span>
                      {suffix && (
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {suffix}
                        </span>
                      )}
                      {ws.is_git_repo && !missing && (
                        <GitBranch className="size-3 shrink-0 text-muted-foreground" />
                      )}
                    </div>
                    <div className="truncate font-mono text-[10px] text-muted-foreground">
                      {ws.path}
                    </div>
                  </div>
                  {outsideRoot && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px]">
                      {t("project.picker.outsideRootShort", "超出目录范围")}
                    </Badge>
                  )}
                  {missing && (
                    <Badge variant="outline" className="h-4 px-1 text-[10px]">
                      {t("project.sidebar.missingDir", "目录不存在")}
                    </Badge>
                  )}
                  {isSelected && !disabled && (
                    <Check className="size-3.5 shrink-0 text-primary" />
                  )}
                </button>
              );
            })}
          </div>

          {onAddWorkspace && (
            <div className="mt-2 border-t border-border/70 pt-1.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAddWorkspace();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs text-primary hover:bg-accent"
              >
                <FolderPlus className="size-3.5 shrink-0" />
                <span>{t("project.picker.addWorkspace", "添加项目…")}</span>
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
