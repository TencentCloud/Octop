import { Empty, Popconfirm, Spin, Tooltip, cn } from "@octop/ui";
import {
  ChevronLeft,
  FilePlus,
  Folder,
  FolderPlus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { fileTreeIcon } from "@/utils/fileTreeIcon";
import { workspaceEntryPath } from "@/utils/workspacePath";
import { WorkspacePathNav } from "./WorkspaceDrawerChrome";
import type { GitTreeBadges } from "./gitStatus";
import {
  DIR_LISTING_GRID_CLASS,
  DIR_LISTING_META_CLASS,
  MOBILE_BACK_BTN_CLASS,
  TOOLBAR_CLASS,
  TOOL_BTN_ICON_CLASS,
  TREE_FILE_ICON_CLASS,
  VIEWER_BODY_CLASS,
  VIEWER_EMPTY_CLASS,
  VIEWER_HEADER_CLASS,
  VIEWER_LOADING_CLASS,
  canCreateIn,
  canDeletePath,
  formatModified,
  formatSize,
  gitTreeBadge,
  sortFileInfos,
  type CreateKind,
  type FileInfo,
  type TreeKey,
} from "./workspaceDrawerModel";

interface WorkspaceDirListingProps {
  selected: TreeKey;
  rootLabel: string;
  isMobile: boolean;
  dirLoading: boolean;
  dirEntries: FileInfo[];
  timeZone: string;
  gitBadges: GitTreeBadges | null;
  onMobileBack: () => void;
  onNavigateDir: (dirPath: string) => void;
  onOpenCreate: (kind: CreateKind, parentPath: string) => void;
  onReload: (dirPath: string) => void;
  onDelete: (target: TreeKey) => void;
  onSelectEntry: (entry: FileInfo) => void;
}

export function WorkspaceDirListing({
  selected,
  rootLabel,
  isMobile,
  dirLoading,
  dirEntries,
  timeZone,
  gitBadges,
  onMobileBack,
  onNavigateDir,
  onOpenCreate,
  onReload,
  onDelete,
  onSelectEntry,
}: WorkspaceDirListingProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className={VIEWER_HEADER_CLASS}>
        {isMobile && (
          <button
            type="button"
            className={MOBILE_BACK_BTN_CLASS}
            onClick={onMobileBack}
            aria-label={t("common.back", "返回")}
          >
            <ChevronLeft size={18} />
          </button>
        )}
        <div className="flex min-w-0 flex-1 items-center">
          <WorkspacePathNav
            path={selected.path}
            isDir
            rootLabel={rootLabel}
            onNavigateDir={onNavigateDir}
          />
        </div>
        <div className={TOOLBAR_CLASS}>
          {canCreateIn(selected.path) && (
            <>
              <Tooltip title={t("workspace.createFile")}>
                <button
                  type="button"
                  className={TOOL_BTN_ICON_CLASS}
                  onClick={() => onOpenCreate("file", selected.path)}
                  aria-label={t("workspace.createFile")}
                >
                  <FilePlus size={16} strokeWidth={2} />
                </button>
              </Tooltip>
              <Tooltip title={t("workspace.createFolder")}>
                <button
                  type="button"
                  className={TOOL_BTN_ICON_CLASS}
                  onClick={() => onOpenCreate("folder", selected.path)}
                  aria-label={t("workspace.createFolder")}
                >
                  <FolderPlus size={16} strokeWidth={2} />
                </button>
              </Tooltip>
              <Tooltip title={t("common.refresh")}>
                <button
                  type="button"
                  className={TOOL_BTN_ICON_CLASS}
                  onClick={() => onReload(selected.path)}
                  aria-label={t("common.refresh")}
                >
                  <RefreshCw size={16} strokeWidth={2} />
                </button>
              </Tooltip>
              {canDeletePath(selected.path) && (
                <Popconfirm
                  title={t("workspace.deleteDirConfirm")}
                  onConfirm={() => onDelete(selected)}
                  okText={t("common.delete")}
                  cancelText={t("common.cancel")}
                >
                  <button
                    type="button"
                    className={TOOL_BTN_ICON_CLASS}
                    title={t("common.delete")}
                    aria-label={t("common.delete")}
                  >
                    <Trash2 size={16} strokeWidth={2} />
                  </button>
                </Popconfirm>
              )}
            </>
          )}
        </div>
      </div>
      <div className={VIEWER_BODY_CLASS}>
        {dirLoading ? (
          <div className={VIEWER_LOADING_CLASS}>
            <Spin />
          </div>
        ) : dirEntries.length === 0 ? (
          <div className={VIEWER_EMPTY_CLASS}>
            <Empty description={t("workspace.dirListingEmpty")} />
          </div>
        ) : (
          <div className="pt-0 pb-4">
            <div
              className={cn(
                DIR_LISTING_GRID_CLASS,
                "sticky top-0 z-1 border-b border-border bg-background py-1.75 text-[11px] font-medium tracking-[0.04em] text-muted-foreground uppercase",
              )}
            >
              <span>{t("workspace.dirColName")}</span>
              <span>{t("workspace.dirColType")}</span>
              <span>{t("workspace.dirColSize")}</span>
              <span>{t("workspace.dirColModified")}</span>
            </div>
            {sortFileInfos(dirEntries).map((entry) => {
              const fullPath = workspaceEntryPath(entry.path);
              const name =
                fullPath.split("/").filter(Boolean).pop() || fullPath;
              return (
                <button
                  key={fullPath}
                  type="button"
                  className={cn(
                    DIR_LISTING_GRID_CLASS,
                    "w-full cursor-pointer border-0 border-b border-border bg-transparent [font:inherit] text-inherit transition-[background] duration-150 hover:bg-accent",
                  )}
                  onClick={() => onSelectEntry(entry)}
                >
                  <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground [&>span:last-child]:truncate">
                    {entry.is_dir ? (
                      <Folder size={14} className={TREE_FILE_ICON_CLASS} />
                    ) : (
                      <span className={TREE_FILE_ICON_CLASS}>
                        {fileTreeIcon(fullPath)}
                      </span>
                    )}
                    <span>{name}</span>
                    {gitTreeBadge(
                      { path: fullPath, is_dir: !!entry.is_dir },
                      gitBadges,
                    )}
                  </span>
                  <span className={DIR_LISTING_META_CLASS}>
                    {entry.is_dir
                      ? t("workspace.dirTypeFolder")
                      : t("workspace.dirTypeFile")}
                  </span>
                  <span className={DIR_LISTING_META_CLASS}>
                    {entry.is_dir || entry.size == null
                      ? "—"
                      : formatSize(entry.size)}
                  </span>
                  <span className={DIR_LISTING_META_CLASS}>
                    {formatModified(entry.modified_at, timeZone)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
