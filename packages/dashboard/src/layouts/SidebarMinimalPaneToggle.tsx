import { ArrowLeftRight, Sparkles } from "lucide-react";
import { Tooltip } from "@/ui";
import { useTranslation } from "react-i18next";
import { Button as UiButton } from "@octop/ui";
import { useLayoutMode } from "../context/LayoutModeContext";
import type { MinimalNavPane } from "./layoutModeStorage";

export default function SidebarMinimalPaneToggle({
  settingsLabel,
  minimalPane,
  collapsed,
  onSelect,
}: {
  /** Name of the first navigation group. */
  settingsLabel: string;
  minimalPane: MinimalNavPane;
  /** Icon-only control when the rail is collapsed (desktop). */
  collapsed: boolean;
  onSelect: (pane: MinimalNavPane, opts?: { expand?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const { setMinimalNewUiPreview } = useLayoutMode();
  const nextPane: MinimalNavPane =
    minimalPane === "records" ? "settings" : "records";
  const nextLabel =
    nextPane === "settings" ? settingsLabel : t("nav.paneRecords");

  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-0.5 pt-1 pb-2">
        <Tooltip title={nextLabel} placement="right">
          <button
            type="button"
            className="flex size-9 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-sidebar-accent hover:text-foreground"
            onClick={() => onSelect(nextPane, { expand: true })}
            aria-label={nextLabel}
          >
            <ArrowLeftRight size={16} strokeWidth={1.8} />
          </button>
        </Tooltip>
      </div>
    );
  }

  return (
    <div className="mx-2 mt-1 mb-0.5 box-border flex items-center justify-between gap-1.5 px-2 pt-1.5 pb-1">
      <span className="min-w-0 flex-1 text-xs leading-[1.3] font-medium tracking-normal text-muted-foreground normal-case">
        {minimalPane === "records" ? t("nav.paneRecords") : settingsLabel}
      </span>
      <div className="flex items-center gap-1">
        <Tooltip
          title={t(
            "account.minimalNewUiPreviewHint",
            "预览新版项目制工作区 UI",
          )}
          placement="top"
        >
          <UiButton
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setMinimalNewUiPreview(true)}
            className="h-6 gap-1 rounded-md px-2 text-[11px] font-medium shadow-none"
          >
            <Sparkles className="size-3" />
            {t("account.minimalNewUiPreviewShort", "新 UI")}
          </UiButton>
        </Tooltip>
        <Tooltip title={nextLabel} placement="top">
          <button
            type="button"
            className="mr-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground opacity-45 transition-all duration-150 hover:bg-foreground/6 hover:text-foreground/80 hover:opacity-85"
            onClick={() => onSelect(nextPane)}
            aria-label={nextLabel}
          >
            <ArrowLeftRight size={14} strokeWidth={1.8} aria-hidden />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
