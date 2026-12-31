import type { PreviewImage } from "@/components/ImagePreview/ImagePreviewContext";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Dispatch,
  type ForwardedRef,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import type { TFunction } from "i18next";
import { message as antMessage, Modal } from "@octop/ui";
import { isPwaDisplay, needsComposerVisualViewportFix } from "@/hooks/viewport";
import { useKeepInVisualViewport } from "@/hooks/useKeepInVisualViewport";
import type { AcpSessionMode } from "@/api/modules/acp";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { UserPreferences } from "@/api/modules/preferences";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ResolvedModel } from "@/api/types";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAttachment } from "../hooks/useChat";
import type {
  EnqueueChatItemInput,
  QueuedChatItem,
} from "../hooks/useChatMessageQueue";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import {
  consumePendingPrefillAttachments,
  onSteerRestore,
  readInputDraft,
  readInputDraftAttachments,
  writeInputDraft,
  writeInputDraftAttachments,
} from "../hooks/chatStore";
import type { SessionArtifactItem } from "./ComposerArtifactPicker";

/** Imperative handle exposed via ref for programmatic text injection. */
export interface ChatInputHandle {
  setPrefillText: (text: string) => void;
  setPrefillComposer: (text: string, attachments?: ChatAttachment[]) => void;
  focusComposer: () => void;
  addImage?: (image: PreviewImage) => void;
  getInputElement?: () => HTMLElement | null;
  getDraftText?: () => string;
}

export interface ChatInputProps {
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  onQueue?: (item: EnqueueChatItemInput) => "ok" | "empty" | "full";
  queuedItems?: QueuedChatItem[];
  onRemoveQueued?: (id: string) => void;
  onReclaimQueued?: (id: string) => QueuedChatItem | null;
  onReorderQueued?: (fromIndex: number, toIndex: number) => void;
  onSteer?: (text: string, attachments?: ChatAttachment[]) => void;
  onSteerQueued?: (id: string) => void;
  onCancel: () => void;
  onNewChat: () => void;
  onUserInput?: () => void;
  browserRecording?: boolean;
  browserReplayBusy?: boolean;
  browserLastRecordingId?: string | null;
  onStartBrowserRecording?: () => void;
  onStopBrowserRecording?: () => void;
  onReplayBrowserRecording?: () => void;
  isStreaming: boolean;
  holdSend?: boolean;
  isTeam?: boolean;
  disabled?: boolean;
  initialText?: string;
  onComposerCleared?: () => void;
  availableModels?: ResolvedModel[];
  selectedModel?: string | null;
  onModelChange?: (model: string | null) => void;
  reasoningMode?: "auto" | "enabled" | "disabled";
  reasoningEffort?: string | null;
  modelReasoning?: UserPreferences["model_reasoning"];
  onModelReasoningChange?: (
    modelReasoning: UserPreferences["model_reasoning"],
  ) => void;
  onReasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  conversationMode?: "ask" | "plan" | "craft";
  onConversationModeChange?: (mode: "ask" | "plan" | "craft") => void;
  sessionModes?: AcpSessionMode[];
  sessionMode?: string;
  onSessionModeChange?: (modeId: string) => void;
  hitlPolicy?: HitlSessionPolicy;
  onHitlPolicyChange?: (policy: HitlSessionPolicy) => void;
  lockThreadSettings?: boolean;
  availableConnectors?: {
    mcp_server_name: string;
    label: string;
    kind: string;
    avatar_icon?: string | null;
    avatar_url?: string | null;
  }[];
  selectedConnectors?: string[];
  onConnectorsChange?: (names: string[]) => void;
  availableKnowledgeBases?: KnowledgeBase[];
  selectedKnowledgeBaseIds?: string[];
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  availableSkills?: SkillSpec[];
  availableAgents?: ChatAgentOption[];
  availableExperts?: ChatAgentOption[];
  availableSubagents?: AgentSubagentSummary[];
  agentId?: string | null;
  threadId?: string | null;
  defaultModel?: string | null;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
  decisionSaved?: number;
  managed?: boolean;
  sessionArtifacts?: SessionArtifactItem[];
  isRemoteOffline?: boolean;
  placeholder?: string;
  leading?: ReactNode;
  taskDock?: ReactNode;
  attachedFooter?: ReactNode;
}

interface UseChatInputLifecycleParams {
  ref: ForwardedRef<ChatInputHandle>;
  shellRef: RefObject<HTMLDivElement | null>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  userHasEditedRef: MutableRefObject<boolean>;
  ignoreInitialTextRef: MutableRefObject<string | null>;
  prevInitialTextRef: MutableRefObject<string>;
  isMobile: boolean;
  agentId?: string | null;
  threadId?: string | null;
  initialText: string;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  attachments: ChatAttachment[];
  clearAttachments: () => void;
  restoreAttachments: (items: ChatAttachment[]) => void;
  t: TFunction;
}

export function useChatInputLifecycle({
  ref,
  shellRef,
  textareaRef,
  userHasEditedRef,
  ignoreInitialTextRef,
  prevInitialTextRef,
  isMobile,
  agentId,
  threadId,
  initialText,
  text,
  setText,
  attachments,
  clearAttachments,
  restoreAttachments,
  t,
}: UseChatInputLifecycleParams) {
  const [nativeDropActive, setNativeDropActive] = useState(false);

  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const sync = () => {
      setNativeDropActive(el.classList.contains("file-drop-target-active"));
    };
    const observer = new MutationObserver(sync);
    observer.observe(el, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, [shellRef]);

  const keepComposerInView =
    typeof window !== "undefined" &&
    !isPwaDisplay() &&
    (isMobile || needsComposerVisualViewportFix());

  useKeepInVisualViewport(shellRef, keepComposerInView);

  useImperativeHandle(
    ref,
    () => ({
      setPrefillText: (newText: string) => {
        userHasEditedRef.current = false;
        ignoreInitialTextRef.current = null;
        prevInitialTextRef.current = newText;
        setText(newText);
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      },
      setPrefillComposer: (
        newText: string,
        nextAttachments?: ChatAttachment[],
      ) => {
        userHasEditedRef.current = false;
        ignoreInitialTextRef.current = null;
        prevInitialTextRef.current = newText;
        setText(newText);
        if (nextAttachments && nextAttachments.length > 0) {
          restoreAttachments(
            nextAttachments.map((attachment) => ({ ...attachment })),
          );
        } else {
          clearAttachments();
        }
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      },
      focusComposer: () => {
        const el = textareaRef.current;
        if (!el || el.disabled) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      },
      getInputElement: () => textareaRef.current,
      getDraftText: () => text,
    }),
    [
      clearAttachments,
      ignoreInitialTextRef,
      prevInitialTextRef,
      restoreAttachments,
      setText,
      text,
      textareaRef,
      userHasEditedRef,
    ],
  );

  const prevComposerKeyRef = useRef(`${agentId ?? ""}:${threadId ?? ""}`);

  useEffect(() => {
    if (
      ignoreInitialTextRef.current !== null &&
      initialText === ignoreInitialTextRef.current
    ) {
      ignoreInitialTextRef.current = null;
      prevInitialTextRef.current = initialText;
      return;
    }
    if (ignoreInitialTextRef.current !== null) {
      ignoreInitialTextRef.current = null;
    }
    if (
      initialText &&
      initialText !== prevInitialTextRef.current &&
      !userHasEditedRef.current
    ) {
      prevInitialTextRef.current = initialText;
      setText(initialText);
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 50);
    }
  }, [
    ignoreInitialTextRef,
    initialText,
    prevInitialTextRef,
    setText,
    textareaRef,
    userHasEditedRef,
  ]);

  // Restore per-thread draft when switching conversations or remounting.
  useEffect(() => {
    const composerKey = `${agentId ?? ""}:${threadId ?? ""}`;
    if (composerKey === prevComposerKeyRef.current) return;
    prevComposerKeyRef.current = composerKey;
    userHasEditedRef.current = false;
    ignoreInitialTextRef.current = null;
    prevInitialTextRef.current = "";
    setText(readInputDraft(agentId, threadId));
    const pendingAttachments = consumePendingPrefillAttachments();
    if (pendingAttachments.length > 0) {
      restoreAttachments(pendingAttachments);
    } else {
      const savedDraftAttachments = readInputDraftAttachments(
        agentId,
        threadId,
      );
      if (savedDraftAttachments.length > 0) {
        restoreAttachments(savedDraftAttachments);
      } else {
        clearAttachments();
      }
    }
  }, [
    agentId,
    threadId,
    initialText,
    clearAttachments,
    ignoreInitialTextRef,
    prevInitialTextRef,
    restoreAttachments,
    setText,
    userHasEditedRef,
  ]);

  useEffect(() => {
    return onSteerRestore((event) => {
      if (threadId && event.sessionId && event.sessionId !== threadId) {
        return;
      }
      if (event.applyToComposer === false) {
        if (event.reason === "already_drained") {
          antMessage.info(t("chat.steer.alreadyDrained"));
        } else {
          antMessage.warning(
            t("chat.steer.rejected", {
              reason: t(`chat.steer.reasons.${event.reason}`, {
                defaultValue: event.reason,
              }),
            }),
          );
        }
        return;
      }
      const reasonLabel =
        event.reason === "withdrawn"
          ? t("chat.steer.withdrawn")
          : t("chat.steer.rejected", {
              reason: t(`chat.steer.reasons.${event.reason}`, {
                defaultValue: event.reason,
              }),
            });
      if (event.reason === "withdrawn") antMessage.success(reasonLabel);
      else antMessage.warning(reasonLabel);
      const apply = () => {
        userHasEditedRef.current = true;
        setText(event.text);
        restoreAttachments(event.attachments ?? []);
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      };
      if (text.trim() || attachments.length > 0) {
        Modal.confirm({
          title: t("chat.queue.reclaimOverwriteTitle"),
          content: t("chat.queue.reclaimOverwrite"),
          okText: t("common.confirm", "确认"),
          cancelText: t("common.cancel", "取消"),
          onOk: apply,
        });
        return;
      }
      apply();
    });
  }, [
    threadId,
    text,
    attachments,
    t,
    restoreAttachments,
    setText,
    textareaRef,
    userHasEditedRef,
  ]);

  // Persist draft while typing so leaving /chat and returning keeps content.
  useEffect(() => {
    if (!agentId) return;
    const timer = window.setTimeout(() => {
      writeInputDraft(agentId, threadId, text);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, agentId, threadId]);

  useEffect(() => {
    if (!agentId) return;
    const timer = window.setTimeout(() => {
      writeInputDraftAttachments(agentId, threadId, attachments);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [attachments, agentId, threadId]);

  return { nativeDropActive };
}
