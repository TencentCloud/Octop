import { noop } from "es-toolkit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ArrowUp, ChevronDown, Sparkles, Square } from "lucide-react";
import {
  Kbd,
  Popover,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  cn,
} from "@octop/ui";
import type { AcpSessionMode } from "@/api/modules/acp";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { UserPreferences } from "@/api/modules/preferences";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ResolvedModel } from "@/api/types";
import type { SlashMenuGroup } from "@/utils/slashCategories";
import { modelOptionValue } from "@/utils/modelOptions";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import {
  mentionedExpertIds,
  mentionedSubagentSlugs,
} from "../utils/expertMention";
import { parseSkillSlugsInText } from "../utils/skillSlash";
import { buildChatInputMenus } from "./buildChatInputMenus";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import { ProjectComposerPlusMenu } from "./ProjectComposerPlusMenu";
import type { SessionArtifactItem } from "./ComposerArtifactPicker";
import { useChatModelPicker } from "./useChatModelPicker";
import {
  MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
  MOBILE_OVERFLOW_ITEM_CLASS,
  MOBILE_OVERFLOW_ITEM_MAIN_CLASS,
  MOBILE_OVERFLOW_ITEM_META_CLASS,
  PlusMenuCount,
  REASONING_CHOICE_ACTIVE_CLASS,
  REASONING_CHOICE_CLASS,
  REASONING_SECTION_LABEL_CLASS,
  SPIN_ICON_CLASS,
  resolveModelLogo,
  type CompactPickerKey,
} from "./chatInputActionsStyles";

interface ProjectComposerActionBarProps {
  isMobile: boolean;
  isStreaming: boolean;
  isTeam?: boolean;
  disabled?: boolean;
  canSend: boolean;
  text: string;
  uploading: boolean;
  agentId?: string | null;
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
  onInsertSkillCommand?: (slug: string) => void;
  availableExperts?: ChatAgentOption[];
  onInsertExpertMention?: (agent: ChatAgentOption) => void;
  availableSubagents?: AgentSubagentSummary[];
  onInsertSubagentMention?: (subagent: AgentSubagentSummary) => void;
  slashPickerGroups: SlashMenuGroup<SlashMenuItem>[] | null;
  slashMenuItems: SlashMenuItem[];
  onSlashShortcutSelect: (command: string) => void;
  managed?: boolean;
  sessionArtifacts?: SessionArtifactItem[];
  isRemoteOffline?: boolean;
  onImageSelect: () => void;
  onFileSelect: () => void;
  onFolderSelect: () => void;
  onSelectArtifact?: (path: string, filename: string, isDir?: boolean) => void;
  onTriggerMentionFile?: () => void;
  onTriggerCommand?: () => void;
  onCancel: () => void;
  onSubmit: () => void;
}

export function ProjectComposerActionBar({
  isMobile,
  isStreaming,
  isTeam = false,
  disabled = false,
  canSend,
  text,
  uploading,
  agentId,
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
  sessionArtifacts,
  isRemoteOffline = false,
  onImageSelect,
  onFileSelect,
  onFolderSelect,
  onSelectArtifact,
  onTriggerMentionFile,
  onTriggerCommand,
  onCancel,
  onSubmit,
}: ProjectComposerActionBarProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const skillDisplayName = useSkillDisplayName();
  const remoteManaged = Boolean(agentId?.startsWith("bridge:"));

  const [plusOpen, setPlusOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [compactPicker, setCompactPicker] = useState<CompactPickerKey | null>(
    null,
  );

  const settingsLockedHint = lockThreadSettings
    ? t("chat.threadSettingsOwnerOnly", "只有会话创建人可以改模型和审批设置")
    : undefined;
  const modelChange = lockThreadSettings ? undefined : onModelChange;
  const reasoningChange = lockThreadSettings ? undefined : onReasoningChange;
  const modeChange = lockThreadSettings ? undefined : onConversationModeChange;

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
  const showManagedModes =
    managed && (sessionModes?.length ?? 0) > 0 && Boolean(onSessionModeChange);
  const showModePicker =
    showManagedModes || (!managed && Boolean(onConversationModeChange));
  const activeSessionMode = sessionModes?.find(
    (mode) => mode.id === sessionMode,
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
  const badgeCount =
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

  const activeModel = useMemo(
    () =>
      selectedModel
        ? ((availableModels ?? []).find(
            (m) => modelOptionValue(m) === selectedModel,
          ) ?? null)
        : null,
    [availableModels, selectedModel],
  );

  const activeReasoningEffortLabel = useMemo(() => {
    if (!activeModel?.reasoning_config) return null;
    if (activeModel.reasoning_config.adapter === "status_only") return null;
    if (reasoningMode === "disabled") return null;
    const trimmed = reasoningEffort?.trim();
    if (!trimmed) return null;
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }, [activeModel, reasoningEffort, reasoningMode]);

  const resetModelPicker = () => {
    modelPicker.setReasoningModelRef(null);
    modelPicker.setModelQuery("");
  };

  const closeCompactPicker = () => {
    setCompactPicker(null);
    resetModelPicker();
  };

  const closePlusMenu = () => {
    setPlusOpen(false);
    setModelOpen(false);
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
    browserLastRecordingId: null,
    browserRecording: false,
    browserReplayBusy: false,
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
    onPolish: noop,
    onReasoningChange,
    onReplayBrowserRecording: undefined,
    onSessionModeChange,
    onSlashShortcutSelect: (cmd) => {
      closePlusMenu();
      onSlashShortcutSelect(cmd);
    },
    onStartBrowserRecording: undefined,
    onStopBrowserRecording: undefined,
    openCompactPicker,
    polishDisabled: true,
    polishing: false,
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
    setShortcutOpen: noop,
    settingsLockedHint,
    showConnectorPicker,
    showExpertPicker,
    showKnowledgePicker,
    showManagedModes,
    showModePicker,
    showModelPicker: false,
    showSkillPicker,
    showSubagentPicker,
    slashMenuItems,
    slashPickerGroups,
    t,
    useCompactControls: true,
  });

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
    artifact: t("upload.addArtifact", "添加产物…"),
  };

  const isStopButton = isStreaming && !canSend;
  const sendDisabled = !isStopButton && !canSend;
  const hideSendTooltip = sendDisabled || (!isStopButton && !isStreaming);
  const sendTooltipTitle = hideSendTooltip ? null : isStopButton ? (
    isTeam ? (
      t("chat.stopTeamHint", {
        defaultValue: "停止本轮生成；已开始的成员回复可能仍会继续推送",
      })
    ) : (
      t("chat.stop", "Stop")
    )
  ) : (
    <div className="flex flex-col gap-1 text-xs">
      <span className="inline-flex items-center gap-1.5">
        <Kbd keys="enter" />
        {t("chat.queue.enterTooltip", "可排队发送")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Kbd keys={["mod", "enter"]} />
        {t("chat.steer.enterTooltip", "可立即发送")}
      </span>
    </div>
  );

  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      <div className="flex items-center">
        <ProjectComposerPlusMenu
          t={t}
          language={i18n.language}
          isMobile={isMobile}
          disabled={disabled}
          uploading={uploading}
          managed={managed}
          lockThreadSettings={lockThreadSettings}
          settingsLockedHint={settingsLockedHint}
          plusOpen={plusOpen}
          setPlusOpen={setPlusOpen}
          compactPicker={compactPicker}
          openCompactPicker={openCompactPicker}
          closeCompactPicker={closeCompactPicker}
          compactPickerTitle={compactPickerTitle}
          renderPickerBody={menus.renderPickerBody}
          ModeIcon={menus.ModeIcon}
          showModePicker={showModePicker}
          showManagedModes={showManagedModes}
          sessionModes={sessionModes}
          activeSessionMode={activeSessionMode}
          sessionMode={sessionMode}
          conversationMode={conversationMode}
          onConversationModeChange={modeChange}
          onSessionModeChange={onSessionModeChange}
          showConnectorPicker={showConnectorPicker}
          selectedConnectorCount={selectedConnectors.length}
          showKnowledgePicker={showKnowledgePicker}
          selectedKnowledgeCount={selectedKnowledgeBaseIds.length}
          showSkillPicker={showSkillPicker}
          activeSkillCount={activeSkillSlugs.length}
          showExpertPicker={showExpertPicker}
          mentionedExpertCount={mentionedExperts.length}
          showSubagentPicker={showSubagentPicker}
          mentionedSubagentCount={mentionedSubagents.length}
          badgeCount={badgeCount}
          agentId={agentId}
          sessionArtifacts={sessionArtifacts}
          isRemoteOffline={isRemoteOffline}
          onImageSelect={onImageSelect}
          onFileSelect={onFileSelect}
          onFolderSelect={onFolderSelect}
          onSelectArtifact={onSelectArtifact}
          onTriggerMentionFile={onTriggerMentionFile}
          onTriggerCommand={onTriggerCommand}
        />
      </div>

      <div className="flex min-w-0 items-center gap-2">
        {showModelPicker && (
          <Popover
            trigger="click"
            placement="topRight"
            arrow={false}
            overlayPadding="none"
            open={modelOpen}
            onOpenChange={(open) => {
              if (lockThreadSettings && open) return;
              setModelOpen(open);
              if (!open) resetModelPicker();
            }}
            content={
              <div className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(400px,var(--available-height,calc(100vh-16px)))] w-max min-w-0 max-w-[min(calc(100vw-32px),var(--available-width,calc(100vw-32px)))] flex-col overflow-hidden">
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:min-h-0 *:flex-1">
                  {menus.renderPickerBody("model")}
                </div>
              </div>
            }
          >
            <button
              type="button"
              disabled={lockThreadSettings}
              title={settingsLockedHint}
              data-testid="project-composer-model-trigger"
              className="inline-flex h-7 max-w-64 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-left transition-colors hover:bg-accent/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {activeModel ? (
                <img
                  src={resolveModelLogo(activeModel)}
                  alt=""
                  className="size-4 shrink-0 rounded-xs object-contain"
                />
              ) : (
                <Sparkles size={14} className="shrink-0 text-primary" />
              )}
              <span className="flex min-w-0 items-center text-[13px]">
                <span className="truncate font-medium text-foreground">
                  {modelPicker.selectedModelTriggerLabel}
                </span>
                {activeReasoningEffortLabel && (
                  <span className="shrink-0 whitespace-pre font-normal text-muted-foreground">
                    {` · ${activeReasoningEffortLabel}`}
                  </span>
                )}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </Popover>
        )}

        <TooltipProvider delay={400}>
          <Tooltip open={hideSendTooltip ? false : undefined}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-testid="project-composer-send"
                  disabled={sendDisabled}
                  onClick={isStopButton ? onCancel : onSubmit}
                  aria-label={
                    isStopButton
                      ? t("chat.stop", "Stop")
                      : isStreaming
                        ? t("chat.queue.action")
                        : t("chat.send", "Send")
                  }
                  className={cn(
                    "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-[background-color,color,transform] duration-200 ease-out outline-none active:enabled:scale-95 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2",
                    isStopButton
                      ? "border-transparent bg-black text-white hover:bg-black/80 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/85 dark:hover:text-black"
                      : canSend
                        ? "border-transparent bg-black text-white hover:bg-black/80 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/85 dark:hover:text-black"
                        : "border-transparent bg-[#cccccc] text-white dark:bg-white/15 dark:text-white/50",
                  )}
                >
                  {isStopButton ? (
                    <Square
                      size={12}
                      fill="currentColor"
                      data-project-icon-keep
                    />
                  ) : (
                    <ArrowUp size={16} strokeWidth={2} data-project-icon-keep />
                  )}
                </button>
              }
            />
            <TooltipContent side="top" sideOffset={6}>
              {sendTooltipTitle}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
}
