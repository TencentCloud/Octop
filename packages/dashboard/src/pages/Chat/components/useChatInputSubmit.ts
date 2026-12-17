import { useCallback, useEffect } from "react";
import { textAssistApi } from "../../../api/modules/textAssist";
import { stripThinkingTags } from "../utils/chatAttachments";
import { ensureExpertMentions } from "../utils/expertMention";
import { materializeSkillSlashes } from "../utils/skillSlash";
import { writeInputDraft } from "../hooks/chatStore";
import {
  buildComposerContext,
  resolveTurnModelRef,
} from "../utils/chatMessages";

export function useChatInputSubmit(outer: Record<string, any>) {
  const resetComposerAfterSubmit = useCallback(
    (prevHeight: number, submittedText: string) => {
      outer.setText("");
      writeInputDraft(outer.agentId, outer.threadId, "");
      outer.clearAttachments();
      outer.userHasEditedRef.current = false;
      // Parent may re-pass the same prefill as initialText on the next render
      // (skill-card / cron keep it in a ref). Ignore that exact value once.
      outer.ignoreInitialTextRef.current = submittedText;
      outer.prevInitialTextRef.current = outer.initialText;
      outer.onComposerCleared?.();
      requestAnimationFrame(() => {
        const ta = outer.textareaRef.current;
        if (ta && prevHeight > outer.MIN_TEXTAREA_HEIGHT) {
          ta.style.transition = "none";
          ta.style.height = `${prevHeight}px`;
          // eslint-disable-next-line @typescript-eslint/no-unused-expressions
          ta.offsetHeight;
          ta.style.transition = "";
          ta.style.height = `${outer.MIN_TEXTAREA_HEIGHT}px`;
        }
      });
    },
    [
      outer.agentId,
      outer.threadId,
      outer.clearAttachments,
      outer.MIN_TEXTAREA_HEIGHT,
      outer.initialText,
      outer.onComposerCleared,
    ],
  );

  const submitMessage = useCallback(() => {
    const trimmed = outer.text.trim();
    if ((!trimmed && outer.attachments.length === 0) || outer.disabled) return;
    const wireText = materializeSkillSlashes(
      trimmed,
      outer.skillTokenRefs,
    ).trim();
    const slashItem = outer.matchSlashCommand(wireText);
    if (slashItem && slashItem.spec.client_action !== "none") {
      // Slash actions are never queued — run immediately or leave input alone.
      if (outer.isStreaming || outer.holdSend) return;
      outer.runSlashCommand(slashItem);
      return;
    }
    const ta = outer.textareaRef.current;
    const prevHeight = ta ? ta.getBoundingClientRect().height : 0;

    if ((outer.isStreaming && !outer.isTeam) || outer.holdSend) {
      if (!outer.onQueue) return;
      const result = outer.onQueue({
        text: wireText,
        attachments:
          outer.attachments.length > 0 ? outer.attachments : undefined,
        composerContext: buildComposerContext({
          skills: outer.selectedSkillSlugs,
          connectors: outer.selectedConnectors,
          knowledgeBaseIds: outer.selectedKnowledgeBaseIds,
          selectedModel: outer.selectedModel,
          reasoningMode: outer.reasoningMode,
          reasoningEffort: outer.reasoningEffort,
        }),
        modelRef: resolveTurnModelRef(outer.selectedModel, outer.defaultModel),
      });
      if (result === "full") {
        outer.antMessage.warning(outer.t("chat.queue.full"));
        return;
      }
      if (result === "empty") return;
      resetComposerAfterSubmit(prevHeight, trimmed);
      return;
    }

    outer.onSend(
      wireText,
      outer.attachments.length > 0 ? outer.attachments : undefined,
    );
    resetComposerAfterSubmit(prevHeight, trimmed);
  }, [
    outer.text,
    outer.attachments,
    outer.onSend,
    outer.onQueue,
    outer.disabled,
    outer.isStreaming,
    outer.holdSend,
    outer.isTeam,
    outer.matchSlashCommand,
    outer.runSlashCommand,
    resetComposerAfterSubmit,
    outer.selectedConnectors,
    outer.selectedKnowledgeBaseIds,
    outer.selectedSkillSlugs,
    outer.skillTokenRefs,
    outer.selectedModel,
    outer.reasoningMode,
    outer.reasoningEffort,
    outer.defaultModel,
    outer.t,
  ]);

  outer.submitRef.current = submitMessage;

  const handleReclaimQueued = useCallback(
    (id: string) => {
      if (!outer.onReclaimQueued) return;
      const apply = () => {
        const item = outer.onReclaimQueued(id);
        if (!item) return;
        outer.userHasEditedRef.current = true;
        const ctx = item.composerContext;
        const restoredText =
          ctx?.targetAgents && ctx.targetAgents.length > 0
            ? ensureExpertMentions(
                item.text,
                ctx.targetAgents,
                outer.availableAgents,
              )
            : item.text;
        outer.setText(restoredText);
        outer.restoreAttachments(item.attachments ?? []);
        if (ctx) {
          outer.onConnectorsChange?.(ctx.connectors ?? []);
          outer.onKnowledgeBaseIdsChange?.(ctx.knowledgeBaseIds ?? []);
          if (ctx.model !== undefined) {
            outer.onModelChange?.(ctx.model);
          } else if (item.modelRef !== undefined) {
            outer.onModelChange?.(item.modelRef);
          }
          if (ctx.reasoningMode !== undefined) {
            outer.onReasoningChange?.(
              ctx.reasoningMode,
              ctx.reasoningEffort || null,
            );
          }
        } else if (item.modelRef !== undefined) {
          outer.onModelChange?.(item.modelRef);
        }
        setTimeout(() => {
          const el = outer.textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      };

      if (outer.text.trim() || outer.attachments.length > 0) {
        outer.modal.confirm({
          title: outer.t("chat.queue.reclaimOverwriteTitle"),
          content: outer.t("chat.queue.reclaimOverwrite"),
          okText: outer.t("common.confirm", "确认"),
          cancelText: outer.t("common.cancel", "取消"),
          onOk: apply,
        });
        return;
      }
      apply();
    },
    [
      outer.onReclaimQueued,
      outer.restoreAttachments,
      outer.text,
      outer.attachments.length,
      outer.t,
      outer.onConnectorsChange,
      outer.onKnowledgeBaseIdsChange,
      outer.onModelChange,
      outer.onReasoningChange,
      outer.availableAgents,
    ],
  );

  // Pixel Avatar: listen for user input.
  useEffect(() => {
    if (outer.onUserInput && outer.text.length > 0) {
      outer.onUserInput();
    }
  }, [outer.text, outer.onUserInput]);

  const adjustHeight = useCallback(() => {
    const ta = outer.textareaRef.current;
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
      return Math.max(Math.min(h, 160), outer.MIN_TEXTAREA_HEIGHT);
    })();
    const current = ta.getBoundingClientRect().height;
    if (Math.abs(target - current) < 0.5) return; // height unchanged
    // Disable transition during the write so the resize is instant.
    ta.style.transition = "none";
    ta.style.height = `${target}px`;
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    ta.offsetHeight; // force reflow
    ta.style.transition = "";
  }, [outer.MIN_TEXTAREA_HEIGHT]);

  useEffect(() => {
    adjustHeight();
  }, [outer.text, adjustHeight]);

  const handlePolish = useCallback(async () => {
    const draft = outer.text.trim();
    if (
      !draft ||
      !outer.agentId ||
      outer.polishing ||
      outer.isStreaming ||
      outer.holdSend ||
      outer.disabled
    )
      return;
    outer.setPolishing(true);
    try {
      const modelOverride = resolveTurnModelRef(
        outer.selectedModel,
        outer.defaultModel,
      );
      const result = await textAssistApi.assist({
        kind: "chat.prompt",
        text: draft,
        agent_id: outer.agentId,
        // Omit model for automatic routing; pass only an explicit picker choice.
        ...(modelOverride ? { default_model: modelOverride } : {}),
      });
      const polished = stripThinkingTags(result.text?.trim() ?? "");
      if (!polished) {
        outer.antMessage.error(outer.t("chat.polish.emptyResult"));
        return;
      }
      outer.userHasEditedRef.current = true;
      outer.setText(polished);
      setTimeout(() => {
        const el = outer.textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 50);
    } catch (err: unknown) {
      outer.antMessage.error(
        err instanceof Error ? err.message : outer.t("chat.polish.failed"),
      );
    } finally {
      outer.setPolishing(false);
    }
  }, [
    outer.text,
    outer.agentId,
    outer.polishing,
    outer.isStreaming,
    outer.holdSend,
    outer.disabled,
    outer.selectedModel,
    outer.defaultModel,
    outer.t,
  ]);

  const canSend = Boolean(
    (outer.text.trim() || outer.attachments.length > 0) && !outer.disabled,
  );
  const showDrop = outer.dragOver || outer.nativeDropActive;
  return {
    canSend,
    handlePolish,
    handleReclaimQueued,
    showDrop,
    submitMessage,
  };
}
