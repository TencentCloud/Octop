import { useCallback, useEffect, useState } from "react";
import type { DragEvent } from "react";
import type { TFunction } from "i18next";
import { isDesktopShell } from "@/utils/desktopBridge";
import {
  DESKTOP_FILE_DROP_EVENT,
  filesFromDesktopDrop,
  type DesktopFileDropDetail,
} from "@/utils/desktopFileDrop";
import { message as antMessage } from "@/utils/message";
import { MAX_ATTACHMENTS_PER_MESSAGE } from "../utils/attachmentRules";
import {
  collectDirectoryTree,
  dragHasFiles,
  dragHasMessageImage,
  filesFromSnapshot,
  snapshotDroppedEntries,
  type CollectedDrop,
  type MessageImageDragPayload,
} from "../utils/droppedFiles";

interface UseChatAttachmentDropParams {
  disabled: boolean;
  processFiles: (files: FileList | File[]) => Promise<void>;
  addFolderAttachment: (
    name: string,
    relativePaths: string[],
    folderPath?: string,
  ) => boolean;
  addMessageImageRef: (payload: MessageImageDragPayload) => void;
  t: TFunction;
}

export function useChatAttachmentDrop({
  disabled,
  processFiles,
  addFolderAttachment,
  addMessageImageRef,
  t,
}: UseChatAttachmentDropParams) {
  const [dragOver, setDragOver] = useState(false);
  const [messageImageDragOver, setMessageImageDragOver] = useState(false);

  const handleDragEnter = useCallback(
    (e: DragEvent) => {
      if (disabled) return;
      if (dragHasMessageImage(e.dataTransfer)) {
        e.preventDefault();
        e.stopPropagation();
        setMessageImageDragOver(true);
        return;
      }
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOver(true);
    },
    [disabled],
  );

  const handleDragLeave = useCallback((e: DragEvent<HTMLElement>) => {
    const next = e.relatedTarget;
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    setMessageImageDragOver(false);
  }, []);

  const handleDragOver = useCallback(
    (e: DragEvent) => {
      if (disabled) return;
      if (dragHasMessageImage(e.dataTransfer)) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setMessageImageDragOver(true);
        return;
      }
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setDragOver(true);
    },
    [disabled],
  );

  const handleDrop = useCallback(
    (e: DragEvent) => {
      if (disabled) return;
      const snapshot = snapshotDroppedEntries(e.dataTransfer);
      if (snapshot.messageImagePayload) {
        e.preventDefault();
        e.stopPropagation();
        setMessageImageDragOver(false);
        setDragOver(false);
        addMessageImageRef(snapshot.messageImagePayload);
        return;
      }
      if (snapshot.nonDiskItems && !snapshot.hadFileItems) {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        antMessage.warning(
          t("upload.notDiskFile", "它不是磁盘上的文件，无法添加"),
        );
        return;
      }
      if (!snapshot.hadFileItems) return;
      e.preventDefault();
      e.stopPropagation();
      setDragOver(false);
      setMessageImageDragOver(false);

      return (async () => {
        const isDesktop = isDesktopShell();

        if (snapshot.hasDirectories && isDesktop) {
          for (const dirEntry of snapshot.directoryEntries) {
            try {
              const tree = await collectDirectoryTree(dirEntry);
              addFolderAttachment(tree.name, tree.paths, dirEntry.fullPath);
            } catch {
              antMessage.error(t("upload.cannotRead", "无法读取"));
            }
          }
          const nonDirSnapshot = {
            ...snapshot,
            entries: snapshot.entries.filter((ent) => !ent.isDirectory),
          };
          const collected = await filesFromSnapshot(nonDirSnapshot);
          if (collected.files.length > 0) {
            await processFiles(collected.files);
          }
          return;
        }

        let collected: CollectedDrop;
        const ignoreDirectories = !isDesktop && snapshot.hasDirectories;
        try {
          collected = await filesFromSnapshot(snapshot, { ignoreDirectories });
        } catch {
          antMessage.error(t("upload.failed", "Upload failed"));
          return;
        }

        if (collected.skippedDirectories > 0) {
          antMessage.warning(
            t(
              "upload.webFolderDropUnsupported",
              "网页端不支持拖入文件夹，请改为添加里面的文件",
            ),
          );
          if (collected.files.length === 0) return;
        }

        if (collected.truncated) {
          antMessage.warning(
            t(
              "upload.tooMany",
              "Only the first {{max}} files can be uploaded at once",
              { max: MAX_ATTACHMENTS_PER_MESSAGE },
            ),
          );
        }
        if (collected.files.length === 0) {
          antMessage.warning(t("upload.emptyDrop", "No files to upload"));
          return;
        }
        await processFiles(collected.files);
      })();
    },
    [addFolderAttachment, addMessageImageRef, disabled, processFiles, t],
  );

  useEffect(() => {
    const onDesktopDrop = (event: Event) => {
      if (disabled) return;
      const detail = (event as CustomEvent<DesktopFileDropDetail>).detail;
      setDragOver(false);
      void (async () => {
        if (detail?.truncated) {
          antMessage.warning(
            t(
              "upload.tooMany",
              "Only the first {{max}} files can be uploaded at once",
              { max: detail.max ?? 500 },
            ),
          );
        }
        try {
          const files = await filesFromDesktopDrop(detail);
          if (files.length === 0) {
            antMessage.warning(t("upload.emptyDrop", "No files to upload"));
            return;
          }
          await processFiles(files);
        } catch {
          antMessage.error(t("upload.failed", "Upload failed"));
        }
      })();
    };
    window.addEventListener(DESKTOP_FILE_DROP_EVENT, onDesktopDrop);
    return () =>
      window.removeEventListener(DESKTOP_FILE_DROP_EVENT, onDesktopDrop);
  }, [disabled, processFiles, t]);

  return {
    dragOver,
    messageImageDragOver,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
  };
}
