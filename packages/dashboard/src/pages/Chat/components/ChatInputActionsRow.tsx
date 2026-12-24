import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { cn } from "@octop/ui";
import { message } from "@/utils/message";
import { type AcpSessionMode } from "@/api/modules/acp";
import {
  preferencesApi,
  type UserPreferences,
} from "@/api/modules/preferences";
import type { ResolvedModel } from "@/api/types";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import {
  modelNameLabel,
  modelOptionLabel,
  modelOptionValue,
  providerDisplayLabel,
} from "@/utils/modelOptions";
import { customProviderLogo, getProviderLogo } from "@/assets/providers";
import type { SlashMenuGroup } from "@/utils/slashCategories";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import { isSttAvailable } from "@/hooks/useVoiceInput";
import { parseSkillSlugsInText } from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import {
  mentionedExpertIds,
  mentionedSubagentSlugs,
} from "../utils/expertMention";
import { buildChatInputMenus } from "./buildChatInputMenus";
import { ChatInputActionsBar } from "./ChatInputActionsBar";

const SECONDARY_BTN_CLASS =
  "chat-secondary-btn relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-(--octop-ease) outline-none hover:bg-(--chip) hover:text-foreground active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
const SECONDARY_BTN_ACTIVE_CLASS =
  "text-info-foreground! bg-(--info-surface)! ring-1 ring-inset ring-info/35 hover:bg-info/20!";
const SECONDARY_BTN_RECORDING_CLASS =
  "octop-listen-pulse text-destructive-foreground! bg-(--destructive-surface)! ring-1 ring-inset ring-destructive/35 hover:bg-destructive/20!";
const NEW_CHAT_BTN_CLASS =
  "chat-new-chat-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-(--octop-ease) outline-none hover:bg-(--chip) hover:text-foreground active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
const SEND_BTN_CLASS =
  "chat-send-btn octop-btn-primary inline-flex size-8 cursor-pointer items-center justify-center rounded-[10px] border-0 shadow-none transition-[opacity,background-color,box-shadow,transform,filter] duration-150 ease-(--octop-ease) outline-none active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:bg-(--chip)! disabled:text-muted-foreground! disabled:opacity-65 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
const MOBILE_OVERFLOW_ITEM_CLASS =
  "relative flex min-h-9 w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent active:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-45";
const MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS =
  "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] active:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]";
const MOBILE_OVERFLOW_ITEM_MAIN_CLASS =
  "inline-flex flex-none items-center gap-2 whitespace-nowrap text-[13px] font-normal text-foreground [&_svg]:shrink-0";
const PLUS_MENU_ITEM_CLASS =
  "min-h-9 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
const PLUS_MENU_SUBTRIGGER_CLASS =
  "min-h-9 max-w-[min(320px,calc(100vw-32px))] min-w-0 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
const PLUS_MENU_SUBTRIGGER_MAIN_CLASS =
  "inline-flex min-w-0 flex-1 items-center gap-2 font-normal text-foreground [&_svg]:shrink-0 [&>span:first-of-type]:min-w-0 [&>span:first-of-type]:truncate";
const MOBILE_OVERFLOW_ITEM_META_CLASS =
  "inline-flex shrink-0 items-center justify-end gap-2 text-muted-foreground [&_svg]:shrink-0";
const REASONING_CHOICE_CLASS =
  "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-left text-sm text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const REASONING_CHOICE_ACTIVE_CLASS = "bg-accent text-primary font-medium";
const REASONING_SECTION_LABEL_CLASS =
  "px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground";
const SPIN_ICON_CLASS = "animate-[spin_0.8s_linear_infinite]";

/** Picker opened from the composer plus menu. */
export type CompactPickerKey =
  | "mode"
  | "model"
  | "connector"
  | "knowledge"
  | "skill"
  | "expert"
  | "subagent"
  | "shortcut"
  | "upload";

type ToolbarPickerKey = Exclude<CompactPickerKey, "shortcut" | "upload">;

function resolveModelLogo(model: {
  provider_name: string;
  provider_kind: string;
}): string {
  const name = model.provider_name;
  const slug = name.toLowerCase().replace(/\s+/g, "-");
  return (
    getProviderLogo(name) ??
    getProviderLogo(name.toLowerCase()) ??
    getProviderLogo(slug) ??
    getProviderLogo(model.provider_kind) ??
    customProviderLogo
  );
}

// These browser APIs never change at runtime — compute once.
const _sttAvailable = isSttAvailable();
function PlusMenuCount({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "relative top-px inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1.25 py-0 text-[10px] leading-4 font-semibold text-primary-foreground",
        className,
      )}
    >
      <span className="[text-box:trim-both_cap_alphabetic]">{count}</span>
    </span>
  );
}

interface ChatInputActionsRowProps {
  isMobile: boolean;
  isStreaming: boolean;
  /** Team host room — stop control uses clearer wording. */
  isTeam?: boolean;
  disabled?: boolean;
  canSend: boolean;
  text: string;
  polishing: boolean;
  uploading: boolean;
  recording: boolean;
  transcribing: boolean;
  /** Realtime STT streams while held down, so the mic is press-and-hold. */
  voiceHoldToTalk?: boolean;
  onVoiceStart?: () => void;
  onVoiceStop?: () => void;
  browserRecording?: boolean;
  browserReplayBusy?: boolean;
  browserLastRecordingId?: string | null;
  onStartBrowserRecording?: () => void;
  onStopBrowserRecording?: () => void;
  onReplayBrowserRecording?: () => void;
  agentId?: string | null;
  threadId?: string | null;
  contextUsedTokens?: number | null;
  contextMaxTokens?: number;
  decisionSaved?: number;
  onCompact?: () => void;
  availableModels?: ResolvedModel[];
  selectedModel?: string | null;
  defaultModel?: string | null;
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
  onInsertSkillCommand?: (slug: string) => void;
  availableExperts?: ChatAgentOption[];
  onInsertExpertMention?: (agent: ChatAgentOption) => void;
  availableSubagents?: AgentSubagentSummary[];
  onInsertSubagentMention?: (subagent: AgentSubagentSummary) => void;
  slashPickerGroups: SlashMenuGroup<SlashMenuItem>[] | null;
  slashMenuItems: SlashMenuItem[];
  onSlashShortcutSelect: (command: string) => void;
  /** Hide mode, model, and shortcuts. Experts, subagents, connectors, and knowledge stay. */
  managed?: boolean;
  onFileSelect: () => void;
  onFolderSelect: () => void;
  onNewChat: () => void;
  onPolish: () => void;
  onToggleVoice: () => void;
  onCancel: () => void;
  onSubmit: () => void;
}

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

  const [modelQuery, setModelQuery] = useState("");

  const [preferredModelRef, setPreferredModelRef] = useState<string | null>(
    null,
  );

  const [isCompact, setIsCompact] = useState(false);

  const [shortcutOpen, setShortcutOpen] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);

  const [reasoningModelRef, setReasoningModelRef] = useState<string | null>(
    null,
  );

  const [localModelReasoning, setLocalModelReasoning] = useState<
    UserPreferences["model_reasoning"]
  >({});

  const reasoningSaveSeqRef = useRef(0);

  // Press-and-hold dictation: start on pointerdown, finish on release or when
  // the pointer slides off the button (also covers touch cancel).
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

  /** Plus-button menu (model / skills / …). */
  const [overflowPopoverOpen, setOverflowPopoverOpen] = useState(false);

  /** Picker panel opened from a plus-menu item. */
  const [compactPicker, setCompactPicker] = useState<CompactPickerKey | null>(
    null,
  );

  /** Picker opened from a toolbar button when the plus menu has fewer than 3 items. */
  const [inlinePicker, setInlinePicker] = useState<CompactPickerKey | null>(
    null,
  );

  const useCompactControls = isMobile || isCompact;

  useEffect(() => {
    if (isMobile) {
      setIsCompact(false);
      return;
    }
    const row = actionsRowRef.current;
    if (!row) return;
    // Width 0 means the row has not been laid out yet (tests, first paint).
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

  useEffect(() => {
    if (!showModelPicker) return;
    let cancelled = false;
    preferencesApi
      .get()
      .then((prefs) => {
        if (!cancelled) {
          setPreferredModelRef(prefs.preferred_model ?? null);
          setLocalModelReasoning(prefs.model_reasoning ?? {});
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showModelPicker]);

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

  // A narrow dock already folds every control into the plus menu.
  const flattenOverflow =
    !useCompactControls && overflowKeys.length > 0 && overflowKeys.length < 3;

  const showOverflowMenu =
    useCompactControls || (!flattenOverflow && overflowKeys.length > 0);

  const overflowBadgeCount =
    selectedConnectors.length +
    selectedKnowledgeBaseIds.length +
    activeSkillSlugs.length +
    mentionedExperts.length +
    mentionedSubagents.length;

  const closeCompactPicker = () => {
    setCompactPicker(null);
    setReasoningModelRef(null);
    setModelQuery("");
  };

  const closePlusMenu = () => {
    setOverflowPopoverOpen(false);
    setInlinePicker(null);
    closeCompactPicker();
  };

  const openCompactPicker = (key: CompactPickerKey) => {
    setReasoningModelRef(null);
    if (key !== "model") setModelQuery("");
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

  const reasoningModel = availableModels?.find(
    (model) => modelOptionValue(model) === reasoningModelRef,
  );

  const reasoningModelCapability = reasoningModel?.reasoning_config;

  const reasoningModeLabel = (mode: "auto" | "enabled" | "disabled") =>
    mode === "auto"
      ? t("chat.reasoningAuto", "自动")
      : mode === "enabled"
        ? t("chat.reasoningEnabled", "开启")
        : t("chat.reasoningDisabled", "关闭");

  const selectedModelTriggerLabel = selectedModel
    ? modelNameLabel(selectedModel, availableModels)
    : t("chat.modelAuto", "Auto");

  const modelQueryNormalized = modelQuery.trim().toLowerCase();

  const filteredModels = useMemo(
    () =>
      (availableModels ?? []).filter((model) => {
        if (!modelQueryNormalized) return true;
        return (
          modelOptionLabel(model)
            .toLowerCase()
            .includes(modelQueryNormalized) ||
          model.model.toLowerCase().includes(modelQueryNormalized) ||
          model.provider_name.toLowerCase().includes(modelQueryNormalized) ||
          (model.provider_display_name ?? "")
            .toLowerCase()
            .includes(modelQueryNormalized)
        );
      }),
    [availableModels, modelQueryNormalized],
  );

  const groupedFilteredModels = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        provider_name: string;
        provider_kind: string;
        providerLabel: string;
        models: ResolvedModel[];
      }
    >();
    for (const model of filteredModels) {
      const key = `${model.provider_id}:${model.provider_name}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          provider_name: model.provider_name,
          provider_kind: model.provider_kind,
          providerLabel: providerDisplayLabel(model),
          models: [],
        };
        groups.set(key, group);
      }
      group.models.push(model);
    }
    return Array.from(groups.values());
  }, [filteredModels]);

  const autoLabel = t("chat.modelAuto", "Auto");

  const preferredModel = (availableModels ?? []).find(
    (model) => modelOptionValue(model) === preferredModelRef,
  );

  const autoHint = preferredModel
    ? t("chat.modelAutoPreferredHint", {
        model: modelOptionLabel(preferredModel),
      })
    : t("chat.modelAutoHint", "Use agent default");

  const showAutoModel = !modelQueryNormalized
    ? true
    : autoLabel.toLowerCase().includes(modelQueryNormalized) ||
      autoHint.toLowerCase().includes(modelQueryNormalized);

  const effectiveModelReasoning = modelReasoning ?? localModelReasoning;

  const reasoningSummary = (model: ResolvedModel, active: boolean) => {
    const capability = model.reasoning_config;
    if (!capability) return null;
    if (capability.adapter === "status_only") {
      return t("chat.reasoningAlways", "始终推理");
    }
    if (active) {
      return reasoningMode === "disabled"
        ? reasoningModeLabel("disabled")
        : reasoningEffort || reasoningModeLabel(reasoningMode);
    }
    const saved = effectiveModelReasoning[modelOptionValue(model)];
    if (saved) {
      return saved.mode === "disabled"
        ? reasoningModeLabel("disabled")
        : saved.effort || reasoningModeLabel(saved.mode);
    }
    const defaultMode = capability.default_mode || "auto";
    return defaultMode === "disabled"
      ? reasoningModeLabel("disabled")
      : capability.default_effort || reasoningModeLabel(defaultMode);
  };

  const openModelReasoning = (modelRef: string) => {
    setReasoningModelRef(modelRef);
  };

  const isEditingSelectedModel =
    Boolean(reasoningModelRef) && reasoningModelRef === selectedModel;
  const savedReasoning = reasoningModelRef
    ? effectiveModelReasoning[reasoningModelRef]
    : undefined;
  const activeReasoningMode: "auto" | "enabled" | "disabled" =
    isEditingSelectedModel
      ? reasoningMode
      : savedReasoning?.mode ||
        reasoningModelCapability?.default_mode ||
        "auto";
  const activeReasoningEffort: string | null = isEditingSelectedModel
    ? reasoningEffort
    : savedReasoning !== undefined
      ? (savedReasoning.effort ?? null)
      : (reasoningModelCapability?.default_effort ?? null);

  const applyModelReasoningChange = (
    nextMode: "auto" | "enabled" | "disabled",
    nextEffort: string | null,
  ) => {
    if (!reasoningModelRef || lockThreadSettings) return;
    if (isEditingSelectedModel) {
      reasoningChange?.(nextMode, nextEffort);
      return;
    }
    const prevMap = effectiveModelReasoning;
    const nextMap: UserPreferences["model_reasoning"] = {
      ...prevMap,
      [reasoningModelRef]: { mode: nextMode, effort: nextEffort },
    };
    const seq = ++reasoningSaveSeqRef.current;
    setLocalModelReasoning(nextMap);
    onModelReasoningChange?.(nextMap);
    void preferencesApi
      .patch({ model_reasoning: nextMap })
      .then((prefs) => {
        if (seq !== reasoningSaveSeqRef.current) return;
        const synced = prefs.model_reasoning ?? nextMap;
        setLocalModelReasoning(synced);
        onModelReasoningChange?.(synced);
      })
      .catch(() => {
        if (seq !== reasoningSaveSeqRef.current) return;
        setLocalModelReasoning(prevMap);
        onModelReasoningChange?.(prevMap);
        message.error(t("common.saveFailed"));
      });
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
    autoHint,
    autoLabel,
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
    filteredModels,
    groupedFilteredModels,
    activeReasoningMode,
    activeReasoningEffort,
    applyModelReasoningChange,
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
    modelQuery,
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
    openModelReasoning,
    polishDisabled,
    polishing,
    preferredModelRef,
    reasoningChange,
    reasoningEffort,
    reasoningMode,
    reasoningModeLabel,
    reasoningModel,
    reasoningModelCapability,
    reasoningSummary,
    remoteManaged,
    resolveModelLogo,
    selectedConnectors,
    selectedKnowledgeBaseIds,
    selectedModel,
    selectedModelTriggerLabel,
    sessionMode,
    sessionModes,
    setModelQuery,
    setReasoningModelRef,
    setShortcutOpen,
    settingsLockedHint,
    showAutoModel,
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
      selectedModelTriggerLabel={selectedModelTriggerLabel}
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
