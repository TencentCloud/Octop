import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";

import {
  Pencil,
  Save,
  ArrowDownToLine,
  RefreshCw,
  FileX,
  Eye,
  Code2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { probeAuthResource, request, requestBlob } from "@/api/request";
import { isNotFoundApiError } from "@/utils/apiError";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import FileViewer from "../../Agent/Workspace/components/FileViewer";
import { getDocKind } from "../../Agent/Workspace/utils/docKind";
import { isProbablyText } from "../../Agent/Workspace/utils/fileKind";
import { getMediaKind } from "../../Agent/Workspace/utils/mediaKind";
import { getModelKind } from "../../Agent/Workspace/utils/modelKind";
import {
  getPreviewKind,
  previewNeedsFillLayout,
  defaultPreviewMode,
} from "../../Agent/Workspace/components/FilePreview";
import {
  agentIdFromWorkspacePath,
  canonicalizeDockFilePath,
  dockFileBasename,
  isHostAbsolutePath,
  normalizeDockFilePath,
  toWorkspaceApiPath,
} from "../utils/dockFilePath";

const FILE_MODAL_ICON_BTN_CLASS =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 leading-none text-muted-foreground hover:not-disabled:bg-muted hover:not-disabled:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45";

interface FilePanelContentProps {
  agentId: string;
  /** Single workspace file path for this tab. */
  filePath: string;
  /** Lift toolbar actions into the shared dock shell (active tab only). */
  onActionsChange?: (actions: ReactNode | null) => void;
}

/**
 * Shared file viewer/editor body used by a dock file tab (write/edit/send
 * tool results and preview/download cards).
 */
export default function FilePanelContent({
  agentId,
  filePath,
  onActionsChange,
}: FilePanelContentProps) {
  const { t } = useTranslation();
  const resolvedPath = normalizeDockFilePath(filePath);
  const effectiveAgentId = useMemo(
    () => agentIdFromWorkspacePath(resolvedPath) || agentId,
    [resolvedPath, agentId],
  );
  const [content, setContent] = useState<string>("");
  const [editMode, setEditMode] = useState(false);
  const [previewMode, setPreviewMode] = useState(true);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileMissing, setFileMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const docKind = resolvedPath ? getDocKind(resolvedPath) : null;
  const mediaKind = resolvedPath ? getMediaKind(resolvedPath) : null;
  const modelKind = resolvedPath ? getModelKind(resolvedPath) : null;
  const previewKind = resolvedPath ? getPreviewKind(resolvedPath) : null;
  const isText = resolvedPath ? isProbablyText(resolvedPath) : false;
  const showEditButton = isText && !fileMissing;
  const showPreviewToggle =
    isText &&
    previewKind !== null &&
    !editMode &&
    content !== "" &&
    !fileMissing;

  const apiFilePath = useMemo(
    () => toWorkspaceApiPath(resolvedPath),
    [resolvedPath],
  );

  // Writes must be workspace-relative. Agent-home and ``/workspace`` paths
  // collapse; a host path outside the workspace stays absolute and is not saved.
  const saveFilePath = useMemo(() => {
    const canonical = canonicalizeDockFilePath(resolvedPath, effectiveAgentId);
    if (!canonical || isHostAbsolutePath(canonical)) return "";
    return canonical;
  }, [resolvedPath, effectiveAgentId]);

  useEffect(() => {
    if (!resolvedPath || !effectiveAgentId) return;
    setEditMode(false);
    setPreviewMode(defaultPreviewMode(resolvedPath));
    setContent("");
    setFileMissing(false);

    let cancelled = false;
    setFileLoading(true);

    const finishOk = () => {
      if (!cancelled) {
        setFileMissing(false);
        setFileLoading(false);
      }
    };
    const finishError = (err: unknown) => {
      if (cancelled) return;
      setFileLoading(false);
      if (isNotFoundApiError(err)) {
        setFileMissing(true);
        return;
      }
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.readFailed", "读取失败"),
      );
    };

    // Text: load content. Unknown/binary: light existence probe (no body buffer).
    // Media/doc: viewers fetch themselves and surface 404 locally.
    if (isText) {
      request<{ content: string }>(
        `/agents/${effectiveAgentId}/workspace/file?path=${encodeURIComponent(apiFilePath)}`,
      )
        .then((r) => {
          if (!cancelled) {
            setContent(r.content);
            finishOk();
          }
        })
        .catch(finishError);
    } else if (mediaKind || docKind || modelKind) {
      finishOk();
    } else {
      probeAuthResource(
        `/agents/${effectiveAgentId}/workspace/download?path=${encodeURIComponent(apiFilePath)}`,
      )
        .then(() => finishOk())
        .catch(finishError);
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    resolvedPath,
    apiFilePath,
    effectiveAgentId,
    isText,
    mediaKind,
    docKind,
    modelKind,
    refreshToken,
  ]);

  const refresh = useCallback(() => {
    setEditMode(false);
    setRefreshToken((n) => n + 1);
  }, []);

  const save = useCallback(async () => {
    if (!resolvedPath || !saveFilePath) {
      message.error(t("workspace.saveFailed", "保存失败"));
      return;
    }
    setSaving(true);
    try {
      await request(
        `/agents/${effectiveAgentId}/workspace/file?path=${encodeURIComponent(
          saveFilePath,
        )}&from_workspace=true`,
        {
          method: "PUT",
          body: JSON.stringify({ content }),
        },
      );
      message.success(t("workspace.saved", "已保存"));
      setEditMode(false);
    } catch (err: unknown) {
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.saveFailed", "保存失败"),
      );
    } finally {
      setSaving(false);
    }
  }, [effectiveAgentId, content, resolvedPath, saveFilePath, t]);

  const download = useCallback(async () => {
    if (!resolvedPath) return;
    try {
      const blob = await requestBlob(
        `/agents/${effectiveAgentId}/workspace/download?path=${encodeURIComponent(apiFilePath)}`,
      );
      await saveBlobAsFile(blob, dockFileBasename(resolvedPath) || "download");
    } catch (err: unknown) {
      if (isNotFoundApiError(err)) {
        setFileMissing(true);
        message.warning(
          t(
            "chat.dockFileMaybeDeleted",
            "该文件可能为处理过程中的临时文件，当前已经被删除。",
          ),
        );
        return;
      }
      message.error(
        (err instanceof Error ? err.message : String(err)) ||
          t("workspace.downloadFailed", "下载失败"),
      );
    }
  }, [effectiveAgentId, apiFilePath, resolvedPath, t]);

  const bodyFill =
    !fileMissing &&
    (editMode ||
      docKind !== null ||
      modelKind !== null ||
      (previewMode && previewNeedsFillLayout(previewKind)));

  useLayoutEffect(() => {
    if (!onActionsChange) return;

    const actions = (
      <>
        {showPreviewToggle && (
          <Tooltip
            title={
              previewMode ? t("workspace.source", "源码") : t("common.preview")
            }
          >
            <button
              type="button"
              className={cn(
                FILE_MODAL_ICON_BTN_CLASS,
                previewMode && "bg-muted text-foreground",
              )}
              onClick={() => setPreviewMode((v) => !v)}
              aria-label={
                previewMode
                  ? t("workspace.source", "源码")
                  : t("common.preview")
              }
            >
              {previewMode ? (
                <Code2 size={16} strokeWidth={2} />
              ) : (
                <Eye size={16} strokeWidth={2} />
              )}
            </button>
          </Tooltip>
        )}
        <Tooltip title={t("common.refresh")}>
          <button
            type="button"
            className={FILE_MODAL_ICON_BTN_CLASS}
            onClick={refresh}
            disabled={!resolvedPath || fileLoading}
            aria-label={t("common.refresh")}
          >
            <RefreshCw size={16} strokeWidth={2} />
          </button>
        </Tooltip>
        <Tooltip title={t("common.download")}>
          <button
            type="button"
            className={FILE_MODAL_ICON_BTN_CLASS}
            onClick={() => void download()}
            disabled={fileMissing}
            aria-label={t("common.download")}
          >
            <ArrowDownToLine size={16} strokeWidth={2} />
          </button>
        </Tooltip>
        {showEditButton &&
          (editMode ? (
            <>
              <Tooltip title={t("common.preview")}>
                <button
                  type="button"
                  className={FILE_MODAL_ICON_BTN_CLASS}
                  onClick={() => {
                    setEditMode(false);
                    setPreviewMode(defaultPreviewMode(resolvedPath));
                  }}
                  aria-label={t("common.preview")}
                >
                  <Eye size={16} strokeWidth={2} />
                </button>
              </Tooltip>
              <Tooltip title={t("common.save")}>
                <button
                  type="button"
                  className={cn(
                    FILE_MODAL_ICON_BTN_CLASS,
                    "text-primary hover:not-disabled:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] hover:not-disabled:text-primary",
                  )}
                  onClick={() => void save()}
                  disabled={saving || !saveFilePath}
                  aria-label={t("common.save")}
                >
                  <Save size={16} strokeWidth={2} />
                </button>
              </Tooltip>
            </>
          ) : (
            <Tooltip title={t("common.edit")}>
              <button
                type="button"
                className={FILE_MODAL_ICON_BTN_CLASS}
                onClick={() => {
                  setPreviewMode(false);
                  setEditMode(true);
                }}
                aria-label={t("common.edit")}
              >
                <Pencil size={16} strokeWidth={2} />
              </button>
            </Tooltip>
          ))}
      </>
    );

    onActionsChange(actions);
  }, [
    onActionsChange,
    resolvedPath,
    showPreviewToggle,
    previewMode,
    refresh,
    download,
    save,
    saveFilePath,
    fileLoading,
    fileMissing,
    showEditButton,
    editMode,
    saving,
    t,
  ]);

  useEffect(() => {
    return () => {
      onActionsChange?.(null);
    };
  }, [onActionsChange]);

  // Keep host-absolute tool paths for API I/O (virtual root_dir failback).
  // Only collapse relative / already-canonical keys for the viewer.
  const viewerPath = useMemo(() => {
    const n = normalizeDockFilePath(resolvedPath);
    if (isHostAbsolutePath(n)) return n;
    return (
      canonicalizeDockFilePath(resolvedPath, effectiveAgentId) || resolvedPath
    );
  }, [resolvedPath, effectiveAgentId]);

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      <div
        className={cn(
          "flex-1 min-h-0 overflow-auto bg-background px-4 py-3 text-foreground",
          bodyFill && "flex flex-col overflow-hidden p-0",
        )}
      >
        {fileMissing ? (
          <div
            className="flex flex-1 min-h-45 flex-col items-center justify-center gap-2 px-4 py-8 text-center"
            role="status"
          >
            <FileX
              size={40}
              strokeWidth={1.5}
              className="mb-1 text-muted-foreground"
              aria-hidden
            />
            <p className="m-0 max-w-90 text-[14px] leading-[1.55] font-medium text-muted-foreground">
              {t(
                "chat.dockFileMaybeDeleted",
                "该文件可能为处理过程中的临时文件，当前已经被删除。",
              )}
            </p>
          </div>
        ) : (
          viewerPath && (
            <FileViewer
              agentId={effectiveAgentId}
              path={viewerPath}
              fromWorkspace={false}
              editMode={editMode}
              value={content}
              onChange={setContent}
              fileLoading={fileLoading}
              previewMode={previewMode}
              refreshToken={refreshToken}
            />
          )
        )}
      </div>
    </div>
  );
}
