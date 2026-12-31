import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import { clamp } from "es-toolkit";
import { message, Modal } from "@octop/ui";
import type { TFunction } from "i18next";
import { textAssistApi } from "@/api/modules/textAssist";
import type { UserPreferences } from "@/api/modules/preferences";
import {
  estimateInlinePayloadBytes,
  MAX_INLINE_PAYLOAD_BYTES,
} from "../utils/attachmentRules";
import { stripThinkingTags } from "../utils/chatAttachments";
import { ensureExpertMentions } from "../utils/expertMention";
import {
  materializeSkillSlashes,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { writeInputDraft } from "../hooks/chatStore";
import type { ChatAttachment } from "../hooks/useChat";
import type {
  EnqueueChatItemInput,
  QueuedChatItem,
} from "../hooks/useChatMessageQueue";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import {
  buildComposerContext,
  resolveTurnModelRef,
} from "../utils/chatMessages";

export interface UseChatInputSubmitParams {
  MIN_TEXTAREA_HEIGHT: number;
  agentId?: string | null;
  attachments: ChatAttachment[];
  availableAgents: ChatAgentOption[];
  clearAttachments: () => void;
  defaultModel?: string | null;
  disabled?: boolean;
  dragOver: boolean;
  holdSend?: boolean;
  ignoreInitialTextRef: MutableRefObject<string | null>;
  initialText?: string;
  isStreaming: boolean;
  isTeam?: boolean;
  matchSlashCommand: (
    text: string,
  ) => { spec: { client_action: string } } | null | undefined;
  nativeDropActive: boolean;
  onComposerCleared?: () => void;
  onConnectorsChange?: (names: string[]) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  onModelChange?: (model: string | null) => void;
  onQueue?: (item: EnqueueChatItemInput) => "ok" | "empty" | "full";
  onReasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  onReclaimQueued?: (id: string) => QueuedChatItem | null;
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  onSteer?: (text: string, attachments?: ChatAttachment[]) => void;
  onUserInput?: () => void;
  polishing: boolean;
  prevInitialTextRef: MutableRefObject<string | undefined>;
  reasoningEffort: string | null;
  reasoningMode: "auto" | "enabled" | "disabled";
  restoreAttachments: (items: ChatAttachment[]) => void;
  runSlashCommand: (item: { spec: { client_action: string } }) => void;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  selectedModel?: string | null;
  selectedSkillSlugs: string[];
  setPolishing: Dispatch<SetStateAction<boolean>>;
  setText: Dispatch<SetStateAction<string>>;
  skillTokenRefs: SkillTokenRef[];
  t: TFunction;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  threadId?: string | null;
  userHasEditedRef: MutableRefObject<boolean>;
  modelReasoning?: UserPreferences["model_reasoning"];
  visionSupported?: boolean;
}

export function useChatInputSubmit<
  TSlashItem extends { spec: { client_action: string } },
>({
  MIN_TEXTAREA_HEIGHT,
  agentId,
  attachments,
  availableAgents,
  clearAttachments,
  defaultModel,
  disabled,
  dragOver,
  holdSend,
  ignoreInitialTextRef,
  initialText,
  isStreaming,
  isTeam,
  matchSlashCommand,
  nativeDropActive,
  onComposerCleared,
  onConnectorsChange,
  onKnowledgeBaseIdsChange,
  onModelChange,
  onQueue,
  onReasoningChange,
  onReclaimQueued,
  onSend,
  onSteer,
  onUserInput,
  polishing,
  prevInitialTextRef,
  reasoningEffort,
  reasoningMode,
  restoreAttachments,
  runSlashCommand,
  selectedConnectors,
  selectedKnowledgeBaseIds,
  selectedModel,
  selectedSkillSlugs,
  setPolishing,
  setText,
  skillTokenRefs,
  t,
  text,
  textareaRef,
  threadId,
  userHasEditedRef,
  visionSupported = true,
}: Omit<UseChatInputSubmitParams, "matchSlashCommand" | "runSlashCommand"> & {
  matchSlashCommand: (text: string) => TSlashItem | null | undefined;
  runSlashCommand: (item: TSlashItem) => void;
}) {
  const resetComposerAfterSubmit = useCallback(
    (prevHeight: number, submittedText: string) => {
      setText("");
      writeInputDraft(agentId, threadId, "");
      clearAttachments();
      userHasEditedRef.current = false;
      // Parent may re-pass the same prefill as initialText on the next render
      // (skill-card / cron keep it in a ref). Ignore that exact value once.
      ignoreInitialTextRef.current = submittedText;
      prevInitialTextRef.current = initialText;
      onComposerCleared?.();
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (ta && prevHeight > MIN_TEXTAREA_HEIGHT) {
          ta.style.transition = "none";
          ta.style.height = `${prevHeight}px`;
          // eslint-disable-next-line @typescript-eslint/no-unused-expressions
          ta.offsetHeight;
          ta.style.transition = "";
          ta.style.height = `${MIN_TEXTAREA_HEIGHT}px`;
        }
      });
    },
    [
      setText,
      agentId,
      threadId,
      clearAttachments,
      userHasEditedRef,
      ignoreInitialTextRef,
      prevInitialTextRef,
      initialText,
      onComposerCleared,
      textareaRef,
      MIN_TEXTAREA_HEIGHT,
    ],
  );

  const prepareValidatedSubmission = useCallback(() => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || disabled) return null;
    const wireText = materializeSkillSlashes(trimmed, skillTokenRefs).trim();

    if (/^\/btw(?:\s|$)/i.test(wireText) && attachments.length > 0) {
      message.warning(
        t("upload.btwNoAttachments", "/btw 只带文字，附件请到侧聊里加"),
      );
      return null;
    }

    if (attachments.some((att) => att.status === "error")) {
      message.error(
        t("upload.removeFailedBeforeSend", "请先移除未能添加的附件"),
      );
      return null;
    }

    if (attachments.some((att) => att.status === "loading")) {
      message.info(t("upload.waitForUpload", "附件正在读取，请稍候再发送"));
      return null;
    }

    if (attachments.length > 0) {
      const inlineBytes = estimateInlinePayloadBytes(
        wireText,
        attachments,
        visionSupported,
      );
      if (inlineBytes > MAX_INLINE_PAYLOAD_BYTES) {
        message.error(
          t(
            "upload.inlinePayloadExceeded",
            "单条消息内联总容量超过 20 MB，请移除部分附件后再发送",
          ),
        );
        return null;
      }
    }

    const slashItem = matchSlashCommand(wireText);
    if (slashItem && slashItem.spec.client_action !== "none") {
      // Slash actions are never queued — run immediately or leave input alone.
      if (isStreaming || holdSend) return null;
      runSlashCommand(slashItem);
      return null;
    }
    const ta = textareaRef.current;
    const prevHeight = ta ? ta.getBoundingClientRect().height : 0;
    return { trimmed, wireText, prevHeight };
  }, [
    text,
    attachments,
    disabled,
    skillTokenRefs,
    matchSlashCommand,
    isStreaming,
    holdSend,
    runSlashCommand,
    textareaRef,
    t,
    visionSupported,
  ]);

  const submitMessage = useCallback(() => {
    const prepared = prepareValidatedSubmission();
    if (!prepared) return;
    const { trimmed, wireText, prevHeight } = prepared;

    if ((isStreaming && !isTeam) || holdSend) {
      if (!onQueue) return;
      const result = onQueue({
        text: wireText,
        attachments: attachments.length > 0 ? attachments : undefined,
        composerContext: buildComposerContext({
          skills: selectedSkillSlugs,
          connectors: selectedConnectors,
          knowledgeBaseIds: selectedKnowledgeBaseIds,
          selectedModel,
          reasoningMode,
          reasoningEffort,
        }),
        modelRef: resolveTurnModelRef(selectedModel, defaultModel),
      });
      if (result === "full") {
        message.warning(t("chat.queue.full"));
        return;
      }
      if (result === "empty") return;
      resetComposerAfterSubmit(prevHeight, trimmed);
      return;
    }

    onSend(wireText, attachments.length > 0 ? attachments : undefined);
    resetComposerAfterSubmit(prevHeight, trimmed);
  }, [
    prepareValidatedSubmission,
    isStreaming,
    isTeam,
    holdSend,
    onQueue,
    attachments,
    selectedSkillSlugs,
    selectedConnectors,
    selectedKnowledgeBaseIds,
    selectedModel,
    reasoningMode,
    reasoningEffort,
    defaultModel,
    t,
    resetComposerAfterSubmit,
    onSend,
  ]);

  const steerMessage = useCallback(() => {
    const prepared = prepareValidatedSubmission();
    if (!prepared) return;
    const { trimmed, wireText, prevHeight } = prepared;
    const nextAttachments = attachments.length > 0 ? attachments : undefined;

    if ((isStreaming && !isTeam) || holdSend) {
      if (onSteer) {
        onSteer(wireText, nextAttachments);
        resetComposerAfterSubmit(prevHeight, trimmed);
        return;
      }
      submitMessage();
      return;
    }

    onSend(wireText, nextAttachments);
    resetComposerAfterSubmit(prevHeight, trimmed);
  }, [
    prepareValidatedSubmission,
    attachments,
    isStreaming,
    isTeam,
    holdSend,
    onSteer,
    resetComposerAfterSubmit,
    submitMessage,
    onSend,
  ]);

  const handleReclaimQueued = useCallback(
    (id: string) => {
      if (!onReclaimQueued) return;
      const apply = () => {
        const item = onReclaimQueued(id);
        if (!item) return;
        userHasEditedRef.current = true;
        const ctx = item.composerContext;
        const restoredText =
          ctx?.targetAgents && ctx.targetAgents.length > 0
            ? ensureExpertMentions(item.text, ctx.targetAgents, availableAgents)
            : item.text;
        setText(restoredText);
        restoreAttachments(item.attachments ?? []);
        if (ctx) {
          onConnectorsChange?.(ctx.connectors ?? []);
          onKnowledgeBaseIdsChange?.(ctx.knowledgeBaseIds ?? []);
          if (ctx.model !== undefined) {
            onModelChange?.(ctx.model);
          } else if (item.modelRef !== undefined) {
            onModelChange?.(item.modelRef);
          }
          if (ctx.reasoningMode !== undefined) {
            onReasoningChange?.(ctx.reasoningMode, ctx.reasoningEffort || null);
          }
        } else if (item.modelRef !== undefined) {
          onModelChange?.(item.modelRef);
        }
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
    },
    [
      onReclaimQueued,
      userHasEditedRef,
      availableAgents,
      setText,
      restoreAttachments,
      onConnectorsChange,
      onKnowledgeBaseIdsChange,
      onModelChange,
      onReasoningChange,
      textareaRef,
      text,
      attachments.length,
      t,
    ],
  );

  // Pixel Avatar: listen for user input.
  useEffect(() => {
    if (onUserInput && text.length > 0) {
      onUserInput();
    }
  }, [text, onUserInput]);

  const adjustHeight = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    // Measure the content height on a detached clone instead of collapsing
    // the live textarea to height:"auto". That transient shrink reflows the
    // flex layout and makes the message list viewport (a sibling above the
    // composer) grow for a moment; browsers clamp the list scrollTop to the
    // larger viewport and the clamp STICKS after the height is restored —
    // while a reply streams, follow-pins then snap the list back down, i.e.
    // the per-keystroke up/down jitter. A clone never touches live layout.
    const target = (() => {
      const clone = ta.cloneNode(false) as HTMLTextAreaElement;
      clone.value = ta.value;
      const rect = ta.getBoundingClientRect();
      clone.style.cssText = [
        "position:fixed",
        "left:-9999px",
        "top:0",
        "visibility:hidden",
        "height:auto",
        "min-height:0",
        "max-height:none",
        "transition:none",
        `width:${rect.width}px`,
      ].join(";");
      document.body.appendChild(clone);
      const h = clone.scrollHeight;
      document.body.removeChild(clone);
      return clamp(h, MIN_TEXTAREA_HEIGHT, 160);
    })();
    const current = ta.getBoundingClientRect().height;
    if (Math.abs(target - current) < 0.5) return; // height unchanged
    // Disable transition during the write so the resize is instant.
    ta.style.transition = "none";
    ta.style.height = `${target}px`;
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    ta.offsetHeight; // force reflow
    ta.style.transition = "";
  }, [textareaRef, MIN_TEXTAREA_HEIGHT]);

  useEffect(() => {
    adjustHeight();
  }, [text, adjustHeight]);

  const handlePolish = useCallback(async () => {
    const draft = text.trim();
    if (!draft || !agentId || polishing || isStreaming || holdSend || disabled)
      return;
    setPolishing(true);
    try {
      const modelOverride = resolveTurnModelRef(selectedModel, defaultModel);
      const result = await textAssistApi.assist({
        kind: "chat.prompt",
        text: draft,
        agent_id: agentId,
        // Omit model for automatic routing; pass only an explicit picker choice.
        ...(modelOverride ? { default_model: modelOverride } : {}),
      });
      const polished = stripThinkingTags(result.text?.trim() ?? "");
      if (!polished) {
        message.error(t("chat.polish.emptyResult"));
        return;
      }
      userHasEditedRef.current = true;
      setText(polished);
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 50);
    } catch (err: unknown) {
      message.error(
        err instanceof Error ? err.message : t("chat.polish.failed"),
      );
    } finally {
      setPolishing(false);
    }
  }, [
    text,
    agentId,
    polishing,
    isStreaming,
    holdSend,
    disabled,
    setPolishing,
    selectedModel,
    defaultModel,
    t,
    userHasEditedRef,
    setText,
    textareaRef,
  ]);

  const canSend = Boolean((text.trim() || attachments.length > 0) && !disabled);
  const showDrop = dragOver || nativeDropActive;
  return {
    canSend,
    handlePolish,
    handleReclaimQueued,
    showDrop,
    steerMessage,
    submitMessage,
  };
}
