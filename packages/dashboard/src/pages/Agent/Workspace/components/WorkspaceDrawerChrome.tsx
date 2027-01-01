import type { PointerEventHandler } from "react";
import { Tooltip, cn } from "@octop/ui";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { buildBreadcrumbSegments } from "./workspaceDrawerModel";

export function WorkspacePathNav({
  path,
  isDir,
  rootLabel,
  onNavigateDir,
}: {
  path: string;
  isDir: boolean;
  rootLabel: string;
  onNavigateDir: (dirPath: string) => void;
}) {
  const { t } = useTranslation();
  const segments = buildBreadcrumbSegments(path, rootLabel, isDir);

  return (
    <nav
      className="flex min-w-0 flex-1 flex-wrap items-center gap-y-0.5 font-mono text-xs"
      aria-label={t("workspace.pathBreadcrumb", "路径导航")}
    >
      {segments.map((seg, index) => {
        const isLast = index === segments.length - 1;
        const clickable = seg.isDir && !(isLast && !isDir);
        return (
          <span
            key={`${seg.path}:${index}`}
            className="inline-flex max-w-full min-w-0 items-center"
          >
            {index > 0 && (
              <span
                className="px-0.5 text-muted-foreground select-none"
                aria-hidden
              >
                /
              </span>
            )}
            {clickable ? (
              <button
                type="button"
                className="max-w-35 cursor-pointer truncate rounded border-0 bg-transparent px-1 py-0.5 [font:inherit] text-muted-foreground hover:bg-accent hover:text-primary"
                onClick={() => onNavigateDir(seg.path)}
                title={seg.label}
              >
                {seg.label}
              </button>
            ) : (
              <span
                className="max-w-50 truncate px-1 py-0.5 text-foreground"
                title={seg.label}
              >
                {seg.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export function WorkspaceSplitDivider({
  treeCollapsed,
  embedded,
  onResizeStart,
  onToggleCollapse,
}: {
  treeCollapsed: boolean;
  embedded: boolean;
  onResizeStart: PointerEventHandler<HTMLDivElement>;
  onToggleCollapse: () => void;
}) {
  const { t } = useTranslation();
  const label = treeCollapsed
    ? t("workspace.showTree", "显示目录树")
    : t("workspace.hideTree", "收起目录树");

  return (
    <div
      data-split-divider=""
      className={cn(
        "relative z-2 shrink-0 self-stretch transition-[width] duration-360 ease-(--octop-ease) motion-reduce:transition-none",
        treeCollapsed
          ? "m-0 w-0 bg-transparent"
          : embedded
            ? "-mx-0.5 w-1 bg-transparent"
            : "-mx-px w-2 bg-(--border)",
      )}
    >
      {!treeCollapsed && (
        <div
          className="absolute inset-0 z-1 cursor-col-resize after:absolute after:top-1/2 after:left-1/2 after:h-9 after:w-0.5 after:-translate-x-1/2 after:-translate-y-1/2 after:rounded-[2px] after:bg-(--border) after:opacity-55 after:transition-[opacity,background] after:duration-150 after:content-[''] hover:after:bg-(--muted-foreground) hover:after:opacity-100"
          role="separator"
          aria-orientation="vertical"
          aria-label={t("workspace.resizeTree", "调整目录宽度")}
          onPointerDown={onResizeStart}
        />
      )}
      <Tooltip title={label}>
        <button
          type="button"
          className={cn(
            "absolute top-1/2 z-3 inline-flex h-11 w-5 max-w-none -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border border-border bg-card p-0 text-muted-foreground shadow-[0_1px_4px_color-mix(in_srgb,var(--foreground)_8%,transparent)] transition-[color,border-color,background-color,box-shadow] duration-150 hover:border-border hover:bg-muted hover:text-foreground hover:shadow-[0_2px_8px_color-mix(in_srgb,var(--foreground)_12%,transparent)]",
            treeCollapsed
              ? "left-1 translate-x-0"
              : "left-1/2 -translate-x-1/2",
          )}
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={label}
        >
          <ChevronLeft
            size={14}
            strokeWidth={2}
            className={cn(
              "transition-transform duration-360 ease-(--octop-ease) motion-reduce:transition-none",
              treeCollapsed && "rotate-180",
            )}
          />
        </button>
      </Tooltip>
    </div>
  );
}
