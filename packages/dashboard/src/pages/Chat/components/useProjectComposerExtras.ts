import {
  useCallback,
  useEffect,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type RefObject,
} from "react";
import type { ChatAttachment } from "../hooks/useChat";
import { useChatColumnDrop } from "./ChatColumnDropContext";
import type { ProjectRichEditorHandle } from "./ProjectRichPromptEditor";

interface UseProjectComposerExtrasParams {
  disabled?: boolean;
  text: string;
  attachments: ChatAttachment[];
  selectedAttachmentId: string | null;
  canUndoRemove: boolean;
  mentionMenuOpen: boolean;
  slashMenuOpen: boolean;
  shellRef: RefObject<HTMLDivElement | null>;
  editorRef: RefObject<ProjectRichEditorHandle | null>;
  userHasEditedRef: MutableRefObject<boolean>;
  setComposerText: (value: string) => void;
  handleTextChangeWithCursor: (value: string, cursorOffset: number) => void;
  handleKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  handleFileSelect: () => void;
  handleDrop: (e: DragEvent) => unknown;
  removeAttachment: (indexOrId: number | string) => void;
  undoRemoveAttachment: () => boolean;
  selectLastAttachment: () => boolean;
  clearSelectedAttachment: () => void;
}

export function useProjectComposerExtras({
  disabled,
  text,
  attachments,
  selectedAttachmentId,
  canUndoRemove,
  mentionMenuOpen,
  slashMenuOpen,
  shellRef,
  editorRef,
  userHasEditedRef,
  setComposerText,
  handleTextChangeWithCursor,
  handleKeyDown,
  handleFileSelect,
  handleDrop,
  removeAttachment,
  undoRemoveAttachment,
  selectLastAttachment,
  clearSelectedAttachment,
}: UseProjectComposerExtrasParams) {
  const columnDrop = useChatColumnDrop();

  const handlePasteAsText = useCallback(
    (attachment: ChatAttachment) => {
      const content = attachment.pastedText ?? "";
      if (!content) return;
      const nextText = text ? `${text}\n${content}` : content;
      setComposerText(nextText);
      if (attachment.id) removeAttachment(attachment.id);
      requestAnimationFrame(() => editorRef.current?.focusEnd());
    },
    [editorRef, removeAttachment, setComposerText, text],
  );

  const handleTriggerMentionFile = useCallback(() => {
    const next =
      text.length === 0 || /\s$/.test(text) ? `${text}@` : `${text} @`;
    userHasEditedRef.current = true;
    handleTextChangeWithCursor(next, next.length);
    requestAnimationFrame(() => editorRef.current?.focusEnd());
  }, [editorRef, handleTextChangeWithCursor, text, userHasEditedRef]);

  const handleTriggerCommand = useCallback(() => {
    const next =
      text.trim().length === 0
        ? "/"
        : /\s$/.test(text)
          ? `${text}/`
          : `${text} /`;
    userHasEditedRef.current = true;
    handleTextChangeWithCursor(next, next.length);
    requestAnimationFrame(() => editorRef.current?.focusEnd());
  }, [editorRef, handleTextChangeWithCursor, text, userHasEditedRef]);

  const handleEditorKeyDownWithAttachments = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (
        e.key === "Backspace" &&
        text.length === 0 &&
        attachments.length > 0 &&
        !mentionMenuOpen &&
        !slashMenuOpen
      ) {
        e.preventDefault();
        if (selectedAttachmentId) {
          removeAttachment(selectedAttachmentId);
          clearSelectedAttachment();
        } else {
          selectLastAttachment();
        }
        return;
      }
      if (
        selectedAttachmentId &&
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        clearSelectedAttachment();
      }
      handleKeyDown(e);
    },
    [
      attachments.length,
      clearSelectedAttachment,
      handleKeyDown,
      mentionMenuOpen,
      removeAttachment,
      selectLastAttachment,
      selectedAttachmentId,
      slashMenuOpen,
      text.length,
    ],
  );

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === "u" && !disabled) {
          if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
            return;
          }
          e.preventDefault();
          handleFileSelect();
          return;
        }
        if (lower === "z" && canUndoRemove) {
          const shell = shellRef.current;
          const active = document.activeElement;
          const inRail = Boolean(
            active?.closest?.('[data-testid="project-attachment-rail"]'),
          );
          const inShell = Boolean(shell && active && shell.contains(active));
          if (inRail || (inShell && text.length === 0)) {
            const restored = undoRemoveAttachment();
            if (restored) e.preventDefault();
          }
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [
    canUndoRemove,
    disabled,
    handleFileSelect,
    shellRef,
    text.length,
    undoRemoveAttachment,
  ]);

  useEffect(() => {
    if (!columnDrop) return;
    columnDrop.setColumnDropDisabled(Boolean(disabled));
    columnDrop.setColumnDropHandler((e) => {
      void handleDrop(e);
    });
    return () => {
      columnDrop.setColumnDropHandler(null);
    };
  }, [columnDrop, disabled, handleDrop]);

  return {
    handlePasteAsText,
    handleTriggerMentionFile,
    handleTriggerCommand,
    handleEditorKeyDownWithAttachments,
  };
}
