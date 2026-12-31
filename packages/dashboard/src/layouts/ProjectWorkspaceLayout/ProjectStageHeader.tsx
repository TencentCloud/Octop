import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import { ArrowLeft, ArrowRight, PanelLeftOpen, SquarePen } from "lucide-react";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeEndPadValue,
  chromeStartPadValue,
} from "../../utils/desktopChrome";

interface ProjectStageHeaderProps {
  sidebarCollapsed: boolean;
  isMobile: boolean;
  reserveTrafficLightBand: boolean;
  rightEdgeTouchesWindow?: boolean;
  showDivider?: boolean;
  onExpandSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onNewChat?: () => void;
  leftContent?: ReactNode;
  rightContent?: ReactNode;
}

export function ProjectStageHeader({
  sidebarCollapsed,
  isMobile,
  reserveTrafficLightBand,
  rightEdgeTouchesWindow = true,
  showDivider = true,
  onExpandSidebar,
  onOpenMobileSidebar,
  onGoBack,
  onGoForward,
  onNewChat,
  leftContent,
  rightContent,
}: ProjectStageHeaderProps) {
  const { t } = useTranslation();
  const showLeadingControls = isMobile || sidebarCollapsed;

  return (
    <header
      className={cn(
        "flex h-11 shrink-0 items-center gap-2 bg-background px-3",
        showDivider && "border-b border-border/40 dark:border-white/6",
        !isMobile && DESKTOP_DRAG_REGION_CLASS,
      )}
      style={{
        paddingInlineStart:
          !isMobile && reserveTrafficLightBand && sidebarCollapsed
            ? chromeStartPadValue(12)
            : undefined,
        paddingInlineEnd:
          !isMobile && rightEdgeTouchesWindow
            ? chromeEndPadValue(12)
            : undefined,
      }}
    >
      <TooltipProvider delay={200}>
        {showLeadingControls && (
          <div
            className={cn(
              "flex shrink-0 items-center gap-0.5",
              !isMobile && DESKTOP_NO_DRAG_CLASS,
            )}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={isMobile ? onOpenMobileSidebar : onExpandSidebar}
                    aria-label={t("layout.expandNav", "展开侧栏")}
                    className="size-7 rounded-md text-muted-foreground hover:text-foreground"
                  >
                    <PanelLeftOpen className="size-4" />
                  </Button>
                }
              />
              <TooltipContent side="bottom">
                {t("layout.expandNav", "展开侧栏")}
              </TooltipContent>
            </Tooltip>

            {!isMobile && onGoBack && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onGoBack}
                      aria-label={t("project.sidebar.back", "后退")}
                      className="size-7 rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <ArrowLeft className="size-3.5" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">
                  {t("project.sidebar.back", "后退")}
                </TooltipContent>
              </Tooltip>
            )}

            {!isMobile && onGoForward && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onGoForward}
                      aria-label={t("project.sidebar.forward", "前进")}
                      className="size-7 rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <ArrowRight className="size-3.5" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">
                  {t("project.sidebar.forward", "前进")}
                </TooltipContent>
              </Tooltip>
            )}

            {!isMobile && onNewChat && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={onNewChat}
                      aria-label={t("project.sidebar.newTask", "新建对话")}
                      className="size-7 rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <SquarePen className="size-3.5" />
                    </Button>
                  }
                />
                <TooltipContent side="bottom">
                  {t("project.sidebar.newTask", "新建对话")}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        )}

        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2",
            !isMobile && DESKTOP_NO_DRAG_CLASS,
          )}
        >
          {leftContent}
        </div>

        {rightContent && (
          <div
            className={cn(
              "ml-auto flex shrink-0 items-center gap-1",
              !isMobile && DESKTOP_NO_DRAG_CLASS,
            )}
          >
            {rightContent}
          </div>
        )}
      </TooltipProvider>
    </header>
  );
}
