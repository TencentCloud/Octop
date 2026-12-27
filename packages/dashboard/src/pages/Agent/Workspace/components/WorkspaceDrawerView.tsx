import {
  Tree,
  Empty,
  Spin,
  Tooltip,
  Modal,
  Radio,
  Segmented,
  Dropdown,
  Popconfirm,
  Input,
  cn,
  type TreeProps,
} from "@octop/ui";
import {
  Folder,
  RefreshCw,
  Save,
  ArrowDownToLine,
  Pencil,
  Trash2,
  MoreHorizontal,
  ChevronLeft,
  FolderPlus,
  FilePlus,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { isImeComposing } from "@/utils/ime";
import AgentNotReadyScreen from "@/components/AgentNotReadyScreen";
import { fileTreeIcon } from "@/utils/fileTreeIcon";
import { workspaceEntryPath } from "@/utils/workspacePath";
import { workspacesApi } from "@/api/modules/workspaces";
import FileViewer from "./FileViewer";
import { getMediaKind } from "../utils/mediaKind";
import { previewNeedsFillLayout } from "./FilePreview";
import {
  buildBreadcrumbSegments,
  canCreateIn,
  canDeletePath,
  formatModified,
  formatSize,
  gitTreeBadge,
  isWorkspaceRoot,
  nodeKey,
  pathFromKey,
  sortFileInfos,
  DIR_LISTING_GRID_CLASS,
  DIR_LISTING_META_CLASS,
  MOBILE_BACK_BTN_CLASS,
  TOOL_BTN_CLASS,
  TOOL_BTN_ICON_CLASS,
  TOOL_BTN_PRIMARY_CLASS,
  TOOLBAR_CLASS,
  TREE_FILE_ICON_CLASS,
  TREE_NODE_NAME_CLASS,
  TREE_NODE_TITLE_CLASS,
  VIEWER_BODY_CLASS,
  VIEWER_EMPTY_CLASS,
  VIEWER_HEADER_CLASS,
  VIEWER_LOADING_CLASS,
} from "./workspaceDrawerModel";
import type { WorkspaceDrawerModel } from "./useWorkspaceDrawer";

export function WorkspaceDrawerBody({
  model,
}: {
  model: WorkspaceDrawerModel;
}) {
  const { t } = useTranslation();
  const {
    agentId,
    activeAgent,
    allowDrop,
    archiveImportMode,
    archiveImportOpen,
    archiveImporting,
    confirmArchiveImport,
    confirmCreate,
    confirmRename,
    content,
    createKind,
    createName,
    createOpen,
    createSaving,
    dirEntries,
    dirLoading,
    docKind,
    download,
    editMode,
    embedded,
    expandedKeys,
    fileActionKey,
    fileLoading,
    gitBadges,
    handleDelete,
    handleEdit,
    isMobile,
    isProjectMode,
    loadDirEntries,
    mobilePane,
    modal,
    modelKind,
    navigateToDir,
    onDrop,
    onLoadData,
    onResizeStart,
    onSelect,
    openCreate,
    openRename,
    pendingArchive,
    previewKind,
    previewMode,
    projectWorkspaceId,
    renameOpen,
    renameSaving,
    renameValue,
    rootLabel,
    save,
    saving,
    selectDirEntry,
    selected,
    selectedKey,
    setArchiveImportMode,
    setArchiveImportOpen,
    setContent,
    setCreateName,
    setCreateOpen,
    setExpandedKeys,
    setMobilePane,
    setPendingArchive,
    setPreviewMode,
    setRenameOpen,
    setRenameValue,
    showEditButton,
    showPreviewToggle,
    timeZone,
    toggleTreeCollapsed,
    treeCollapsed,
    treeData,
    treeLoading,
    treeResizing,
    treeWidth,
    workspaceReady,
  } = model;
  const renderTreeTitle: TreeProps["titleRender"] = (node) => {
    const target = pathFromKey(String(node.key));
    const fname = isWorkspaceRoot(target.path)
      ? rootLabel
      : target.path.split("/").filter(Boolean).pop() || target.path;
    const actionKey = nodeKey(target);
    const menuItems = !canCreateIn(target.path)
      ? []
      : [
          ...(target.is_dir
            ? [
                {
                  key: "new-file",
                  label: t("workspace.createFile"),
                  onClick: () => openCreate("file", target.path),
                },
                {
                  key: "new-folder",
                  label: t("workspace.createFolder"),
                  onClick: () => openCreate("folder", target.path),
                },
              ]
            : []),
          ...(canDeletePath(target.path)
            ? [
                {
                  key: "rename",
                  label: t("workspace.rename"),
                  onClick: () => openRename(target),
                },
                {
                  key: "delete",
                  label: t("common.delete"),
                  danger: true,
                  onClick: () => {
                    modal.confirm({
                      title: target.is_dir
                        ? t("workspace.deleteDirConfirm")
                        : t("workspace.deleteConfirm"),
                      okText: t("common.delete"),
                      cancelText: t("common.cancel"),
                      okButtonProps: { danger: true },
                      onOk: () => handleDelete(target),
                    });
                  },
                },
              ]
            : []),
        ];

    return (
      <span className={TREE_NODE_TITLE_CLASS}>
        {target.is_dir ? (
          <Folder size={13} className={TREE_FILE_ICON_CLASS} aria-hidden />
        ) : (
          <span className={TREE_FILE_ICON_CLASS}>
            {fileTreeIcon(target.path)}
          </span>
        )}
        <span className={TREE_NODE_NAME_CLASS}>{fname}</span>
        {gitTreeBadge(target, gitBadges)}
        {menuItems.length > 0 && (
          <Dropdown
            menu={{ items: menuItems }}
            trigger={["click"]}
            disabled={fileActionKey === actionKey}
          >
            <button
              type="button"
              className="ml-auto inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent px-0.5 py-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:text-muted-foreground focus-visible:opacity-100 max-md:opacity-100"
              aria-label={t("common.more")}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreHorizontal size={14} />
            </button>
          </Dropdown>
        )}
      </span>
    );
  };

  const renderPathNav = (path: string, isDir: boolean) => {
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
                  onClick={() => void navigateToDir(seg.path)}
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
  };

  const renderSplitDivider = () => (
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
      <Tooltip
        title={
          treeCollapsed
            ? t("workspace.showTree", "显示目录树")
            : t("workspace.hideTree", "收起目录树")
        }
      >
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
            toggleTreeCollapsed();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={
            treeCollapsed
              ? t("workspace.showTree", "显示目录树")
              : t("workspace.hideTree", "收起目录树")
          }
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

  const workspaceBody = (
    <>
      <Modal
        title={t("workspace.archiveImportTitle")}
        open={archiveImportOpen}
        onCancel={() => {
          if (!archiveImporting) {
            setArchiveImportOpen(false);
            setPendingArchive(null);
          }
        }}
        onOk={() => void confirmArchiveImport()}
        okText={t("workspace.archiveImportConfirm")}
        cancelText={t("common.cancel")}
        confirmLoading={archiveImporting}
        okButtonProps={{ danger: archiveImportMode === "replace" }}
      >
        <p>
          {t("workspace.archiveImportBody", {
            name: pendingArchive?.name ?? "",
          })}
        </p>
        <Radio.Group
          value={archiveImportMode}
          onChange={(e) => setArchiveImportMode(e.target.value)}
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
        >
          <Radio value="merge">{t("workspace.archiveModeMerge")}</Radio>
          <Radio value="replace">{t("workspace.archiveModeReplace")}</Radio>
        </Radio.Group>
      </Modal>

      <Modal
        title={
          createKind === "folder"
            ? t("workspace.createFolder")
            : t("workspace.createFile")
        }
        open={createOpen}
        onCancel={() => {
          if (!createSaving) setCreateOpen(false);
        }}
        onOk={() => void confirmCreate()}
        okText={t("common.create")}
        cancelText={t("common.cancel")}
        confirmLoading={createSaving}
      >
        <Input
          value={createName}
          onChange={(e) => setCreateName(e.target.value)}
          onPressEnter={(e) => {
            if (!isImeComposing(e)) void confirmCreate();
          }}
          placeholder={
            createKind === "folder"
              ? t("workspace.newFolderName")
              : t("workspace.newFileName")
          }
          autoFocus
        />
      </Modal>

      <Modal
        title={t("workspace.rename")}
        open={renameOpen}
        onCancel={() => {
          if (!renameSaving) setRenameOpen(false);
        }}
        onOk={() => void confirmRename()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        confirmLoading={renameSaving}
      >
        <Input
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          onPressEnter={(e) => {
            if (!isImeComposing(e)) void confirmRename();
          }}
          autoFocus
        />
      </Modal>

      {!workspaceReady ? (
        <div style={{ padding: 24 }}>
          <AgentNotReadyScreen agent={activeAgent} />
        </div>
      ) : (
        <div
          className={cn("flex min-h-0 flex-1 gap-0", isMobile && "flex-col")}
          style={{ flex: 1, minHeight: 0 }}
        >
          {(!isMobile || mobilePane === "tree") && (
            <div
              className={cn(
                "flex min-h-0 shrink-0 flex-col overflow-hidden",
                !isMobile &&
                  "min-w-0 transition-[width] duration-360 ease-(--octop-ease) motion-reduce:transition-none",
                treeResizing && "transition-none!",
                embedded && !isMobile
                  ? "rounded-none border-y-0 border-l-0 border-r border-border bg-background"
                  : "rounded-l-lg rounded-r-none border border-border bg-background",
                isMobile && "w-full flex-1 rounded-none border-x-0",
                !isMobile && treeCollapsed && "border-0",
              )}
              style={
                isMobile ? undefined : { width: treeCollapsed ? 0 : treeWidth }
              }
              aria-hidden={!isMobile && treeCollapsed ? true : undefined}
              inert={!isMobile && treeCollapsed ? true : undefined}
              data-slot="workspace-tree"
            >
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col",
                  isMobile && "w-full",
                )}
                style={isMobile ? undefined : { width: treeWidth }}
              >
                <div className="min-h-0 flex-1 overflow-auto px-2.5 py-2">
                  {treeLoading ? (
                    <div className={VIEWER_LOADING_CLASS}>
                      <Spin />
                    </div>
                  ) : (
                    <Tree
                      treeData={treeData}
                      loadData={onLoadData}
                      onSelect={(keys) => void onSelect(keys)}
                      selectedKeys={selectedKey ? [selectedKey] : []}
                      expandedKeys={expandedKeys}
                      onExpand={(keys) => setExpandedKeys(keys as string[])}
                      blockNode
                      draggable={{
                        icon: false,
                        nodeDraggable: (node) => {
                          const target = pathFromKey(String(node.key));
                          return canDeletePath(target.path);
                        },
                      }}
                      allowDrop={allowDrop}
                      onDrop={(info) => void onDrop(info)}
                      titleRender={renderTreeTitle}
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {!isMobile && renderSplitDivider()}

          {(!isMobile || mobilePane === "viewer") && (
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                embedded
                  ? "rounded-none border-0 bg-background"
                  : "rounded-r-lg rounded-l-none border border-l-0 border-border bg-background",
                !embedded &&
                  isMobile &&
                  "rounded-none border-l border-l-border",
                !embedded &&
                  !isMobile &&
                  treeCollapsed &&
                  "ml-0 rounded-lg border-l border-l-border",
              )}
            >
              {!selected ? (
                <div className={VIEWER_EMPTY_CLASS}>
                  <Empty
                    description={t(
                      "workspace.pickEntry",
                      "选择工作区或文件以查看内容",
                    )}
                  />
                </div>
              ) : selected.is_dir ? (
                <>
                  <div className={VIEWER_HEADER_CLASS}>
                    {isMobile && (
                      <button
                        type="button"
                        className={MOBILE_BACK_BTN_CLASS}
                        onClick={() => setMobilePane("tree")}
                        aria-label={t("common.back", "返回")}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    )}
                    <div className="flex min-w-0 flex-1 items-center">
                      {renderPathNav(selected.path, true)}
                    </div>
                    <div className={TOOLBAR_CLASS}>
                      {canCreateIn(selected.path) && (
                        <>
                          <Tooltip title={t("workspace.createFile")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() => openCreate("file", selected.path)}
                              aria-label={t("workspace.createFile")}
                            >
                              <FilePlus size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          <Tooltip title={t("workspace.createFolder")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() =>
                                openCreate("folder", selected.path)
                              }
                              aria-label={t("workspace.createFolder")}
                            >
                              <FolderPlus size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          <Tooltip title={t("common.refresh")}>
                            <button
                              type="button"
                              className={TOOL_BTN_ICON_CLASS}
                              onClick={() => void loadDirEntries(selected.path)}
                              aria-label={t("common.refresh")}
                            >
                              <RefreshCw size={16} strokeWidth={2} />
                            </button>
                          </Tooltip>
                          {canDeletePath(selected.path) && (
                            <Popconfirm
                              title={t("workspace.deleteDirConfirm")}
                              onConfirm={() => void handleDelete(selected)}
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
                            fullPath.split("/").filter(Boolean).pop() ||
                            fullPath;
                          return (
                            <button
                              key={fullPath}
                              type="button"
                              className={cn(
                                DIR_LISTING_GRID_CLASS,
                                "w-full cursor-pointer border-0 border-b border-border bg-transparent [font:inherit] text-inherit transition-[background] duration-150 hover:bg-accent",
                              )}
                              onClick={() => void selectDirEntry(entry)}
                            >
                              <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground [&>span:last-child]:truncate">
                                {entry.is_dir ? (
                                  <Folder
                                    size={14}
                                    className={TREE_FILE_ICON_CLASS}
                                  />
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
              ) : (
                <>
                  <div className={VIEWER_HEADER_CLASS}>
                    {isMobile && (
                      <button
                        type="button"
                        className={MOBILE_BACK_BTN_CLASS}
                        onClick={() => setMobilePane("tree")}
                        aria-label={t("common.back", "返回")}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    )}
                    <div className="flex min-w-0 flex-1 items-center">
                      {renderPathNav(selected.path, false)}
                    </div>
                    <div className={TOOLBAR_CLASS}>
                      {showPreviewToggle && (
                        <Segmented
                          size="small"
                          value={previewMode ? "preview" : "source"}
                          options={[
                            { label: t("common.preview"), value: "preview" },
                            {
                              label: t("workspace.source", "源码"),
                              value: "source",
                            },
                          ]}
                          onChange={(v) => setPreviewMode(v === "preview")}
                        />
                      )}
                      <button
                        type="button"
                        className={TOOL_BTN_ICON_CLASS}
                        onClick={() => void download()}
                        title={t("common.download")}
                        aria-label={t("common.download")}
                      >
                        <ArrowDownToLine size={16} strokeWidth={2} />
                      </button>
                      {selected && canDeletePath(selected.path) && (
                        <Popconfirm
                          title={
                            selected.is_dir
                              ? t("workspace.deleteDirConfirm")
                              : t("workspace.deleteConfirm")
                          }
                          onConfirm={() => void handleDelete(selected)}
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
                      {showEditButton &&
                        (editMode ? (
                          <button
                            type="button"
                            className={TOOL_BTN_PRIMARY_CLASS}
                            onClick={() => void save()}
                            disabled={saving}
                          >
                            <Save size={14} />
                            {saving
                              ? t("workspace.saving", "保存中…")
                              : t("common.save")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={TOOL_BTN_CLASS}
                            onClick={() => void handleEdit()}
                          >
                            <Pencil size={14} />
                            {t("common.edit")}
                          </button>
                        ))}
                    </div>
                  </div>
                  <div
                    className={VIEWER_BODY_CLASS}
                    style={
                      (showEditButton && editMode) ||
                      docKind !== null ||
                      modelKind !== null ||
                      (previewMode && previewNeedsFillLayout(previewKind))
                        ? {
                            overflow: "hidden",
                            display: "flex",
                            flexDirection: "column",
                          }
                        : undefined
                    }
                  >
                    <FileViewer
                      agentId={agentId}
                      path={selected.path}
                      fetchUrl={
                        isProjectMode && projectWorkspaceId
                          ? getMediaKind(selected.path)
                            ? workspacesApi.mediaApiPath(
                                projectWorkspaceId,
                                selected.path,
                              )
                            : `/workspaces/${encodeURIComponent(
                                projectWorkspaceId,
                              )}/download?path=${encodeURIComponent(
                                selected.path,
                              )}`
                          : undefined
                      }
                      editMode={editMode}
                      value={content}
                      onChange={setContent}
                      fileLoading={fileLoading}
                      previewMode={previewMode}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
  return workspaceBody;
}
