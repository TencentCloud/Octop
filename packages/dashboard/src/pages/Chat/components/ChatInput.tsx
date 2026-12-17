import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  forwardRef,
  useImperativeHandle,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { App } from "@/ui";
import {
  Badge,
  cn,
  PromptInput,
  PromptInputBody,
  PromptInputTextarea,
} from "@octop/ui";

import { useIsMobile } from "../../../hooks/useIsMobile";
import {
  isPwaDisplay,
  needsComposerVisualViewportFix,
} from "../../../hooks/viewport";
import { useKeepInVisualViewport } from "../../../hooks/useKeepInVisualViewport";
import { useSlashCommands } from "../../../hooks/useSlashCommands";
import SlashCommandMenu from "./SlashCommandMenu";
import { textAssistApi } from "../../../api/modules/textAssist";
import type { ChatAttachment } from "../hooks/useChat";
import type { AcpSessionMode } from "../../../api/modules/acp";
import type { UserPreferences } from "../../../api/modules/preferences";
import type { ResolvedModel } from "../../../api/types";
import type { KnowledgeBase } from "../../../api/modules/knowledgeBases";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "../../../api/modules/subagents";
import MentionPickerMenu from "./MentionPickerMenu";
import ChatInputPreviewBar from "./ChatInputPreviewBar";
import ChatInputActionsRow from "./ChatInputActionsRow";
import ChatQueuedMessages from "./ChatQueuedMessages";
import { useVoiceInput } from "../../../hooks/useVoiceInput";
import { useChatAttachments } from "../hooks/useChatAttachments";
import { onSteerRestore } from "../hooks/chatStore";
import { useSlashMentionInput } from "../hooks/useSlashMentionInput";
import { stripThinkingTags } from "../utils/chatAttachments";
import { isSlashCommandText } from "../utils/slashText";
import {
  ensureExpertMentions,
  toggleExpertMention,
} from "../utils/expertMention";
import {
  insertSkillSlash,
  materializeSkillSlashes,
  parseSkillSlugsInText,
  type SkillTokenRef,
} from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import {
  consumePendingPrefillAttachments,
  readInputDraft,
  writeInputDraft,
} from "../hooks/chatStore";
import {
  buildComposerContext,
  resolveTurnModelRef,
} from "../utils/chatMessages";
import type {
  EnqueueChatItemInput,
  QueuedChatItem,
} from "../hooks/useChatMessageQueue";
import type { HitlSessionPolicy } from "../utils/hitlSessionPolicy";

/** Imperative handle exposed via ref for programmatic text injection. */
export interface ChatInputHandle {
  setPrefillText: (text: string) => void;
  setPrefillComposer: (text: string, attachments?: ChatAttachment[]) => void;
  focusComposer: () => void;
}

interface ChatInputProps {
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  /** Queue a message while the current turn is still streaming. */
  onQueue?: (item: EnqueueChatItemInput) => "ok" | "empty" | "full";
  queuedItems?: QueuedChatItem[];
  onRemoveQueued?: (id: string) => void;
  onReclaimQueued?: (id: string) => QueuedChatItem | null;
  /** Commit a local queued draft as a mid-turn steer (chip-row ↑ Steer). */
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
  /**
   * Team members are still producing. Queue the next message instead of
   * starting another host turn on top of them.
   */
  holdSend?: boolean;
  /** Team room: the host turn itself can still be interrupted while it is the only speaker. */
  isTeam?: boolean;
  disabled?: boolean;
  /** Pre-fill the input with this text on mount (e.g. navigated from another page). */
  initialText?: string;
  /** Called when the composer is cleared after a successful send/queue. */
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
  /** Shared conversation: model, reasoning, mode, and approval stay with the owner. */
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
  /**
   * Subset of experts the user can currently pick — only running ones
   * (stopped / failed experts would dispatch into an unloaded harness and
   * silently fail). Pass the same list as ``availableAgents`` if every
   * expert is guaranteed to be running.
   */
  availableExperts?: ChatAgentOption[];
  availableSubagents?: AgentSubagentSummary[];
  agentId?: string | null;
  threadId?: string | null;
  defaultModel?: string | null;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
  decisionSaved?: number;
  /** Managed experts hide model, connectors, knowledge, and expert pickers. */
  managed?: boolean;
  /** Quiet controls sitting on the top edge of the composer. */
  leading?: ReactNode;
  /** Task card docked right above the input box. */
  taskDock?: ReactNode;
}

const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(
  function ChatInput(
    {
      onSend,
      onQueue,
      queuedItems = [],
      onRemoveQueued,
      onReclaimQueued,
      onSteerQueued,
      onCancel,
      onNewChat,
      onUserInput,
      browserRecording,
      browserReplayBusy,
      browserLastRecordingId,
      onStartBrowserRecording,
      onStopBrowserRecording,
      onReplayBrowserRecording,
      isStreaming,
      holdSend = false,
      isTeam = false,
      disabled,
      initialText = "",
      onComposerCleared,
      availableModels,
      selectedModel,
      onModelChange,
      reasoningMode = "auto",
      reasoningEffort = null,
      modelReasoning,
      onModelReasoningChange,
      onReasoningChange,
      conversationMode = "craft",
      onConversationModeChange,
      sessionModes,
      sessionMode,
      onSessionModeChange,
      hitlPolicy,
      onHitlPolicyChange,
      lockThreadSettings = false,
      availableConnectors,
      selectedConnectors = [],
      onConnectorsChange,
      availableKnowledgeBases,
      selectedKnowledgeBaseIds = [],
      onKnowledgeBaseIdsChange,
      availableSkills,
      availableAgents = [],
      // Default ``availableExperts`` to the full projection so older callers
      // (and tests) keep working. Production callers in ``Chat/index.tsx``
      // explicitly pass the filtered list — keep that explicit to avoid
      // accidentally re-surfacing stopped experts in the @-picker.
      availableExperts = availableAgents,
      availableSubagents = [],
      agentId,
      threadId,
      defaultModel,
      contextUsedTokens = null,
      contextMaxTokens = 128_000,
      leading = null,
      taskDock = null,
      decisionSaved = 0,
      managed = false,
    },
    ref,
  ) {
    const { t, i18n } = useTranslation();
    const { modal, message: antMessage } = App.useApp();
    const { commands: slashCommands, labelFor } = useSlashCommands("ui");
    const skillDisplayName = useSkillDisplayName();
    const isMobile = useIsMobile();
    const shellRef = useRef<HTMLDivElement>(null);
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
    }, []);
    const keepComposerInView =
      typeof window !== "undefined" &&
      !isPwaDisplay() &&
      (isMobile || needsComposerVisualViewportFix());
    useKeepInVisualViewport(shellRef, keepComposerInView);
    const [text, setText] = useState(
      () => initialText || readInputDraft(agentId, threadId),
    );
    const [polishing, setPolishing] = useState(false);
    // Track whether the user has manually edited the text after a prefill.
    // Once they start editing, we must not overwrite their input with a new
    // initialText value (e.g. from a parent re-render or a stale effect).
    const userHasEditedRef = useRef(false);
    // After submit, ignore one re-application of this exact initialText value
    // (parent may still hold the prefill string in a ref across the next render).
    const ignoreInitialTextRef = useRef<string | null>(null);

    const setComposerText = useCallback((value: string) => {
      userHasEditedRef.current = true;
      setText(value);
    }, []);

    const textRef = useRef(text);
    useEffect(() => {
      textRef.current = text;
    }, [text]);
    // Text that existed before the current voice session started; the session's
    // (possibly still refining) transcript is appended to it on every update.
    const voiceBaselineRef = useRef("");

    const applyVoiceText = useCallback(
      (spoken: string) => {
        const base = voiceBaselineRef.current.trim();
        const next = spoken.trim();
        setText(base ? (next ? `${base} ${next}` : base) : next);
        userHasEditedRef.current = true;
        onUserInput?.();
      },
      [onUserInput],
    );
    const {
      recording,
      transcribing,
      realtime: realtimeVoice,
      start: startVoice,
      stop: stopVoice,
      toggle: toggleVoice,
    } = useVoiceInput({
      onStart: () => {
        voiceBaselineRef.current = textRef.current;
      },
      onInterim: applyVoiceText,
      onText: applyVoiceText,
    });
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const {
      attachments,
      uploading,
      dragOver,
      fileInputRef,
      folderInputRef,
      handleFileSelect,
      handleFolderSelect,
      handleFileChange,
      removeAttachment,
      clearAttachments,
      restoreAttachments,
      handlePaste,
      handleDragEnter,
      handleDragLeave,
      handleDragOver,
      handleDrop,
    } = useChatAttachments(agentId);

    // Expose an imperative handle so the parent can push a new prefill without
    // triggering a prop change that would cause a re-render cascade.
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
          if (!el) return;
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        },
      }),
      [clearAttachments, restoreAttachments],
    );

    // When the parent passes a non-empty initialText after mount (e.g. navigated
    // from cron-jobs), update the input value and move the cursor to the end.
    // Only fires when initialText actually changes AND the user hasn't started
    // editing yet (prevents overwriting mid-edit content).
    const prevInitialTextRef = useRef(initialText);
    const prevComposerKeyRef = useRef(`${agentId ?? ""}:${threadId ?? ""}`);
    useEffect(() => {
      if (
        ignoreInitialTextRef.current !== null &&
        initialText === ignoreInitialTextRef.current
      ) {
        // Stale post-submit prop — acknowledge without restoring cleared text.
        ignoreInitialTextRef.current = null;
        prevInitialTextRef.current = initialText;
        return;
      }
      if (ignoreInitialTextRef.current !== null) {
        // A different (or empty) prop arrived — stop ignoring.
        ignoreInitialTextRef.current = null;
      }
      if (
        initialText &&
        initialText !== prevInitialTextRef.current &&
        !userHasEditedRef.current
      ) {
        prevInitialTextRef.current = initialText;
        setText(initialText);
        // Focus the textarea so the user can immediately start editing
        setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 50);
      }
    }, [initialText]);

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
        clearAttachments();
      }
    }, [agentId, threadId, initialText, clearAttachments, restoreAttachments]);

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
          modal.confirm({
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
    }, [threadId, text, attachments, t, antMessage, modal, restoreAttachments]);

    // Persist draft while typing so leaving /chat and returning keeps content.
    useEffect(() => {
      if (!agentId) return;
      const timer = window.setTimeout(() => {
        writeInputDraft(agentId, threadId, text);
      }, 250);
      return () => window.clearTimeout(timer);
    }, [text, agentId, threadId]);
    const submitRef = useRef<() => void>(() => {});

    const MIN_TEXTAREA_HEIGHT = isMobile ? 42 : 44;

    const {
      slashMenuOpen,
      slashMenuIndex,
      setSlashMenuIndex,
      mentionMenuOpen,
      mentionMenuIndex,
      setMentionMenuIndex,
      mentionQuery,
      mentionAgents,
      slashMenuFlat,
      slashMenuGroups,
      slashPickerGroups,
      slashMenuItems,
      mentionItems,
      filesLoading,
      filesError,
      filesTruncated,
      runSlashCommand,
      matchSlashCommand,
      handleMentionSelect,
      handleSlashSelect,
      handleTextChange,
      handleKeyDown,
    } = useSlashMentionInput({
      text,
      setText: setComposerText,
      textareaRef,
      slashCommands,
      labelFor,
      locale: i18n.language,
      availableSkills,
      availableConnectors,
      availableExperts,
      availableSubagents,
      agentId,
      selectedConnectors,
      onConnectorsChange,
      onSend,
      onNewChat,
      onCancel,
      isStreaming,
      onSubmitRef: submitRef,
      enterToSend: !isMobile,
      slashMenuEnabled: !managed,
    });

    const skillTokenRefs = useMemo<SkillTokenRef[]>(
      () =>
        (availableSkills ?? []).map((skill) => ({
          slug: skill.slug,
          label: skillDisplayName(skill),
          emoji: skill.emoji,
        })),
      [availableSkills, skillDisplayName],
    );

    const insertSkillCommand = useCallback(
      (slug: string) => {
        userHasEditedRef.current = true;
        const ref =
          skillTokenRefs.find(
            (item) => item.slug.toLowerCase() === slug.toLowerCase(),
          ) ?? ({ slug } satisfies SkillTokenRef);
        const next = insertSkillSlash(text, ref);
        setText(next);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.length, next.length);
        });
      },
      [text, skillTokenRefs],
    );

    const selectedSkillSlugs = useMemo(
      () => parseSkillSlugsInText(text, skillTokenRefs),
      [text, skillTokenRefs],
    );

    const insertExpertMention = useCallback(
      (agent: ChatAgentOption) => {
        userHasEditedRef.current = true;
        const next = toggleExpertMention(text, agent.name);
        setText(next.text);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.cursor, next.cursor);
        });
      },
      [text],
    );

    const insertSubagentMention = useCallback(
      (subagent: AgentSubagentSummary) => {
        userHasEditedRef.current = true;
        const next = toggleExpertMention(text, subagent.slug);
        setText(next.text);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(next.cursor, next.cursor);
        });
      },
      [text],
    );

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
        agentId,
        threadId,
        clearAttachments,
        MIN_TEXTAREA_HEIGHT,
        initialText,
        onComposerCleared,
      ],
    );

    const submitMessage = useCallback(() => {
      const trimmed = text.trim();
      if ((!trimmed && attachments.length === 0) || disabled) return;
      const wireText = materializeSkillSlashes(trimmed, skillTokenRefs).trim();
      const slashItem = matchSlashCommand(wireText);
      if (slashItem && slashItem.spec.client_action !== "none") {
        // Slash actions are never queued — run immediately or leave input alone.
        if (isStreaming || holdSend) return;
        runSlashCommand(slashItem);
        return;
      }
      const ta = textareaRef.current;
      const prevHeight = ta ? ta.getBoundingClientRect().height : 0;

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
          antMessage.warning(t("chat.queue.full"));
          return;
        }
        if (result === "empty") return;
        resetComposerAfterSubmit(prevHeight, trimmed);
        return;
      }

      onSend(wireText, attachments.length > 0 ? attachments : undefined);
      resetComposerAfterSubmit(prevHeight, trimmed);
    }, [
      text,
      attachments,
      onSend,
      onQueue,
      disabled,
      isStreaming,
      holdSend,
      isTeam,
      matchSlashCommand,
      runSlashCommand,
      resetComposerAfterSubmit,
      selectedConnectors,
      selectedKnowledgeBaseIds,
      selectedSkillSlugs,
      skillTokenRefs,
      selectedModel,
      reasoningMode,
      reasoningEffort,
      defaultModel,
      t,
    ]);

    submitRef.current = submitMessage;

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
              ? ensureExpertMentions(
                  item.text,
                  ctx.targetAgents,
                  availableAgents,
                )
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
              onReasoningChange?.(
                ctx.reasoningMode,
                ctx.reasoningEffort || null,
              );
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
          modal.confirm({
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
        restoreAttachments,
        text,
        attachments.length,
        t,
        onConnectorsChange,
        onKnowledgeBaseIdsChange,
        onModelChange,
        onReasoningChange,
        availableAgents,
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
        return Math.max(Math.min(h, 160), MIN_TEXTAREA_HEIGHT);
      })();
      const current = ta.getBoundingClientRect().height;
      if (Math.abs(target - current) < 0.5) return; // height unchanged
      // Disable transition during the write so the resize is instant.
      ta.style.transition = "none";
      ta.style.height = `${target}px`;
      // eslint-disable-next-line @typescript-eslint/no-unused-expressions
      ta.offsetHeight; // force reflow
      ta.style.transition = "";
    }, [MIN_TEXTAREA_HEIGHT]);

    useEffect(() => {
      adjustHeight();
    }, [text, adjustHeight]);

    const handlePolish = useCallback(async () => {
      const draft = text.trim();
      if (
        !draft ||
        !agentId ||
        polishing ||
        isStreaming ||
        holdSend ||
        disabled
      )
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
          antMessage.error(t("chat.polish.emptyResult"));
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
        antMessage.error(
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
      selectedModel,
      defaultModel,
      t,
    ]);

    const canSend = Boolean(
      (text.trim() || attachments.length > 0) && !disabled,
    );
    const showDrop = dragOver || nativeDropActive;

    return (
      <div
        ref={shellRef}
        id="octop-chat-file-drop"
        data-file-drop-target=""
        data-octop-chat-drop="1"
        data-slot="ai-prompt-input"
        className={cn(
          "chat-input shrink-0 bg-background px-[var(--chat-column-pad-x,24px)] pt-3 pb-4 max-md:px-3 max-md:pt-1.5 max-md:pb-[calc(0.75rem+max(env(safe-area-inset-bottom,0px),var(--keyboard-offset,0px)))] max-md:transition-[padding-bottom] max-md:duration-150 max-md:ease-[ease]",
          showDrop && "group/drop-active",
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {leading ? (
          <div className="mx-auto mt-0 mb-2 max-w-[var(--chat-column-max,960px)] min-w-[280px] pl-2">
            {leading}
          </div>
        ) : null}
        {taskDock ? (
          <div className="mx-auto mb-2 w-full max-w-[var(--chat-column-max,960px)]">
            {taskDock}
          </div>
        ) : null}
        <PromptInput
          className={cn(
            "chat-input-wrapper relative mx-auto my-0 min-h-0 w-full max-w-[var(--chat-column-max,960px)] min-w-[280px] rounded-[16px] border border-border bg-white px-3.5 pt-3 pb-2.5 shadow-[var(--shadow-surface)] transition-[border-color,box-shadow,transform] duration-200 ease-[var(--octop-ease)] hover:border-[var(--border-strong)] focus-within:border-[var(--border-strong)] focus-within:bg-white focus-within:ring-0 dark:bg-card dark:focus-within:bg-card max-md:min-h-0 max-md:px-3 max-md:py-2.5",
            showDrop &&
              "scale-[1.005] border-[var(--focus-accent)] bg-accent ring-[3px] ring-[color-mix(in_srgb,var(--focus-accent)_18%,transparent)]",
          )}
        >
          {showDrop && (
            <div
              className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center rounded-[inherit] border-[1.5px] border-dashed border-primary bg-background/90 p-3 text-center text-sm font-semibold text-primary select-none"
              data-testid="chat-drop-overlay"
            >
              {t("upload.dropHint", "Drop files or a folder to upload")}
            </div>
          )}
          {onRemoveQueued && onReclaimQueued && (
            <div className="-mx-3.5 -mt-3 mb-2 overflow-hidden rounded-t-2xl max-md:-mx-3 max-md:-mt-2.5 max-md:mb-1.5">
              <ChatQueuedMessages
                items={queuedItems}
                onRemove={onRemoveQueued}
                onReclaim={handleReclaimQueued}
                onSteer={onSteerQueued}
              />
            </div>
          )}
          <ChatInputPreviewBar
            attachments={attachments}
            uploading={uploading}
            selectedConnectors={selectedConnectors}
            selectedModel={selectedModel}
            availableModels={availableModels}
            availableConnectors={availableConnectors}
            availableKnowledgeBases={availableKnowledgeBases}
            onRemoveAttachment={removeAttachment}
            onConnectorsChange={onConnectorsChange}
            selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
            onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
            onModelChange={onModelChange}
          />

          <PromptInputBody className="relative flex-row items-end gap-2">
            <PromptInputTextarea
              ref={textareaRef}
              className="chat-user-text min-h-[44px] max-h-40 flex-1 px-0 py-1 text-base leading-relaxed text-foreground transition-[height] duration-150 placeholder:text-muted-foreground md:text-[15px] max-md:min-h-10"
              value={text}
              onChange={(e) => {
                userHasEditedRef.current = true;
                handleTextChange(e.target.value);
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                isStreaming || holdSend
                  ? t(
                      "chat.steer.placeholder",
                      "Keep typing to queue a mid-turn steer…",
                    )
                  : t("chatWelcome.inputPlaceholder", "Message Octop...")
              }
              rows={1}
              disabled={disabled}
              enterKeyHint={isMobile ? "enter" : undefined}
            />
            {/*
            Slash badge (plan §14.5): octop's HarnessProcessor handles slash
            commands server-side. The composer doesn't intercept them — it
            just surfaces a small inline pill so the user sees they're
            issuing a command, not a regular message.
          */}
            {isSlashCommandText(text) && (
              <Badge
                variant="secondary"
                data-testid="slash-badge"
                className="pointer-events-none absolute top-1.5 right-2 select-none"
              >
                /<span className="font-medium">slash</span>
              </Badge>
            )}
          </PromptInputBody>

          {mentionMenuOpen && (
            <MentionPickerMenu
              items={mentionItems}
              query={mentionQuery}
              connectors={availableConnectors}
              agents={mentionAgents}
              subagents={availableSubagents}
              filesLoading={filesLoading}
              filesError={filesError}
              filesTruncated={filesTruncated}
              activeIndex={mentionMenuIndex}
              onSelect={handleMentionSelect}
              onHover={setMentionMenuIndex}
            />
          )}

          {/* Slash command inline menu */}
          {slashMenuOpen && slashMenuFlat.length > 0 && (
            <div className="mx-0 mt-1.5 mb-1 max-h-[min(280px,38vh)] overflow-y-auto rounded-md border border-border bg-popover px-1.5 pt-1 pb-0.5 shadow-md animate-[chatShortcutFadeIn_0.12s_ease]">
              <SlashCommandMenu
                groups={slashMenuGroups}
                flatItems={slashMenuFlat}
                activeIndex={slashMenuIndex}
                disabled={isStreaming || disabled}
                variant="inline"
                itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-1 px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3"
                itemClassName="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-xs leading-tight text-foreground transition-[background,color] duration-150 disabled:cursor-not-allowed disabled:opacity-40"
                activeClassName="bg-accent text-accent-foreground"
                categoryClassName="col-span-full px-1 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase [&:not(:first-child)]:mt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-1.5"
                labelClassName="flex w-full min-w-0 items-center gap-1.5 text-xs font-medium [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1 [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap"
                cmdClassName="max-w-full overflow-hidden rounded-xs bg-muted px-1.5 py-px font-mono text-[10px] text-ellipsis whitespace-nowrap text-muted-foreground max-md:text-xs"
                onSelect={handleSlashSelect}
                onHover={setSlashMenuIndex}
                footer={
                  <div className="col-span-full mt-0.5 border-t border-border px-1 pt-1.5 pb-1 text-[10px] tracking-wide text-muted-foreground max-md:text-xs">
                    {t(
                      "slash.menuHint",
                      "↑↓ navigate · Enter confirm · Esc close",
                    )}
                  </div>
                }
              />
            </div>
          )}

          <ChatInputActionsRow
            isMobile={isMobile}
            isStreaming={isStreaming || holdSend}
            isTeam={isTeam}
            disabled={disabled}
            canSend={canSend}
            text={text}
            polishing={polishing}
            uploading={uploading}
            recording={recording}
            transcribing={transcribing}
            voiceHoldToTalk={realtimeVoice}
            onVoiceStart={() => void startVoice()}
            onVoiceStop={() => void stopVoice()}
            browserRecording={browserRecording}
            browserReplayBusy={browserReplayBusy}
            browserLastRecordingId={browserLastRecordingId}
            onStartBrowserRecording={onStartBrowserRecording}
            onStopBrowserRecording={onStopBrowserRecording}
            onReplayBrowserRecording={onReplayBrowserRecording}
            agentId={agentId}
            threadId={threadId}
            contextUsedTokens={contextUsedTokens}
            contextMaxTokens={contextMaxTokens}
            decisionSaved={decisionSaved}
            onCompact={() => onSend("/compact")}
            availableModels={availableModels}
            selectedModel={selectedModel}
            onModelChange={onModelChange}
            reasoningMode={reasoningMode}
            reasoningEffort={reasoningEffort}
            modelReasoning={modelReasoning}
            onModelReasoningChange={onModelReasoningChange}
            onReasoningChange={onReasoningChange}
            conversationMode={conversationMode}
            onConversationModeChange={onConversationModeChange}
            sessionModes={sessionModes}
            sessionMode={sessionMode}
            onSessionModeChange={onSessionModeChange}
            hitlPolicy={hitlPolicy}
            onHitlPolicyChange={onHitlPolicyChange}
            lockThreadSettings={lockThreadSettings}
            defaultModel={defaultModel}
            availableConnectors={availableConnectors}
            selectedConnectors={selectedConnectors}
            onConnectorsChange={onConnectorsChange}
            availableKnowledgeBases={availableKnowledgeBases}
            selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
            onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange}
            availableSkills={availableSkills}
            onInsertSkillCommand={insertSkillCommand}
            availableExperts={availableExperts.filter(
              (a) => a.agent_id !== agentId,
            )}
            onInsertExpertMention={insertExpertMention}
            availableSubagents={availableSubagents}
            onInsertSubagentMention={insertSubagentMention}
            slashPickerGroups={slashPickerGroups}
            slashMenuItems={slashMenuItems}
            onSlashShortcutSelect={handleSlashSelect}
            managed={managed}
            onFileSelect={handleFileSelect}
            onFolderSelect={handleFolderSelect}
            onNewChat={onNewChat}
            onPolish={() => void handlePolish()}
            onToggleVoice={() => toggleVoice()}
            onCancel={onCancel}
            onSubmit={submitMessage}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
        </PromptInput>
        {!isMobile && (
          <p className="mx-auto mt-2 mb-0 w-full max-w-[var(--chat-column-max,960px)] p-0 text-center text-[11px] leading-snug text-muted-foreground">
            {t("chatWelcome.aiDisclaimer")}
          </p>
        )}
      </div>
    );
  },
);

export default ChatInput;
