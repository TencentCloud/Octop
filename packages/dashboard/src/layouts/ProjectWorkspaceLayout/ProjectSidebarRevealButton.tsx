import { useTranslation } from "react-i18next";

interface ProjectSidebarRevealButtonProps {
  expanded: boolean;
  hiddenCount: number;
  onToggle: () => void;
  testId?: string;
}

export function ProjectSidebarRevealButton({
  expanded,
  hiddenCount,
  onToggle,
  testId,
}: ProjectSidebarRevealButtonProps) {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onToggle}
      className="flex h-7 w-full cursor-pointer items-center rounded-md border-0 bg-transparent px-2 text-left text-[12px] text-muted-foreground transition-colors hover:bg-sidebar-accent/50 hover:text-foreground"
    >
      {expanded
        ? t("project.sidebar.collapseThreads", "收起")
        : t("project.sidebar.showMoreThreads", "再显示 {{count}} 个", {
            count: hiddenCount,
          })}
    </button>
  );
}
