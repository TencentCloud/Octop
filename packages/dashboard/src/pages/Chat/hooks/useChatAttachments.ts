import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { uploadFile } from "@/api/modules/upload";
import { useServerUploadLimit } from "@/hooks/useServerUploadLimit";
import { apiErrorMessage } from "@/utils/apiError";
import { message as antMessage } from "@/utils/message";
import { agentAttachmentAccessUrl } from "@/utils/toolMediaBlocks";
import {
  buildFolderTreeSummary,
  classifyClipboardPaste,
  isRasterVisionMime,
  isTextInlineCandidate,
  MAX_ATTACHMENTS_PER_MESSAGE,
  nextSequentialName,
  processImageForAttachment,
  resolveAttachmentDelivery,
  TEXT_INLINE_MAX_BYTES,
  utf8ByteLength,
} from "../utils/attachmentRules";
import { inferAttachmentKind } from "../utils/chatAttachments";
import type { MessageImageDragPayload } from "../utils/droppedFiles";
import {
  isAbortError,
  makeAttachmentId,
  readFileAsText,
  renamePastedImage,
  safeCreateObjectUrl,
  safeRevokeObjectUrl,
} from "./chatAttachmentFileHelpers";
import { useChatAttachmentDrop } from "./useChatAttachmentDrop";
import type { ChatAttachment } from "./useChat";

export interface UseChatAttachmentsOptions {
  disabled?: boolean;
  visionSupported?: boolean;
  modelLabel?: string;
  isRemoteHost?: boolean;
}

export function useChatAttachments(
  agentId: string | null | undefined,
  options?: UseChatAttachmentsOptions,
) {
  const { t } = useTranslation();
  const { maxUploadBytes, maxUploadMb } = useServerUploadLimit();
  const disabled = Boolean(options?.disabled);
  const visionSupported = options?.visionSupported ?? true;
  const modelLabel = options?.modelLabel;
  const isRemoteHost = Boolean(
    options?.isRemoteHost ?? agentId?.startsWith("bridge:"),
  );

  const [rawAttachments, setRawAttachments] = useState<ChatAttachment[]>([]);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<
    string | null
  >(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const [undoCount, setUndoCount] = useState(0);

  const attachmentsRef = useRef<ChatAttachment[]>(rawAttachments);
  useEffect(() => {
    attachmentsRef.current = rawAttachments;
  }, [rawAttachments]);

  const undoStackRef = useRef<
    Array<{ attachment: ChatAttachment; index: number }>
  >([]);
  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controllers = uploadControllersRef.current;
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
    };
  }, []);

  const attachments = useMemo<ChatAttachment[]>(
    () =>
      rawAttachments.map((att) => {
        const { deliveryMode, warningMessage } = resolveAttachmentDelivery(
          att,
          { visionSupported, agentOrModelLabel: modelLabel },
        );
        return { ...att, deliveryMode, warningMessage };
      }),
    [rawAttachments, visionSupported, modelLabel],
  );

  const uploading = useMemo(
    () => rawAttachments.some((att) => att.status === "loading"),
    [rawAttachments],
  );

  const updateAttachmentById = useCallback(
    (id: string, patch: Partial<ChatAttachment>) => {
      setRawAttachments((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const checkRemainingSlots = useCallback(
    (requestedCount: number): number => {
      const remaining = Math.max(
        0,
        MAX_ATTACHMENTS_PER_MESSAGE - attachmentsRef.current.length,
      );
      if (requestedCount > remaining) {
        antMessage.warning(
          t("upload.maxAttachments", "一条消息最多带 {{max}} 个附件", {
            max: MAX_ATTACHMENTS_PER_MESSAGE,
          }),
        );
      }
      return remaining;
    },
    [t],
  );

  const processFiles = useCallback(
    async (files: FileList | File[]) => {
      const incoming = Array.from(files);
      if (incoming.length === 0) return;

      const slots = checkRemainingSlots(incoming.length);
      if (slots <= 0) return;
      const capped = incoming.slice(0, slots);

      const fileArr = capped.filter((f) => {
        if (f.size > maxUploadBytes) {
          antMessage.error(
            t("upload.tooLarge", "File too large (max {{maxMb}}MB): {{name}}", {
              name: f.name,
              maxMb: maxUploadMb,
            }),
          );
          return false;
        }
        return true;
      });

      if (fileArr.length === 0) return;
      if (!agentId) {
        antMessage.error(t("upload.failed", "Upload failed"));
        return;
      }

      const placeholders = fileArr.map((file) => {
        const id = makeAttachmentId();
        const mime = (file.type || "").toLowerCase();
        const isRasterImg =
          mime.startsWith("image/") || isRasterVisionMime(mime);
        return { file, id, isRasterImg };
      });

      const optimisticItems: ChatAttachment[] = placeholders.map(
        ({ file, id, isRasterImg }) => ({
          id,
          url: "",
          filename: file.name,
          mediaType: file.type || "application/octet-stream",
          kind: isRasterImg ? "image" : inferAttachmentKind(file, file.type),
          size: file.size,
          status: "loading",
          sourceAgentId: agentId,
          ...(isRasterImg
            ? { localPreviewUrl: safeCreateObjectUrl(file) }
            : {}),
        }),
      );

      setRawAttachments((prev) => [...prev, ...optimisticItems]);
      setLiveAnnouncement(
        t("upload.addedAnnouncement", "已添加 {{count}} 个附件", {
          count: optimisticItems.length,
        }),
      );

      await Promise.all(
        placeholders.map(async ({ file, id, isRasterImg }) => {
          const controller = new AbortController();
          uploadControllersRef.current.set(id, controller);
          try {
            let fileToUpload = file;
            let width: number | undefined;
            let height: number | undefined;
            let resizedTo: { width: number; height: number } | undefined;
            let isAnimatedGif = false;
            let inlineContent: string | undefined;

            if (isRasterImg) {
              const processed = await processImageForAttachment(file);
              if (controller.signal.aborted) return;
              if (processed.error === "unreadable") {
                updateAttachmentById(id, {
                  status: "error",
                  errorMessage: t("upload.cannotRead", "无法读取"),
                });
                return;
              }
              if (processed.error === "too_large_after_resize") {
                updateAttachmentById(id, {
                  status: "error",
                  width: processed.width,
                  height: processed.height,
                  errorMessage: t(
                    "upload.imageTooLargeAfterResize",
                    "这张图片太大，缩小后仍无法发送",
                  ),
                });
                return;
              }
              fileToUpload = processed.file;
              width = processed.width;
              height = processed.height;
              resizedTo = processed.resizedTo;
              isAnimatedGif = processed.isAnimatedGif;
            } else if (
              isTextInlineCandidate(file.name, file.type) &&
              file.size <= TEXT_INLINE_MAX_BYTES
            ) {
              try {
                inlineContent = await readFileAsText(file);
              } catch {
                // Keep as link-only if text decoding fails.
              }
            }

            if (controller.signal.aborted) return;
            const res = await uploadFile(
              agentId,
              fileToUpload,
              controller.signal,
            );
            if (controller.signal.aborted) return;

            const workspacePath = res.path || res.workspace_path;
            const previewUrl =
              res.access_url ||
              res.url ||
              (workspacePath
                ? agentAttachmentAccessUrl(
                    agentId,
                    workspacePath,
                    res.media_type,
                  )
                : "");

            updateAttachmentById(id, {
              url: previewUrl,
              filename: res.filename || file.name,
              mediaType: res.media_type || fileToUpload.type,
              workspacePath,
              size: fileToUpload.size,
              kind: inferAttachmentKind(fileToUpload, res.media_type),
              status: "ready",
              width,
              height,
              resizedTo,
              isAnimatedGif,
              inlineContent,
              sourceAgentId: agentId,
            });
          } catch (err: unknown) {
            if (controller.signal.aborted || isAbortError(err)) return;
            updateAttachmentById(id, {
              status: "error",
              errorMessage: apiErrorMessage(
                err,
                t("upload.cannotRead", "无法读取"),
                t,
              ),
            });
          } finally {
            uploadControllersRef.current.delete(id);
          }
        }),
      );
    },
    [
      agentId,
      checkRemainingSlots,
      maxUploadBytes,
      maxUploadMb,
      t,
      updateAttachmentById,
    ],
  );

  const addPastedText = useCallback(
    (text: string) => {
      if (!text) return;
      if (checkRemainingSlots(1) <= 0) return;

      const id = makeAttachmentId();
      const lines = text.split(/\r?\n/);
      const byteSize = utf8ByteLength(text);
      const filename = nextSequentialName(attachmentsRef.current, "粘贴的文本");
      const previewLines = lines.slice(0, 3);

      if (byteSize <= TEXT_INLINE_MAX_BYTES) {
        setRawAttachments((prev) => [
          ...prev,
          {
            id,
            url: "",
            filename,
            mediaType: "text/plain",
            kind: "pasted_text",
            size: byteSize,
            lineCount: lines.length,
            previewLines,
            pastedText: text,
            status: "ready",
            sourceAgentId: agentId ?? undefined,
          },
        ]);
        setLiveAnnouncement(
          t("upload.addedAnnouncement", "已添加 {{count}} 个附件", {
            count: 1,
          }),
        );
        return;
      }

      if (!agentId) {
        antMessage.error(t("upload.failed", "Upload failed"));
        return;
      }

      setRawAttachments((prev) => [
        ...prev,
        {
          id,
          url: "",
          filename,
          mediaType: "text/plain",
          kind: "pasted_text",
          size: byteSize,
          lineCount: lines.length,
          previewLines,
          pastedText: text,
          status: "loading",
          sourceAgentId: agentId,
        },
      ]);

      const controller = new AbortController();
      uploadControllersRef.current.set(id, controller);
      const file = new File([text], `${filename}.txt`, { type: "text/plain" });
      void uploadFile(agentId, file, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          const workspacePath = res.path || res.workspace_path;
          const previewUrl =
            res.access_url ||
            res.url ||
            (workspacePath
              ? agentAttachmentAccessUrl(agentId, workspacePath, res.media_type)
              : "");
          updateAttachmentById(id, {
            url: previewUrl,
            workspacePath,
            status: "ready",
          });
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || isAbortError(err)) return;
          updateAttachmentById(id, {
            status: "error",
            errorMessage: apiErrorMessage(
              err,
              t("upload.cannotRead", "无法读取"),
              t,
            ),
          });
        })
        .finally(() => {
          uploadControllersRef.current.delete(id);
        });
    },
    [agentId, checkRemainingSlots, t, updateAttachmentById],
  );

  const addFolderAttachment = useCallback(
    (name: string, relativePaths: string[], folderPath?: string) => {
      if (isRemoteHost) {
        antMessage.warning(
          t(
            "upload.crossHostFolderBlocked",
            "这台电脑上的文件夹不能发到另一台电脑上的会话，请改为添加里面的文件。",
          ),
        );
        return false;
      }
      if (checkRemainingSlots(1) <= 0) return false;

      const folderName = (name || "folder").replace(/\/+$/, "");
      const summary = buildFolderTreeSummary(folderName, relativePaths);
      setRawAttachments((prev) => [
        ...prev,
        {
          id: makeAttachmentId(),
          url: "",
          filename: folderName,
          mediaType: "inode/directory",
          kind: "folder",
          folderPath: folderPath || folderName,
          folderSummary: summary,
          fileCount: relativePaths.length,
          status: "ready",
          sourceAgentId: agentId ?? undefined,
        },
      ]);
      setLiveAnnouncement(
        t("upload.addedAnnouncement", "已添加 {{count}} 个附件", { count: 1 }),
      );
      return true;
    },
    [agentId, checkRemainingSlots, isRemoteHost, t],
  );

  const addWorkspaceArtifact = useCallback(
    (path: string, filename: string, isDir = false) => {
      if (!agentId || checkRemainingSlots(1) <= 0) return;
      const id = makeAttachmentId();
      if (isDir) {
        setRawAttachments((prev) => [
          ...prev,
          {
            id,
            url: "",
            filename: filename || path.split("/").pop() || "folder",
            mediaType: "inode/directory",
            kind: "folder",
            workspacePath: path,
            folderPath: path,
            folderSummary: `${path}/`,
            status: "ready",
            sourceAgentId: agentId,
          },
        ]);
        return;
      }
      setRawAttachments((prev) => [
        ...prev,
        {
          id,
          url: agentAttachmentAccessUrl(agentId, path),
          filename: filename || path.split("/").pop() || path,
          workspacePath: path,
          kind: inferAttachmentKind(new File([], filename), ""),
          status: "ready",
          sourceAgentId: agentId,
        },
      ]);
      setLiveAnnouncement(
        t("upload.addedAnnouncement", "已添加 {{count}} 个附件", { count: 1 }),
      );
    },
    [agentId, checkRemainingSlots, t],
  );

  const addMessageImageRef = useCallback(
    (payload: MessageImageDragPayload) => {
      if (checkRemainingSlots(1) <= 0) return;
      const filename = payload.filename || "image.png";
      setRawAttachments((prev) => [
        ...prev,
        {
          id: makeAttachmentId(),
          url: payload.url,
          filename,
          mediaType: payload.mediaType || "image/png",
          workspacePath: payload.workspacePath,
          kind: "image",
          status: "ready",
          sourceAgentId: agentId ?? undefined,
        },
      ]);
      setLiveAnnouncement(
        t("upload.addedAnnouncement", "已添加 {{count}} 个附件", { count: 1 }),
      );
    },
    [agentId, checkRemainingSlots, t],
  );

  const handleImageSelect = useCallback(() => {
    imageInputRef.current?.click();
  }, []);
  const handleFileSelect = useCallback(() => {
    fileInputRef.current?.click();
  }, []);
  const handleFolderSelect = useCallback(() => {
    if (isRemoteHost) {
      antMessage.warning(
        t(
          "upload.crossHostFolderBlocked",
          "这台电脑上的文件夹不能发到另一台电脑上的会话，请改为添加里面的文件。",
        ),
      );
      return;
    }
    const input = folderInputRef.current;
    if (!input) return;
    input.setAttribute("webkitdirectory", "");
    input.click();
  }, [isRemoteHost, t]);

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) {
        void processFiles(e.target.files);
      }
      e.target.value = "";
    },
    [processFiles],
  );

  const handleFolderChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (files.length > 0) {
        const firstRel = (files[0] as File & { webkitRelativePath?: string })
          .webkitRelativePath;
        const rootName = firstRel
          ? firstRel.split("/")[0] || "folder"
          : "folder";
        const relPaths = files.map((file) => {
          const rel = (file as File & { webkitRelativePath?: string })
            .webkitRelativePath;
          if (!rel) return file.name;
          const idx = rel.indexOf("/");
          return idx >= 0 ? rel.slice(idx + 1) : rel;
        });
        addFolderAttachment(rootName, relPaths, rootName);
      }
      e.target.value = "";
    },
    [addFolderAttachment],
  );

  const removeAttachment = useCallback(
    (indexOrId: number | string) => {
      const current = attachmentsRef.current;
      const idx =
        typeof indexOrId === "number"
          ? indexOrId
          : current.findIndex((item) => item.id === indexOrId);
      if (idx < 0 || idx >= current.length) return;
      const target = current[idx];
      if (!target) return;

      if (target.id) {
        const ctrl = uploadControllersRef.current.get(target.id);
        if (ctrl) {
          ctrl.abort();
          uploadControllersRef.current.delete(target.id);
        }
      }
      if (target.status !== "loading") {
        undoStackRef.current.push({ attachment: { ...target }, index: idx });
        setUndoCount(undoStackRef.current.length);
      } else {
        safeRevokeObjectUrl(target.localPreviewUrl);
      }
      setRawAttachments((prev) => prev.filter((_, i) => i !== idx));
      setSelectedAttachmentId((prev) => (prev === target.id ? null : prev));
      setLiveAnnouncement(
        t("upload.removedUndoHint", "已移除 {{name}}，按 ⌘Z 撤销", {
          name: target.filename || t("upload.attachment", "附件"),
        }),
      );
    },
    [t],
  );

  const undoRemoveAttachment = useCallback((): boolean => {
    const entry = undoStackRef.current.pop();
    if (!entry) return false;
    setUndoCount(undoStackRef.current.length);
    setRawAttachments((prev) => {
      const next = [...prev];
      const insertAt = Math.max(0, Math.min(entry.index, next.length));
      next.splice(insertAt, 0, entry.attachment);
      return next;
    });
    setLiveAnnouncement(
      t("upload.restoredAnnouncement", "已恢复 {{name}}", {
        name: entry.attachment.filename || t("upload.attachment", "附件"),
      }),
    );
    return true;
  }, [t]);

  const markAttachmentUnavailable = useCallback(
    (id: string) => {
      updateAttachmentById(id, {
        status: "error",
        unavailable: true,
        errorMessage: t(
          "upload.draftCopyMissing",
          "为这份草稿保存的副本已不在，请移除后重新添加",
        ),
      });
    },
    [t, updateAttachmentById],
  );

  const selectLastAttachment = useCallback((): boolean => {
    const last = attachmentsRef.current[attachmentsRef.current.length - 1];
    if (!last?.id) return false;
    setSelectedAttachmentId(last.id);
    setLiveAnnouncement(
      t("upload.selectedForRemove", "已选中 {{name}}，再按一次退格键移除", {
        name: last.filename || t("upload.attachment", "附件"),
      }),
    );
    return true;
  }, [t]);

  const clearSelectedAttachment = useCallback(() => {
    setSelectedAttachmentId(null);
  }, []);

  const clearAttachments = useCallback(() => {
    for (const ctrl of uploadControllersRef.current.values()) ctrl.abort();
    uploadControllersRef.current.clear();
    for (const att of attachmentsRef.current) {
      safeRevokeObjectUrl(att.localPreviewUrl);
    }
    setRawAttachments([]);
    setSelectedAttachmentId(null);
    undoStackRef.current = [];
    setUndoCount(0);
  }, []);

  const restoreAttachments = useCallback((next: ChatAttachment[]) => {
    setRawAttachments(
      next.map((a) => ({
        ...a,
        id: a.id || makeAttachmentId(),
        status: a.status ?? "ready",
      })),
    );
    setSelectedAttachmentId(null);
  }, []);

  const handlePaste = useCallback(
    (e: ClipboardEvent) => {
      const result = classifyClipboardPaste(e.clipboardData);
      if (result.kind === "text") return;
      if (result.kind === "long_text") {
        e.preventDefault();
        addPastedText(result.text);
        return;
      }
      if (result.kind === "files") {
        e.preventDefault();
        void processFiles(result.files);
        return;
      }
      e.preventDefault();
      const renamed: File[] = [];
      const tempExisting = [...attachmentsRef.current];
      for (const img of result.files) {
        const nextFile = renamePastedImage(img, tempExisting);
        renamed.push(nextFile);
        tempExisting.push({ url: "", filename: nextFile.name, kind: "image" });
      }
      void processFiles(renamed);
    },
    [addPastedText, processFiles],
  );

  const drop = useChatAttachmentDrop({
    disabled,
    processFiles,
    addFolderAttachment,
    addMessageImageRef,
    t,
  });

  return {
    attachments,
    uploading,
    dragOver: drop.dragOver,
    messageImageDragOver: drop.messageImageDragOver,
    selectedAttachmentId,
    setSelectedAttachmentId,
    liveAnnouncement,
    canUndoRemove: undoCount > 0,
    imageInputRef,
    fileInputRef,
    folderInputRef,
    processFiles,
    addPastedText,
    addFolderAttachment,
    addWorkspaceArtifact,
    addMessageImageRef,
    handleImageSelect,
    handleFileSelect,
    handleFolderSelect,
    handleFileChange,
    handleFolderChange,
    removeAttachment,
    undoRemoveAttachment,
    markAttachmentUnavailable,
    selectLastAttachment,
    clearSelectedAttachment,
    clearAttachments,
    restoreAttachments,
    handlePaste,
    handleDragEnter: drop.handleDragEnter,
    handleDragLeave: drop.handleDragLeave,
    handleDragOver: drop.handleDragOver,
    handleDrop: drop.handleDrop,
  };
}
