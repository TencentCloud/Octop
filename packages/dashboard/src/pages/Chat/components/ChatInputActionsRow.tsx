import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import { isSttAvailable } from "@/hooks/useVoiceInput";
import { parseSkillSlugsInText } from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import {
  mentionedExpertIds,
  mentionedSubagentSlugs,
} from "../utils/expertMention";
import { buildChatInputMenus } from "./buildChatInputMenus";
import { ChatInputActionsBar } from "./ChatInputActionsBar";
import {
  MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
  MOBILE_OVERFLOW_ITEM_CLASS,
  MOBILE_OVERFLOW_ITEM_MAIN_CLASS,
  MOBILE_OVERFLOW_ITEM_META_CLASS,
  NEW_CHAT_BTN_CLASS,
  PLUS_MENU_ITEM_CLASS,
  PLUS_MENU_SUBTRIGGER_CLASS,
  PLUS_MENU_SUBTRIGGER_MAIN_CLASS,
  PlusMenuCount,
  REASONING_CHOICE_ACTIVE_CLASS,
  REASONING_CHOICE_CLASS,
  REASONING_SECTION_LABEL_CLASS,
  SECONDARY_BTN_ACTIVE_CLASS,
  SECONDARY_BTN_CLASS,
  SECONDARY_BTN_RECORDING_CLASS,
  SEND_BTN_CLASS,
  SPIN_ICON_CLASS,
  resolveModelLogo,
  type ChatInputActionsRowProps,
  type CompactPickerKey,
  type ToolbarPickerKey,
} from "./chatInputActionsStyles";
import { useChatModelPicker } from "./useChatModelPicker";

export type { CompactPickerKey } from "./chatInputActionsStyles";

// These browser APIs never change at runtime — compute once.
const _sttAvailable = isSttAvailable();

export default function ChatInputActionsRow({
  isMobile,
  isStreaming,
  isTeam = false,
  disabled,
  canSend,
  text,
  polishing,
  uploading,
  recording,
  transcribing,
  voiceHoldToTalk = false,
  onVoiceStart,
  onVoiceStop,
  browserRecording = false,
  browserReplayBusy = false,
  browserLastRecordingId = null,
  onStartBrowserRecording,
  onStopBrowserRecording,
  onReplayBrowserRecording,
  agentId,
  threadId,
  contextUsedTokens = null,
  decisionSaved = 0,
  contextMaxTokens = 128_000,
  onCompact,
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
  sessionMode = "",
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
  onInsertSkillCommand,
  availableExperts,
  onInsertExpertMention,
  availableSubagents,
  onInsertSubagentMention,
  slashPickerGroups,
  slashMenuItems,
  onSlashShortcutSelect,
  managed = false,
  onFileSelect,
  onFolderSelect,
  onNewChat,
  onPolish,
  onToggleVoice,
  onCancel,
  onSubmit,
}: ChatInputActionsRowProps) {
  const { t, i18n } = useTranslation();
  const settingsLockedHint = lockThreadSettings
    ? t("chat.threadSettingsOwnerOnly", "只有会话创建人可以改模型和审批设置")
    : undefined;
  const modelChange = lockThreadSettings ? undefined : onModelChange;
  const reasoningChange = lockThreadSettings ? undefined : onReasoningChange;
  const modeChange = lockThreadSettings ? undefined : onConversationModeChange;
  const hitlChange = lockThreadSettings ? undefined : onHitlPolicyChange;
  const navigate = useNavigate();
  const remoteManaged = Boolean(agentId?.startsWith("bridge:"));
  const skillDisplayName = useSkillDisplayName();
  const actionsRowRef = useRef<HTMLDivElement | null>(null);
  const voiceHeldRef = useRef(false);
  const [isCompact, setIsCompact] = useState(false);
  const [shortcutOpen, setShortcutOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [overflowPopoverOpen, setOverflowPopoverOpen] = useState(false);
  const [compactPicker, setCompactPicker] = useState<CompactPickerKey | null>(
    null,
  );
  const [inlinePicker, setInlinePicker] = useState<CompactPickerKey | null>(
    null,
  );
  const useCompactControls = isMobile || isCompact;

  const handleVoicePressStart = () => {
    if (voiceHeldRef.current) return;
    voiceHeldRef.current = true;
    onVoiceStart?.();
  };

  const handleVoicePressEnd = () => {
    if (!voiceHeldRef.current) return;
    voiceHeldRef.current = false;
    onVoiceStop?.();
  };

  useEffect(() => {
    if (isMobile) {
      setIsCompact(false);
      return;
    }
    const row = actionsRowRef.current;
    if (!row) return;
    const update = (width: number) => setIsCompact(width > 0 && width <= 560);
    update(row.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [isMobile]);

  const showModelPicker =
    !managed &&
    Boolean(availableModels && availableModels.length > 0 && onModelChange);
  const allowWriteTools = conversationMode === "craft";
  const showConnectorPicker = Boolean(
    allowWriteTools && availableConnectors && onConnectorsChange,
  );
  const showKnowledgePicker = Boolean(
    availableKnowledgeBases && onKnowledgeBaseIdsChange,
  );
  const showSkillPicker = Boolean(
    allowWriteTools && availableSkills && onInsertSkillCommand,
  );
  const showExpertPicker = Boolean(
    allowWriteTools &&
    availableExperts &&
    onInsertExpertMention &&
    availableExperts.length > 0,
  );
  const showSubagentPicker = Boolean(
    allowWriteTools &&
    availableSubagents &&
    onInsertSubagentMention &&
    availableSubagents.length > 0,
  );

  const mentionedExperts = mentionedExpertIds(text, availableExperts ?? []);
  const mentionedSubagents = mentionedSubagentSlugs(
    text,
    availableSubagents ?? [],
  );
  const skillTokenRefs = useMemo(
    () =>
      (availableSkills ?? []).map((skill) => ({
        slug: skill.slug,
        label: skillDisplayName(skill),
        emoji: skill.emoji,
      })),
    [availableSkills, skillDisplayName],
  );
  const activeSkillSlugs = parseSkillSlugsInText(text, skillTokenRefs);
  const showManagedModes =
    managed && (sessionModes?.length ?? 0) > 0 && Boolean(onSessionModeChange);
  const showModePicker =
    showManagedModes || (!managed && Boolean(onConversationModeChange));
  const activeSessionMode = sessionModes?.find(
    (mode) => mode.id === sessionMode,
  );
  const polishDisabled =
    !text.trim() || polishing || isStreaming || disabled || !agentId;

  const overflowKeys = (
    [
      showModePicker ? "mode" : null,
      showModelPicker ? "model" : null,
      showConnectorPicker ? "connector" : null,
      showKnowledgePicker ? "knowledge" : null,
      showSkillPicker ? "skill" : null,
      showExpertPicker ? "expert" : null,
      showSubagentPicker ? "subagent" : null,
    ] as const
  ).filter((key): key is ToolbarPickerKey => key !== null);

  const flattenOverflow =
    !useCompactControls && overflowKeys.length > 0 && overflowKeys.length < 3;
  const showOverflowMenu =
    useCompactControls || (!flattenOverflow && overflowKeys.length > 0);

  useEffect(() => {
    const open = () => {
      if (!showModelPicker) return;
      if (flattenOverflow) setInlinePicker("model");
      else {
        setOverflowPopoverOpen(true);
        setCompactPicker("model");
      }
    };
    window.addEventListener("octop:open-model-picker", open);
    return () => window.removeEventListener("octop:open-model-picker", open);
  }, [flattenOverflow, showModelPicker]);

  const overflowBadgeCount =
    selectedConnectors.length +
    selectedKnowledgeBaseIds.length +
    activeSkillSlugs.length +
    mentionedExperts.length +
    mentionedSubagents.length;

  const modelPicker = useChatModelPicker({
    showModelPicker,
    availableModels,
    selectedModel,
    reasoningMode,
    reasoningEffort,
    modelReasoning,
    onModelReasoningChange,
    reasoningChange,
    lockThreadSettings,
    t,
  });

  const closeCompactPicker = () => {
    setCompactPicker(null);
    modelPicker.setReasoningModelRef(null);
    modelPicker.setModelQuery("");
  };

  const closePlusMenu = () => {
    setOverflowPopoverOpen(false);
    setInlinePicker(null);
    closeCompactPicker();
  };

  const openCompactPicker = (key: CompactPickerKey) => {
    modelPicker.setReasoningModelRef(null);
    if (key !== "model") modelPicker.setModelQuery("");
    setCompactPicker((prev) => (prev === key ? null : key));
  };

  const handleExpertSelect = (agent: ChatAgentOption) => {
    onInsertExpertMention?.(agent);
    closePlusMenu();
  };

  const handleSubagentSelect = (subagent: AgentSubagentSummary) => {
    onInsertSubagentMention?.(subagent);
    closePlusMenu();
  };

  const compactPickerTitle: Record<CompactPickerKey, string> = {
    mode: t("chat.conversationMode.picker"),
    model: t("chat.selectModel", "Model"),
    connector: t("connectors.chatPicker"),
    knowledge: t("chat.knowledgePicker"),
    skill: t("chat.skillPicker"),
    expert: t("chat.expertPicker"),
    subagent: t("chat.subagentPicker"),
    shortcut: t("shortcut.title", "快捷指令"),
    upload: t("upload.action", "Upload"),
  };

  const menus = buildChatInputMenus({
    MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
    MOBILE_OVERFLOW_ITEM_CLASS,
    MOBILE_OVERFLOW_ITEM_MAIN_CLASS,
    MOBILE_OVERFLOW_ITEM_META_CLASS,
    PlusMenuCount,
    REASONING_CHOICE_ACTIVE_CLASS,
    REASONING_CHOICE_CLASS,
    REASONING_SECTION_LABEL_CLASS,
    SPIN_ICON_CLASS,
    activeSessionMode,
    activeSkillSlugs,
    ...modelPicker,
    availableConnectors,
    availableExperts,
    availableKnowledgeBases,
    availableSkills,
    availableSubagents,
    browserLastRecordingId,
    browserRecording,
    browserReplayBusy,
    closePlusMenu,
    compactPicker,
    conversationMode,
    disabled,
    handleExpertSelect,
    handleSubagentSelect,
    i18n,
    isStreaming,
    lockThreadSettings,
    managed,
    mentionedExperts,
    mentionedSubagents,
    modeChange,
    modelChange,
    navigate,
    onConnectorsChange,
    onFileSelect,
    onFolderSelect,
    onInsertSkillCommand,
    onKnowledgeBaseIdsChange,
    onPolish,
    onReasoningChange,
    onReplayBrowserRecording,
    onSessionModeChange,
    onSlashShortcutSelect,
    onStartBrowserRecording,
    onStopBrowserRecording,
    openCompactPicker,
    polishDisabled,
    polishing,
    reasoningChange,
    reasoningEffort,
    reasoningMode,
    remoteManaged,
    resolveModelLogo,
    selectedConnectors,
    selectedKnowledgeBaseIds,
    selectedModel,
    sessionMode,
    sessionModes,
    setShortcutOpen,
    settingsLockedHint,
    showConnectorPicker,
    showExpertPicker,
    showKnowledgePicker,
    showManagedModes,
    showModePicker,
    showModelPicker,
    showSkillPicker,
    showSubagentPicker,
    slashMenuItems,
    slashPickerGroups,
    t,
    useCompactControls,
  });

  return (
    <ChatInputActionsBar
      {...menus}
      NEW_CHAT_BTN_CLASS={NEW_CHAT_BTN_CLASS}
      PLUS_MENU_ITEM_CLASS={PLUS_MENU_ITEM_CLASS}
      PLUS_MENU_SUBTRIGGER_CLASS={PLUS_MENU_SUBTRIGGER_CLASS}
      PLUS_MENU_SUBTRIGGER_MAIN_CLASS={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}
      PlusMenuCount={PlusMenuCount}
      SECONDARY_BTN_ACTIVE_CLASS={SECONDARY_BTN_ACTIVE_CLASS}
      SECONDARY_BTN_CLASS={SECONDARY_BTN_CLASS}
      SECONDARY_BTN_RECORDING_CLASS={SECONDARY_BTN_RECORDING_CLASS}
      SEND_BTN_CLASS={SEND_BTN_CLASS}
      SPIN_ICON_CLASS={SPIN_ICON_CLASS}
      _sttAvailable={_sttAvailable}
      actionsRowRef={actionsRowRef}
      activeSessionMode={activeSessionMode}
      activeSkillSlugs={activeSkillSlugs}
      agentId={agentId}
      browserLastRecordingId={browserLastRecordingId}
      browserRecording={browserRecording}
      browserReplayBusy={browserReplayBusy}
      canSend={canSend}
      closeCompactPicker={closeCompactPicker}
      closePlusMenu={closePlusMenu}
      compactPicker={compactPicker}
      compactPickerTitle={compactPickerTitle}
      contextMaxTokens={contextMaxTokens}
      contextUsedTokens={contextUsedTokens}
      conversationMode={conversationMode}
      decisionSaved={decisionSaved}
      disabled={disabled}
      flattenOverflow={flattenOverflow}
      handleVoicePressEnd={handleVoicePressEnd}
      handleVoicePressStart={handleVoicePressStart}
      hitlChange={hitlChange}
      hitlPolicy={hitlPolicy}
      i18n={i18n}
      inlinePicker={inlinePicker}
      isCompact={isCompact}
      isMobile={isMobile}
      isStreaming={isStreaming}
      isTeam={isTeam}
      lockThreadSettings={lockThreadSettings}
      managed={managed}
      mentionedExperts={mentionedExperts}
      mentionedSubagents={mentionedSubagents}
      onCancel={onCancel}
      onCompact={onCompact}
      onHitlPolicyChange={onHitlPolicyChange}
      onNewChat={onNewChat}
      onPolish={onPolish}
      onReplayBrowserRecording={onReplayBrowserRecording}
      onStartBrowserRecording={onStartBrowserRecording}
      onStopBrowserRecording={onStopBrowserRecording}
      onSubmit={onSubmit}
      onToggleVoice={onToggleVoice}
      overflowBadgeCount={overflowBadgeCount}
      overflowKeys={overflowKeys}
      overflowPopoverOpen={overflowPopoverOpen}
      polishDisabled={polishDisabled}
      polishing={polishing}
      recording={recording}
      selectedConnectors={selectedConnectors}
      selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
      selectedModelTriggerLabel={modelPicker.selectedModelTriggerLabel}
      sessionMode={sessionMode}
      sessionModes={sessionModes}
      setInlinePicker={setInlinePicker}
      setOverflowPopoverOpen={setOverflowPopoverOpen}
      setShortcutOpen={setShortcutOpen}
      setUploadOpen={setUploadOpen}
      settingsLockedHint={settingsLockedHint}
      shortcutOpen={shortcutOpen}
      showConnectorPicker={showConnectorPicker}
      showExpertPicker={showExpertPicker}
      showKnowledgePicker={showKnowledgePicker}
      showManagedModes={showManagedModes}
      showModePicker={showModePicker}
      showModelPicker={showModelPicker}
      showOverflowMenu={showOverflowMenu}
      showSkillPicker={showSkillPicker}
      showSubagentPicker={showSubagentPicker}
      t={t}
      threadId={threadId}
      transcribing={transcribing}
      uploadOpen={uploadOpen}
      uploading={uploading}
      useCompactControls={useCompactControls}
      voiceHoldToTalk={voiceHoldToTalk}
    />
  );
}
