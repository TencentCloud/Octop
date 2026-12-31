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
import { ExpertIcon } from "../../components/iconForName";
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

export function ProjectStageBotIdentity({
  name,
  iconUrl,
  iconName,
  asBreadcrumb = false,
  onClick,
  clickLabel,
}: {
  name: string;
  iconUrl?: string | null;
  iconName?: string | null;
  asBreadcrumb?: boolean;
  onClick?: () => void;
  clickLabel?: string;
}) {
  const hasPhoto = Boolean(iconUrl?.trim());
  const content = (
    <>
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center overflow-hidden",
          hasPhoto
            ? "rounded-full"
            : "rounded-md bg-muted/70 text-muted-foreground",
        )}
      >
        <ExpertIcon
          iconUrl={iconUrl}
          iconName={iconName}
          size={13}
          className={hasPhoto ? "size-full" : undefined}
        />
      </span>
      <span
        className={cn(
          "truncate text-[13px] leading-[1.3] font-medium",
          asBreadcrumb ? "max-w-45 text-muted-foreground" : "text-foreground",
          onClick && asBreadcrumb && "group-hover/bot:text-foreground",
        )}
        title={name}
      >
        {name}
      </span>
    </>
  );

  return (
    <span
      data-slot="project-stage-bot"
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 ps-1",
        asBreadcrumb && "hidden shrink-0 sm:inline-flex",
      )}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          aria-label={clickLabel || name}
          title={clickLabel || name}
          className="group/bot inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 py-0.5 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1"
        >
          {content}
        </button>
      ) : (
        content
      )}
      {asBreadcrumb && (
        <span
          aria-hidden
          className="mx-0.5 text-[13px] leading-none text-muted-foreground/45"
        >
          /
        </span>
      )}
    </span>
  );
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
        "flex h-11 shrink-0 items-center gap-2",
        isMobile ? "bg-background px-3" : "bg-transparent px-1",
        showDivider && "border-b border-border/40 dark:border-white/6",
        !isMobile && DESKTOP_DRAG_REGION_CLASS,
      )}
      style={{
        paddingInlineStart:
          !isMobile && reserveTrafficLightBand && sidebarCollapsed
            ? chromeStartPadValue(4)
            : undefined,
        paddingInlineEnd:
          !isMobile && rightEdgeTouchesWindow
            ? chromeEndPadValue(4)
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
                      <SquarePen
                        data-project-icon-keep=""
                        className="size-3.5"
                      />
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
