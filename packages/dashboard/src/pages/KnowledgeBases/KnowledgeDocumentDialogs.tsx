import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import { Button, Input, Modal, Spin, Tree, Typography } from "@octop/ui";
import { Eye } from "lucide-react";
import { isImeComposing } from "@/utils/ime";
import {
  knowledgeBasename,
  knowledgeFileNameParts,
  knowledgeMoveKey,
} from "./knowledgeFolder";
import TextDocumentEditorModal from "./TextDocumentEditorModal";
import {
  type MoveTreeNode,
  CENTERED_CLASS,
  SETTINGS_HINT_CLASS,
} from "./knowledgeBasesShared";

export function KnowledgeDocumentDialogs({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    addWebPage,
    createFolder,
    folderModalOpen,
    folderName,
    moveDestination,
    moveEntry,
    moveExpandedKeys,
    moveLoading,
    moveTarget,
    moveTreeData,
    moving,
    renameEntry,
    renameModalOpen,
    renameName,
    renameTarget,
    saveTextDocument,
    setFolderModalOpen,
    setFolderName,
    setMoveDestination,
    setMoveTarget,
    setRenameModalOpen,
    setRenameName,
    setTextEditorOpen,
    setWebModalOpen,
    setWebPreview,
    setWebUrl,
    t,
    textEditorContent,
    textEditorFormat,
    textEditorLoading,
    textEditorMode,
    textEditorName,
    textEditorOpen,
    textEditorSaving,
    webAction,
    webModalOpen,
    webPreview,
    webUrl,
  } = kbPage;
  return (
    <>
      <Modal
        title={t("knowledgeBases.addWebPage")}
        open={webModalOpen}
        onCancel={() => !webAction && setWebModalOpen(false)}
        closable={!webAction}
        cancelButtonProps={{ disabled: !!webAction }}
        onOk={() => void addWebPage()}
        okText={t("knowledgeBases.addWebPageOk")}
        cancelText={t("common.cancel")}
        okButtonProps={{
          loading: webAction === "add",
          disabled: !webUrl.trim() || !!webAction,
        }}
        destroyOnHidden
      >
        <Input
          value={webUrl}
          disabled={!!webAction}
          maxLength={2048}
          aria-label={t("knowledgeBases.webPageUrl")}
          onChange={(event) => {
            setWebPreview(null);
            setWebUrl(event.target.value);
          }}
          placeholder="https://example.com/docs/page"
          inputMode="url"
          autoFocus
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void addWebPage();
          }}
        />
        <p className={SETTINGS_HINT_CLASS}>
          {t("knowledgeBases.addWebPageHint")}
        </p>
        <Button
          icon={<Eye size={14} />}
          onClick={() => void addWebPage("preview")}
          loading={webAction === "preview"}
          disabled={!!webAction || !webUrl.trim()}
        >
          {t("knowledgeBases.previewWebPage")}
        </Button>
        {webPreview ? (
          <div aria-live="polite">
            <Typography.Paragraph strong ellipsis={{ tooltip: true }}>
              {webPreview.filename}
            </Typography.Paragraph>
            <pre className="m-0 max-h-[32vh] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-3 text-xs leading-[1.6] text-foreground">
              {webPreview.excerpt}
            </pre>
          </div>
        ) : null}
      </Modal>

      <Modal
        title={t("knowledgeBases.createFolder")}
        open={folderModalOpen}
        onCancel={() => setFolderModalOpen(false)}
        onOk={() => void createFolder()}
        okText={t("common.create")}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <Input
          value={folderName}
          onChange={(event) => setFolderName(event.target.value)}
          placeholder={t("knowledgeBases.folderNamePlaceholder")}
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void createFolder();
          }}
        />
      </Modal>

      <Modal
        title={t(
          renameTarget && !renameTarget.is_dir
            ? "knowledgeBases.renameFile"
            : "knowledgeBases.renameFolder",
        )}
        open={renameModalOpen}
        onCancel={() => setRenameModalOpen(false)}
        onOk={() => void renameEntry()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <Input
          autoFocus
          value={renameName}
          addonAfter={
            renameTarget && !renameTarget.is_dir
              ? knowledgeFileNameParts(
                  renameTarget.path || renameTarget.filename,
                ).suffix || undefined
              : undefined
          }
          onChange={(event) => setRenameName(event.target.value)}
          placeholder={t(
            renameTarget && !renameTarget.is_dir
              ? "knowledgeBases.filenamePlaceholder"
              : "knowledgeBases.folderNamePlaceholder",
          )}
          onPressEnter={(event) => {
            if (!isImeComposing(event)) void renameEntry();
          }}
        />
      </Modal>

      <Modal
        title={t("knowledgeBases.moveTitle", {
          name: moveTarget
            ? knowledgeBasename(moveTarget.path || moveTarget.filename)
            : "",
        })}
        open={moveTarget !== null}
        onCancel={() => setMoveTarget(null)}
        onOk={() => void moveEntry()}
        okText={t("knowledgeBases.moveConfirm")}
        okButtonProps={{ disabled: moveDestination === null }}
        confirmLoading={moving}
        cancelText={t("common.cancel")}
        destroyOnHidden
      >
        <p className="m-0 mb-2 text-[13px] text-muted-foreground">
          {t("knowledgeBases.moveHint")}
        </p>
        <div className="max-h-90 overflow-auto rounded-lg border border-border p-1.5">
          {moveLoading ? (
            <div className={CENTERED_CLASS}>
              <Spin />
            </div>
          ) : (
            <Tree
              blockNode
              defaultExpandedKeys={moveExpandedKeys}
              treeData={moveTreeData}
              selectedKeys={
                moveDestination === null
                  ? []
                  : [
                      knowledgeMoveKey(
                        moveDestination.kbId,
                        moveDestination.path,
                      ),
                    ]
              }
              onSelect={(_keys, info) => {
                const node = info.node as MoveTreeNode;
                setMoveDestination(
                  info.selected ? { kbId: node.kbId, path: node.path } : null,
                );
              }}
            />
          )}
        </div>
      </Modal>

      <TextDocumentEditorModal
        open={textEditorOpen}
        mode={textEditorMode}
        loading={textEditorLoading}
        saving={textEditorSaving}
        initialName={textEditorName}
        initialFormat={textEditorFormat}
        initialContent={textEditorContent}
        onCancel={() => setTextEditorOpen(false)}
        onSubmit={saveTextDocument}
      />
    </>
  );
}
