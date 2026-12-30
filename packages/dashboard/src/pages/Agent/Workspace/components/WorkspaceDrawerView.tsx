import {
  Dropdown,
  Empty,
  Modal,
  Popconfirm,
  Segmented,
  Spin,
  Tree,
  cn,
  type TreeProps,
} from "@octop/ui";
import {
  ArrowDownToLine,
  ChevronLeft,
  Folder,
  MoreHorizontal,
  Pencil,
  Save,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import AgentNotReadyScreen from "@/components/AgentNotReadyScreen";
import { fileTreeIcon } from "@/utils/fileTreeIcon";
import { workspacesApi } from "@/api/modules/workspaces";
import FileViewer from "./FileViewer";
import { getMediaKind } from "../utils/mediaKind";
import { previewNeedsFillLayout } from "./FilePreview";
import { WorkspaceDirListing } from "./WorkspaceDirListing";
import {
  WorkspacePathNav,
  WorkspaceSplitDivider,
} from "./WorkspaceDrawerChrome";
import { WorkspaceDrawerModals } from "./WorkspaceDrawerModals";
import {
  MOBILE_BACK_BTN_CLASS,
  TOOLBAR_CLASS,
  TOOL_BTN_CLASS,
  TOOL_BTN_ICON_CLASS,
  TOOL_BTN_PRIMARY_CLASS,
  TREE_FILE_ICON_CLASS,
  TREE_NODE_NAME_CLASS,
  TREE_NODE_TITLE_CLASS,
  VIEWER_BODY_CLASS,
  VIEWER_EMPTY_CLASS,
  VIEWER_HEADER_CLASS,
  VIEWER_LOADING_CLASS,
  canCreateIn,
  canDeletePath,
  gitTreeBadge,
  isWorkspaceRoot,
  nodeKey,
  pathFromKey,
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
                    Modal.confirm({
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

  return (
    <>
      <WorkspaceDrawerModals
        archiveImportOpen={archiveImportOpen}
        archiveImportMode={archiveImportMode}
        archiveImporting={archiveImporting}
        pendingArchive={pendingArchive}
        setArchiveImportOpen={setArchiveImportOpen}
        setArchiveImportMode={setArchiveImportMode}
        setPendingArchive={setPendingArchive}
        confirmArchiveImport={confirmArchiveImport}
        createKind={createKind}
        createOpen={createOpen}
        createName={createName}
        createSaving={createSaving}
        setCreateOpen={setCreateOpen}
        setCreateName={setCreateName}
        confirmCreate={confirmCreate}
        renameOpen={renameOpen}
        renameValue={renameValue}
        renameSaving={renameSaving}
        setRenameOpen={setRenameOpen}
        setRenameValue={setRenameValue}
        confirmRename={confirmRename}
      />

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

          {!isMobile && (
            <WorkspaceSplitDivider
              treeCollapsed={treeCollapsed}
              embedded={embedded}
              onResizeStart={onResizeStart}
              onToggleCollapse={toggleTreeCollapsed}
            />
          )}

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
                <WorkspaceDirListing
                  selected={selected}
                  rootLabel={rootLabel}
                  isMobile={isMobile}
                  dirLoading={dirLoading}
                  dirEntries={dirEntries}
                  timeZone={timeZone}
                  gitBadges={gitBadges}
                  onMobileBack={() => setMobilePane("tree")}
                  onNavigateDir={(dirPath) => void navigateToDir(dirPath)}
                  onOpenCreate={openCreate}
                  onReload={(dirPath) => void loadDirEntries(dirPath)}
                  onDelete={(target) => void handleDelete(target)}
                  onSelectEntry={(entry) => void selectDirEntry(entry)}
                />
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
                      <WorkspacePathNav
                        path={selected.path}
                        isDir={false}
                        rootLabel={rootLabel}
                        onNavigateDir={(dirPath) => void navigateToDir(dirPath)}
                      />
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
                      {canDeletePath(selected.path) && (
                        <Popconfirm
                          title={t("workspace.deleteConfirm")}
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
}
