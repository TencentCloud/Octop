import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  Send,
  Square,
  MessageSquarePlus,
  Paperclip,
  FileUp,
  FolderUp,
  Zap,
  Link2,
  Sparkles,
  Wand2,
  Mic,
  CircleDot,
  Play,
  Loader2,
  Cpu,
  Brain,
  GraduationCap,
  BookOpen,
  Bot,
  Plus,
  Check,
  ChevronLeft,
  ChevronRight,
  Route,
  Info,
  Search,
} from "lucide-react";
import { Tooltip, Popover } from "@/ui";
import {
  cn,
  Menu,
  MenuContent,
  MenuItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
  PromptInputButton,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTools,
} from "@octop/ui";
import { message } from "@/utils/message";
import {
  catalogOffersUnattendedMode,
  type AcpSessionMode,
} from "../../../api/modules/acp";
import { acpSessionModeText } from "../../../api/modules/acp";
import {
  preferencesApi,
  type UserPreferences,
} from "../../../api/modules/preferences";
import type { ResolvedModel } from "../../../api/types";
import type { KnowledgeBase } from "../../../api/modules/knowledgeBases";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { AgentSubagentSummary } from "../../../api/modules/subagents";
import {
  modelNameLabel,
  modelOptionLabel,
  modelOptionValue,
  providerDisplayLabel,
} from "../../../utils/modelOptions";
import { customProviderLogo, getProviderLogo } from "../../../assets/providers";
import ContextWindowRing from "./ContextWindowRing";
import SkillPickerPopover from "./SkillPickerPopover";
import ExpertPickerPopover from "./ExpertPickerPopover";
import SubagentPickerPopover from "./SubagentPickerPopover";
import ConnectorPickerPopover from "./ConnectorPickerPopover";
import KnowledgePickerPopover from "./KnowledgePickerPopover";
import {
  ConversationModeMenu,
  conversationModeIcon,
} from "./ConversationModePicker";
import HitlPolicyPicker from "./HitlPolicyPicker";
import { SessionModeMenu, sessionModeIcon } from "./SessionModeMenu";
import ManagedApprovalPicker from "./ManagedApprovalPicker";
import SlashCommandMenu from "./SlashCommandMenu";
import type { SlashMenuGroup } from "../../../utils/slashCategories";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import type { HitlSessionPolicy } from "../utils/hitlSessionPolicy";
import { SHORTCUT_ICON_TONE_CLASS } from "../utils/slashShortcutStyles";
import { isSttAvailable } from "../../../hooks/useVoiceInput";
import { parseSkillSlugsInText } from "../utils/skillSlash";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import {
  mentionedExpertIds,
  mentionedSubagentSlugs,
} from "../utils/expertMention";

const SECONDARY_BTN_CLASS =
  "chat-secondary-btn relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--octop-ease)] outline-none hover:bg-[var(--chip)] hover:text-foreground active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2";
const SECONDARY_BTN_ACTIVE_CLASS =
  "!text-info-foreground !bg-[var(--info-surface)] ring-1 ring-inset ring-info/35 hover:!bg-info/20";
const SECONDARY_BTN_RECORDING_CLASS =
  "octop-listen-pulse !text-destructive-foreground !bg-[var(--destructive-surface)] ring-1 ring-inset ring-destructive/35 hover:!bg-destructive/20";
const NEW_CHAT_BTN_CLASS =
  "chat-new-chat-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--octop-ease)] outline-none hover:bg-[var(--chip)] hover:text-foreground active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2";
const SEND_BTN_CLASS =
  "chat-send-btn octop-btn-primary inline-flex size-8 cursor-pointer items-center justify-center rounded-[10px] border-0 shadow-none transition-[opacity,background-color,box-shadow,transform,filter] duration-150 ease-[var(--octop-ease)] outline-none active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:!bg-[var(--chip)] disabled:!text-muted-foreground disabled:opacity-65 focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-2";
const MOBILE_OVERFLOW_ITEM_CLASS =
  "relative flex min-h-9 w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground active:bg-accent active:text-accent-foreground";
const MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS =
  "bg-primary/10 text-foreground hover:bg-primary/15 active:bg-primary/15";
const MOBILE_OVERFLOW_ITEM_MAIN_CLASS =
  "inline-flex flex-none items-center gap-2 whitespace-nowrap text-[13px] font-normal text-foreground [&_svg]:shrink-0";
const PLUS_MENU_ITEM_CLASS = "min-h-9 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
const PLUS_MENU_SUBTRIGGER_CLASS =
  "min-h-9 max-w-[min(320px,calc(100vw-32px))] min-w-0 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
const PLUS_MENU_SUBTRIGGER_MAIN_CLASS =
  "inline-flex min-w-0 flex-1 items-center gap-2 font-normal text-foreground [&_svg]:shrink-0 [&>span:first-of-type]:min-w-0 [&>span:first-of-type]:truncate";
const MOBILE_OVERFLOW_ITEM_META_CLASS =
  "inline-flex shrink-0 items-center justify-end gap-2 text-muted-foreground [&_svg]:shrink-0";
const REASONING_CHOICE_CLASS =
  "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground";
const REASONING_CHOICE_ACTIVE_CLASS = "bg-accent text-primary font-medium";
const REASONING_SECTION_LABEL_CLASS =
  "px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground";
const SPIN_ICON_CLASS = "animate-[spin_0.8s_linear_infinite]";

/** Picker opened from the composer plus menu. */
type CompactPickerKey =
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
        "relative top-px inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-[5px] py-0 text-[10px] leading-4 font-semibold text-primary-foreground",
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
    ? savedReasoning.effort ?? null
    : reasoningModelCapability?.default_effort ?? null;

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

  const reasoningMenu = reasoningModelCapability ? (
    <div className="max-h-[280px] w-[220px] min-w-[8rem] overflow-y-auto p-1 group-[]/flyout:max-h-none group-[]/flyout:w-full group-[]/flyout:min-w-0 group-[]/flyout:overflow-auto">
      <div className="flex min-h-[34px] items-center gap-1 overflow-hidden px-2 py-1.5 text-sm font-semibold text-foreground [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap">
        <button
          type="button"
          className="-ml-1.5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-muted-foreground hover:bg-accent"
          onClick={() => setReasoningModelRef(null)}
          aria-label={t("common.back", "返回")}
        >
          <ChevronLeft size={16} />
        </button>
        {reasoningModel ? (
          <div className={styles.reasoningMenuTitle}>
            <span className={styles.reasoningMenuModelName}>
              {reasoningModel.name || reasoningModel.model}
            </span>
            <span className={styles.reasoningMenuProviderName}>
              {providerDisplayLabel(reasoningModel)}
            </span>
          </div>
        ) : null}
      </div>
      {reasoningModelCapability.adapter === "status_only" ? (
        <div className="flex w-full items-center justify-start gap-2 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm text-primary [&_span]:flex-1">
          <Brain size={16} />
          <span>{t("chat.reasoningAlways", "始终推理")}</span>
          <Check size={16} />
        </div>
      ) : (
        <>
          <div className={REASONING_SECTION_LABEL_CLASS}>
            {t("chat.reasoningMode", "思考模式")}
          </div>
          {(reasoningModelCapability.toggle
            ? (["auto", "enabled", "disabled"] as const)
            : (["auto", "enabled"] as const)
          ).map((mode) => (
            <button
              key={mode}
              type="button"
              className={cn(
                REASONING_CHOICE_CLASS,
                reasoningMode === mode && REASONING_CHOICE_ACTIVE_CLASS,
              )}
              onClick={() =>
                applyModelReasoningChange(mode, activeReasoningEffort)
              }
            >
              <span>{reasoningModeLabel(mode)}</span>
              {activeReasoningMode === mode && <Check size={16} />}
            </button>
          ))}
          {reasoningModelCapability.efforts.length > 0 && (
            <>
              <div className="mx-1 mt-[5px] mb-0 h-px bg-[var(--border)]" />
              <div className={REASONING_SECTION_LABEL_CLASS}>
                {t("chat.reasoningEffort", "思考强度")}
              </div>
              {reasoningModelCapability.efforts.map((effort) => (
                <button
                  key={effort}
                  type="button"
                  className={cn(
                    REASONING_CHOICE_CLASS,
                    reasoningEffort === effort && REASONING_CHOICE_ACTIVE_CLASS,
                  )}
                  onClick={() =>
                    applyModelReasoningChange(
                      activeReasoningMode === "disabled"
                        ? "enabled"
                        : activeReasoningMode,
                      effort,
                    )
                  }
                >
                  <span>{effort}</span>
                  {activeReasoningEffort === effort && <Check size={16} />}
                </button>
              ))}
            </>
          )}
        </>
      )}
    </div>
  ) : null;

  const modelMenu = (
    <div className="flex max-w-[min(620px,calc(100vw-32px))] items-stretch p-1 group-[]/flyout:box-border group-[]/flyout:flex-col group-[]/flyout:min-w-[8rem] group-[]/flyout:max-w-[min(440px,calc(100vw-48px))] group-[]/flyout:p-0">
      {!reasoningMenu && (
        <div className="flex min-w-[8rem] max-w-[min(440px,calc(100vw-32px))] flex-col group-[]/flyout:min-h-0 group-[]/flyout:min-w-0 group-[]/flyout:max-w-none">
          <div className="relative border-b border-border px-2 py-1.5 group-[]/flyout:shrink-0">
            <input
              type="search"
              className="w-full border-0 bg-transparent pr-[26px] text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
              placeholder={t("chat.modelPickerSearch", "Search models")}
              value={modelQuery}
              onChange={(event) => setModelQuery(event.target.value)}
            />
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
          </div>
          <div className="flex max-h-[280px] min-w-[8rem] max-w-[min(440px,calc(100vw-32px))] flex-col gap-0.5 overflow-y-auto pt-1 group-[]/flyout:min-h-0 group-[]/flyout:min-w-0 group-[]/flyout:max-w-none group-[]/flyout:max-h-none group-[]/flyout:flex-1">
            {showAutoModel ? (
              <button
                type="button"
                className={cn(
                  "relative flex w-full cursor-pointer select-none flex-col items-start gap-0.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent",
                  !selectedModel &&
                    "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary",
                )}
                onClick={() => {
                  modelChange?.(null);
                  closePlusMenu();
                }}
              >
                <span className="flex items-center gap-2">
                  <Route size={16} aria-hidden />
                  <span
                    className={cn(
                      "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                      !selectedModel && "text-primary",
                    )}
                  >
                    {autoLabel}
                  </span>
                </span>
                <span className="pl-6 text-[11px] text-muted-foreground">
                  {autoHint}
                </span>
              </button>
            ) : null}
            {filteredModels.map((model) => {
              const value = modelOptionValue(model);
              const active = selectedModel === value;
              const capability = model.reasoning_config;
              const summary = reasoningSummary(model, active);
              return (
                <div
                  key={value}
                  className={cn(
                    "flex w-full items-stretch rounded-sm transition-colors hover:bg-accent",
                    active &&
                      "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary",
                  )}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent py-1.5 pr-1.5 pl-2 text-left text-sm"
                    onClick={() => {
                      modelChange?.(active ? null : value);
                      closePlusMenu();
                    }}
                  >
                    <img
                      src={resolveModelLogo(model)}
                      alt=""
                      className="size-4 shrink-0 rounded-[3px] object-contain"
                    />
                    <Tooltip
                      title={modelOptionLabel(model)}
                      mouseEnterDelay={0.4}
                      placement="top"
                    >
                      <span
                        className={cn(
                          "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-medium text-foreground group-[]/flyout:[word-break:normal]",
                          active && "text-primary",
                        )}
                      >
                        {modelOptionLabel(model)}
                      </span>
                    </Tooltip>
                  </button>
                  <button
                    type="button"
                    className={cn(
                      "my-1 mr-1 inline-flex w-7 flex-none cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent text-muted-foreground hover:text-primary focus-visible:text-primary disabled:cursor-default disabled:opacity-60",
                      preferredModelRef === value && "text-primary",
                    )}
                    aria-label={
                      preferredModelRef === value
                        ? t("models.clearPreferred")
                        : t("models.setAsPreferred")
                    }
                    disabled={preferredBusy}
                    onClick={() =>
                      void togglePreferredModel(value, modelOptionLabel(model))
                    }
                  >
                    <Star
                      size={14}
                      fill={
                        preferredModelRef === value ? "currentColor" : "none"
                      }
                    />
                  </button>
                  {capability && onReasoningChange && (
                    <button
                      type="button"
                      className="inline-flex max-w-[116px] shrink-0 cursor-pointer items-center justify-end gap-1 border-0 bg-transparent py-2 pr-2 pl-1 text-[11px] text-muted-foreground hover:text-primary focus-visible:rounded-[6px] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap"
                      onClick={() => openModelReasoning(value)}
                      aria-label={`${modelOptionLabel(model)} ${t(
                        "chat.reasoningMode",
                        "思考模式",
                      )}`}
                    >
                      <Brain size={14} />
                      {summary && <span>{summary}</span>}
                      {capability.adapter !== "status_only" && (
                        <ChevronRight size={15} />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
            {!showAutoModel && filteredModels.length === 0 ? (
              <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                {t("chat.modelPickerEmpty", "No matching models")}
              </div>
            ) : null}
          </div>
          <div className="my-1 h-px w-full bg-[var(--border)] group-[]/flyout:shrink-0" />
          <button
            type="button"
            className={cn(
              "flex w-full cursor-pointer select-none items-center justify-center gap-1.5 rounded-sm border-0 bg-transparent px-2 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground group-[]/flyout:shrink-0",
              remoteManaged &&
                "cursor-default text-muted-foreground hover:bg-transparent hover:text-muted-foreground",
            )}
            onClick={() => {
              if (remoteManaged) {
                message.info(t("chat.remoteExpert.manageToast"));
                return;
              }
              closePlusMenu();
              navigate("/admin/models");
            }}
          >
            {remoteManaged ? (
              <Info size={15} aria-hidden />
            ) : (
              <Cpu size={15} aria-hidden />
            )}
            <span>
              {remoteManaged
                ? t("chat.remoteExpert.manageOnPeer")
                : t("chat.modelPickerManage")}
            </span>
          </button>
        </div>
      )}
      {reasoningMenu}
    </div>
  );

  const shortcutMenu = (
    <div className="flex w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-[12px] bg-card">
      <div className="max-h-[300px] overflow-y-auto px-2 py-1.5">
        <SlashCommandMenu
          groups={slashPickerGroups}
          flatItems={slashMenuItems}
          activeIndex={-1}
          disabled={isStreaming || disabled}
          variant="popover"
          itemsGridClassName="grid grid-cols-2 gap-x-1.5 gap-y-[3px] px-0.5 pt-0 pb-1 min-[520px]:grid-cols-3"
          itemClassName="flex min-w-0 cursor-pointer items-start gap-1.5 rounded-sm border-0 bg-transparent px-1.5 py-[5px] text-left transition-[background] duration-150 ease-[ease] hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
          activeClassName=""
          categoryClassName="col-span-full px-1 pt-[5px] pb-[3px] text-[10px] font-semibold tracking-[0.04em] text-muted-foreground uppercase [&:not(:first-child)]:mt-0 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border [&:not(:first-child)]:pt-1.5"
          labelClassName="flex min-w-0 flex-1 flex-col gap-0.5"
          nameClassName="overflow-hidden text-ellipsis whitespace-nowrap text-[12px] leading-[1.3] font-medium text-foreground"
          cmdClassName="overflow-hidden text-ellipsis whitespace-nowrap text-[10px] leading-[1.25] text-muted-foreground"
          iconWrapClassName={(tone) =>
            cn(
              "inline-flex size-[26px] shrink-0 items-center justify-center rounded-[7px] leading-none",
              SHORTCUT_ICON_TONE_CLASS[tone] ?? SHORTCUT_ICON_TONE_CLASS.blue,
            )
          }
          onSelect={(command) => {
            setShortcutOpen(false);
            closePlusMenu();
            onSlashShortcutSelect(command);
          }}
          onHover={() => undefined}
        />
      </div>
    </div>
  );

  const ModeIcon = showManagedModes
    ? sessionModeIcon(sessionMode)
    : conversationModeIcon(conversationMode);

  const renderPlusMenu = () => (
    <div className="flex w-full flex-col gap-0.5 p-1.5">
      {showModePicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "mode" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          title={settingsLockedHint}
          onClick={() => {
            if (lockThreadSettings) return;
            openCompactPicker("mode");
          }}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <ModeIcon size={16} />
            <span>{t("chat.conversationMode.picker")}</span>
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <span className="max-w-[88px] overflow-hidden text-ellipsis whitespace-nowrap">
              {showManagedModes
                ? activeSessionMode
                  ? acpSessionModeText(activeSessionMode, i18n.language, "name")
                  : sessionMode
                : t(`chat.conversationMode.${conversationMode}`)}
            </span>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showModelPicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "model" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          title={settingsLockedHint}
          onClick={() => {
            if (lockThreadSettings) return;
            openCompactPicker("model");
          }}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Cpu size={16} />
            <span>{t("chat.selectModel", "Model")}</span>
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <Tooltip title={selectedModelTriggerLabel} mouseEnterDelay={0.4}>
              <span className="max-w-[88px] overflow-hidden text-ellipsis whitespace-nowrap">
                {selectedModelTriggerLabel}
              </span>
            </Tooltip>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showConnectorPicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "connector" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("connector")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Link2 size={16} />
            <span>{t("connectors.chatPicker")}</span>
            <PlusMenuCount count={selectedConnectors.length} />
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showKnowledgePicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "knowledge" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("knowledge")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <BookOpen size={16} />
            <span>{t("chat.knowledgePicker")}</span>
            <PlusMenuCount count={selectedKnowledgeBaseIds.length} />
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showSkillPicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "skill" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("skill")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Sparkles size={16} />
            <span>{t("chat.skillPicker")}</span>
            <PlusMenuCount count={activeSkillSlugs.length} />
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showExpertPicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "expert" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("expert")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <GraduationCap size={16} />
            <span>{t("chat.expertPicker")}</span>
            <PlusMenuCount
              count={mentionedExperts.length}
              className="bg-[#d97706]"
            />
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showSubagentPicker && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "subagent" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("subagent")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Bot size={16} />
            <span>{t("chat.subagentPicker")}</span>
            <PlusMenuCount
              count={mentionedSubagents.length}
              className="bg-[#0d9488]"
            />
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && !managed && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "shortcut" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("shortcut")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Zap size={16} />
            <span>{t("shortcut.title", "快捷指令")}</span>
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && (
        <button
          type="button"
          className={cn(
            MOBILE_OVERFLOW_ITEM_CLASS,
            compactPicker === "upload" && MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS,
          )}
          onClick={() => openCompactPicker("upload")}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Paperclip size={16} />
            <span>{t("upload.action", "Upload")}</span>
          </span>
          <span className={MOBILE_OVERFLOW_ITEM_META_CLASS}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && (
        <button
          type="button"
          className={MOBILE_OVERFLOW_ITEM_CLASS}
          disabled={polishDisabled}
          onClick={() => {
            onPolish();
            closePlusMenu();
          }}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            <Wand2
              size={16}
              className={polishing ? SPIN_ICON_CLASS : undefined}
            />
            <span>{t("chat.polish.tooltip")}</span>
          </span>
        </button>
      )}
      {useCompactControls &&
        (onStartBrowserRecording || onStopBrowserRecording) && (
          <button
            type="button"
            className={MOBILE_OVERFLOW_ITEM_CLASS}
            disabled={disabled || browserReplayBusy}
            onClick={() => {
              if (browserRecording) onStopBrowserRecording?.();
              else onStartBrowserRecording?.();
              closePlusMenu();
            }}
          >
            <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
              {browserRecording ? (
                <Square size={16} />
              ) : (
                <CircleDot size={16} />
              )}
              <span>
                {browserRecording
                  ? t("browser.recordReplay.stop", "停止浏览器录制")
                  : t("browser.recordReplay.start", "开始浏览器录制")}
              </span>
            </span>
          </button>
        )}
      {useCompactControls && onReplayBrowserRecording && (
        <button
          type="button"
          className={MOBILE_OVERFLOW_ITEM_CLASS}
          disabled={
            disabled ||
            browserRecording ||
            browserReplayBusy ||
            !browserLastRecordingId
          }
          onClick={() => {
            onReplayBrowserRecording();
            closePlusMenu();
          }}
        >
          <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
            {browserReplayBusy ? (
              <Loader2 size={16} className={SPIN_ICON_CLASS} />
            ) : (
              <Play size={16} />
            )}
            <span>
              {browserLastRecordingId
                ? t("browser.recordReplay.replay", "回放最近一次浏览器录制")
                : t(
                    "browser.recordReplay.noRecording",
                    "请先完成一次浏览器录制",
                  )}
            </span>
          </span>
        </button>
      )}
    </div>
  );

  const renderUploadMenu = (close: () => void) => (
    <div className="flex w-full flex-col gap-0.5 p-1.5" role="menu">
      <button
        type="button"
        role="menuitem"
        className={MOBILE_OVERFLOW_ITEM_CLASS}
        onClick={() => {
          close();
          onFileSelect();
        }}
      >
        <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
          <FileUp size={16} />
          <span>{t("upload.files", "Files")}</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={MOBILE_OVERFLOW_ITEM_CLASS}
        onClick={() => {
          close();
          onFolderSelect();
        }}
      >
        <span className={MOBILE_OVERFLOW_ITEM_MAIN_CLASS}>
          <FolderUp size={16} />
          <span>{t("upload.folder", "Folder")}</span>
        </span>
      </button>
    </div>
  );

  const renderPickerBody = (key: CompactPickerKey) => {
    switch (key) {
      case "mode":
        return showManagedModes ? (
          <SessionModeMenu
            modes={sessionModes ?? []}
            modeId={sessionMode}
            language={i18n.language}
            onChange={(modeId) => {
              onSessionModeChange?.(modeId);
              closePlusMenu();
            }}
          />
        ) : (
          <ConversationModeMenu
            conversationMode={conversationMode}
            onChange={(mode) => {
              modeChange?.(mode);
              closePlusMenu();
            }}
          />
        );
      case "model":
        return modelMenu;
      case "connector":
        return (
          <ConnectorPickerPopover
            connectors={availableConnectors ?? []}
            selectedConnectors={selectedConnectors}
            onConnectorsChange={onConnectorsChange!}
            onNavigateAway={closePlusMenu}
          />
        );
      case "knowledge":
        return (
          <KnowledgePickerPopover
            knowledgeBases={availableKnowledgeBases ?? []}
            selectedKnowledgeBaseIds={selectedKnowledgeBaseIds}
            onKnowledgeBaseIdsChange={onKnowledgeBaseIdsChange!}
            onNavigateAway={closePlusMenu}
            remoteManaged={remoteManaged}
          />
        );
      case "skill":
        return (
          <SkillPickerPopover
            skills={availableSkills ?? []}
            activeSlugs={activeSkillSlugs}
            onSelectSkill={(slug) => {
              onInsertSkillCommand?.(slug);
              closePlusMenu();
            }}
            onNavigateAway={closePlusMenu}
            remoteManaged={remoteManaged}
          />
        );
      case "expert":
        return (
          <ExpertPickerPopover
            agents={availableExperts ?? []}
            selectedAgentIds={mentionedExperts}
            onSelect={handleExpertSelect}
            onNavigateAway={closePlusMenu}
            remoteManaged={remoteManaged}
          />
        );
      case "subagent":
        return (
          <SubagentPickerPopover
            subagents={availableSubagents ?? []}
            selectedSlugs={mentionedSubagents}
            onSelect={handleSubagentSelect}
            onNavigateAway={closePlusMenu}
            remoteManaged={remoteManaged}
          />
        );
      case "shortcut":
        return shortcutMenu;
      case "upload":
        return renderUploadMenu(closePlusMenu);
      default:
        return null;
    }
  };

  const renderDesktopSubContent = (key: CompactPickerKey) => (
    <MenuSubContent
      className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(400px,calc(100vh-16px))] w-max min-w-0 max-w-[calc(100vw-48px)] flex-col overflow-hidden"
      data-testid="composer-plus-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden [&>*]:min-h-0 [&>*]:flex-1">
        {renderPickerBody(key)}
      </div>
    </MenuSubContent>
  );

  const renderDesktopPlusMenuItems = () => (
    <>
      {showModePicker && (
        <MenuSub>
          <MenuSubTrigger
            className={PLUS_MENU_SUBTRIGGER_CLASS}
            disabled={lockThreadSettings}
            title={settingsLockedHint}
          >
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <ModeIcon size={16} />
              <span>{t("chat.conversationMode.picker")}</span>
            </span>
            <span className="max-w-[88px] shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-right text-xs text-muted-foreground">
              {showManagedModes
                ? activeSessionMode
                  ? acpSessionModeText(activeSessionMode, i18n.language, "name")
                  : sessionMode
                : t(`chat.conversationMode.${conversationMode}`)}
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("mode")}
        </MenuSub>
      )}
      {showModelPicker && (
        <MenuSub>
          <MenuSubTrigger
            className={PLUS_MENU_SUBTRIGGER_CLASS}
            disabled={lockThreadSettings}
            title={settingsLockedHint}
          >
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Cpu size={16} />
              <span>{t("chat.selectModel", "Model")}</span>
            </span>
            <Tooltip title={selectedModelTriggerLabel} mouseEnterDelay={0.4}>
              <span className="max-w-[88px] shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-right text-xs text-muted-foreground">
                {selectedModelTriggerLabel}
              </span>
            </Tooltip>
          </MenuSubTrigger>
          {renderDesktopSubContent("model")}
        </MenuSub>
      )}
      {showConnectorPicker && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Link2 size={16} />
              <span>{t("connectors.chatPicker")}</span>
              <PlusMenuCount count={selectedConnectors.length} />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("connector")}
        </MenuSub>
      )}
      {showKnowledgePicker && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <BookOpen size={16} />
              <span>{t("chat.knowledgePicker")}</span>
              <PlusMenuCount count={selectedKnowledgeBaseIds.length} />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("knowledge")}
        </MenuSub>
      )}
      {showSkillPicker && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Sparkles size={16} />
              <span>{t("chat.skillPicker")}</span>
              <PlusMenuCount count={activeSkillSlugs.length} />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("skill")}
        </MenuSub>
      )}
      {showExpertPicker && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <GraduationCap size={16} />
              <span>{t("chat.expertPicker")}</span>
              <PlusMenuCount
                count={mentionedExperts.length}
                className="bg-[#d97706]"
              />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("expert")}
        </MenuSub>
      )}
      {showSubagentPicker && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Bot size={16} />
              <span>{t("chat.subagentPicker")}</span>
              <PlusMenuCount
                count={mentionedSubagents.length}
                className="bg-[#0d9488]"
              />
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("subagent")}
        </MenuSub>
      )}
      {useCompactControls && !managed && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Zap size={16} />
              <span>{t("shortcut.title", "快捷指令")}</span>
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("shortcut")}
        </MenuSub>
      )}
      {useCompactControls && (
        <MenuSub>
          <MenuSubTrigger className={PLUS_MENU_SUBTRIGGER_CLASS}>
            <span className={PLUS_MENU_SUBTRIGGER_MAIN_CLASS}>
              <Paperclip size={16} />
              <span>{t("upload.action", "Upload")}</span>
            </span>
          </MenuSubTrigger>
          {renderDesktopSubContent("upload")}
        </MenuSub>
      )}
      {useCompactControls && (
        <MenuItem
          className={PLUS_MENU_ITEM_CLASS}
          disabled={polishDisabled}
          onClick={() => {
            onPolish();
            closePlusMenu();
          }}
        >
          <Wand2
            size={16}
            className={polishing ? SPIN_ICON_CLASS : undefined}
          />
          <span>{t("chat.polish.tooltip")}</span>
        </MenuItem>
      )}
      {useCompactControls &&
        (onStartBrowserRecording || onStopBrowserRecording) && (
          <MenuItem
            className={PLUS_MENU_ITEM_CLASS}
            disabled={disabled || browserReplayBusy}
            onClick={() => {
              if (browserRecording) onStopBrowserRecording?.();
              else onStartBrowserRecording?.();
              closePlusMenu();
            }}
          >
            {browserRecording ? <Square size={16} /> : <CircleDot size={16} />}
            <span>
              {browserRecording
                ? t("browser.recordReplay.stop", "停止浏览器录制")
                : t("browser.recordReplay.start", "开始浏览器录制")}
            </span>
          </MenuItem>
        )}
      {useCompactControls && onReplayBrowserRecording && (
        <MenuItem
          className={PLUS_MENU_ITEM_CLASS}
          disabled={
            disabled ||
            browserRecording ||
            browserReplayBusy ||
            !browserLastRecordingId
          }
          onClick={() => {
            onReplayBrowserRecording();
            closePlusMenu();
          }}
        >
          {browserReplayBusy ? (
            <Loader2 size={16} className={SPIN_ICON_CLASS} />
          ) : (
            <Play size={16} />
          )}
          <span>
            {browserLastRecordingId
              ? t("browser.recordReplay.replay", "回放最近一次浏览器录制")
              : t("browser.recordReplay.noRecording", "请先完成一次浏览器录制")}
          </span>
        </MenuItem>
      )}
    </>
  );

  const renderCompactPickerContent = () =>
    compactPicker ? renderPickerBody(compactPicker) : null;

  const renderSecondaryActions = () => {
    const plusButton = (
      <button
        className={cn(
          SECONDARY_BTN_CLASS,
          overflowBadgeCount > 0 && SECONDARY_BTN_ACTIVE_CLASS,
        )}
        type="button"
        aria-label={t("chat.composerMore", "更多工具")}
        data-testid="composer-plus"
      >
        <Plus size={18} strokeWidth={1.5} />
        {overflowBadgeCount > 0 && (
          <span className="pointer-events-none absolute -top-[3px] -right-[3px] h-[15px] min-w-[15px] rounded-full bg-[#2563eb] px-1 py-0 text-center text-[10px] leading-[15px] font-semibold text-white shadow-[0_0_0_1.5px_var(--popover)]">
            {overflowBadgeCount}
          </span>
        )}
      </button>
    );

    const overflowIcon = (key: CompactPickerKey) => {
      switch (key) {
        case "mode":
          return <ModeIcon size={16} />;
        case "model":
          return <Cpu size={16} />;
        case "connector":
          return <Link2 size={16} />;
        case "knowledge":
          return <BookOpen size={16} />;
        case "skill":
          return <Sparkles size={16} />;
        case "expert":
          return <GraduationCap size={16} />;
        case "subagent":
          return <Bot size={16} />;
        case "shortcut":
          return <Zap size={16} />;
        case "upload":
          return <Paperclip size={16} />;
      }
    };

    return (
      <>
        {flattenOverflow &&
          overflowKeys.map((key) => (
            <Popover
              key={key}
              trigger="click"
              placement="topLeft"
              arrow={false}
              open={inlinePicker === key}
              onOpenChange={(open) => setInlinePicker(open ? key : null)}
              content={renderPickerBody(key)}
            >
              <Tooltip title={compactPickerTitle[key]} mouseEnterDelay={0.4}>
                <button
                  className={SECONDARY_BTN_CLASS}
                  type="button"
                  aria-label={compactPickerTitle[key]}
                >
                  {overflowIcon(key)}
                </button>
              </Tooltip>
            </Popover>
          ))}
        {showOverflowMenu && !isMobile && (
          <Menu
            open={overflowPopoverOpen}
            onOpenChange={(open) => {
              setOverflowPopoverOpen(open);
              if (!open) closeCompactPicker();
            }}
          >
            <Tooltip
              title={t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              <MenuTrigger render={plusButton} />
            </Tooltip>
            <MenuContent
              side="top"
              align="start"
              sideOffset={6}
              className="flex w-max min-w-[260px] max-w-[min(320px,calc(100vw-32px))] flex-col gap-0.5 p-1.5"
            >
              {renderDesktopPlusMenuItems()}
            </MenuContent>
          </Menu>
        )}
        {showOverflowMenu && isMobile && (
          <Popover
            trigger="click"
            placement="topLeft"
            arrow={false}
            open={overflowPopoverOpen}
            overlayPadding="none"
            overlayClassName="overflow-hidden"
            content={
              <div className="relative w-max min-w-[260px] max-w-[min(440px,calc(100vw-32px))]">
                {!compactPicker ? (
                  <div className="h-fit w-max min-w-[260px] max-w-[min(320px,calc(100vw-32px))] overflow-hidden rounded-[inherit]">
                    {renderPlusMenu()}
                  </div>
                ) : (
                  <div
                    className="group/flyout chat-plus-flyout-panel flex h-fit max-h-[min(72vh,560px)] w-full min-w-0 max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[inherit]"
                    data-testid="composer-plus-panel"
                  >
                    <button
                      type="button"
                      className="flex min-h-10 w-full cursor-pointer items-center gap-2 border-0 border-b border-border bg-transparent px-3 py-2 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={closeCompactPicker}
                    >
                      <ChevronLeft size={16} />
                      <span>{compactPickerTitle[compactPicker]}</span>
                    </button>
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden [&>*]:min-h-0 [&>*]:flex-1">
                      {renderCompactPickerContent()}
                    </div>
                  </div>
                )}
              </div>
            }
            onOpenChange={(open) => {
              setOverflowPopoverOpen(open);
              if (!open) closeCompactPicker();
            }}
          >
            <Tooltip
              title={t("chat.composerMore", "更多工具")}
              mouseEnterDelay={0.4}
            >
              {plusButton}
            </Tooltip>
          </Popover>
        )}
        {onHitlPolicyChange &&
        managed &&
        !catalogOffersUnattendedMode(sessionModes ?? []) ? (
          <ManagedApprovalPicker
            policy={hitlPolicy ?? { mode: "ask" }}
            onChange={hitlChange ?? onHitlPolicyChange}
            disabled={lockThreadSettings}
            disabledHint={settingsLockedHint}
          />
        ) : null}
        {onHitlPolicyChange && !managed ? (
          <HitlPolicyPicker
            policy={hitlPolicy ?? { mode: "ask" }}
            onChange={hitlChange ?? onHitlPolicyChange}
            disabled={lockThreadSettings}
            disabledHint={settingsLockedHint}
          />
        ) : null}
        {!useCompactControls && !managed && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={shortcutOpen}
            onOpenChange={setShortcutOpen}
            overlayPadding="none"
            content={shortcutMenu}
          >
            <Tooltip
              title={t("shortcut.title", "快捷指令")}
              mouseEnterDelay={0.4}
            >
              <button
                className={SECONDARY_BTN_CLASS}
                type="button"
                aria-label={t("shortcut.title", "快捷指令")}
              >
                <Zap size={18} strokeWidth={1.5} />
              </button>
            </Tooltip>
          </Popover>
        )}
        {!useCompactControls && (
          <Popover
            trigger="click"
            placement="topLeft"
            open={uploadOpen}
            onOpenChange={setUploadOpen}
            overlayPadding="none"
            content={renderUploadMenu(() => setUploadOpen(false))}
          >
            <Tooltip
              title={t("upload.tooltip", "Upload")}
              mouseEnterDelay={0.4}
            >
              <button
                className={SECONDARY_BTN_CLASS}
                type="button"
                disabled={uploading}
                aria-label={t("upload.tooltip", "Upload")}
                aria-haspopup="menu"
              >
                <Paperclip size={18} strokeWidth={1.5} />
              </button>
            </Tooltip>
          </Popover>
        )}
      </>
    );
  };

  return (
    <PromptInputFooter
      ref={actionsRowRef}
      data-compact={useCompactControls ? "true" : undefined}
      className={cn(
        "chat-actions-row group/actions-row mt-1.5 items-center justify-start overflow-visible border-t-0 px-0 pt-1 pb-0 max-md:mt-1 max-md:flex-wrap max-md:gap-1 max-md:pt-1",
        useCompactControls && "flex-wrap gap-1",
      )}
    >
      <PromptInputTools className="chat-secondary-actions order-1 flex-none items-center gap-2 pr-0.5 max-md:flex-auto max-md:gap-1 max-md:overflow-x-auto max-md:overflow-y-visible max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden">
        {renderSecondaryActions()}
      </PromptInputTools>
      {conversationMode !== "craft" && !isCompact ? (
        <p
          className="chat-mode-hint pointer-events-none order-2 m-0 ml-4 inline-flex min-w-0 flex-[0_1_auto] items-center gap-1.5 overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-tight text-muted-foreground select-none group-data-[compact=true]/actions-row:order-0 group-data-[compact=true]/actions-row:ml-0 group-data-[compact=true]/actions-row:flex-[1_0_100%] group-data-[compact=true]/actions-row:pt-0 group-data-[compact=true]/actions-row:pb-0.5 max-md:order-0 max-md:ml-0 max-md:flex-[1_0_100%] max-md:pt-0 max-md:pb-0.5 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_svg]:shrink-0"
          data-testid="conversation-mode-hint"
        >
          <ModeIcon size={14} aria-hidden />
          <span>{t(`chat.conversationMode.${conversationMode}Reminder`)}</span>
        </p>
      ) : null}
      <div className="chat-input-actions order-3 ml-auto flex shrink-0 items-center gap-1.5 max-md:gap-1">
        {!managed && (
          <ContextWindowRing
            usedTokens={contextUsedTokens}
            usageEstimated={contextUsedTokens == null}
            maxTokens={contextMaxTokens}
            agentId={agentId}
            threadId={threadId}
            selectedConnectors={selectedConnectors}
            isMobile={isMobile}
            decisionSaved={decisionSaved}
            onCompact={onCompact}
            compactDisabled={isStreaming || disabled}
          />
        )}
        {/* Desktop: dedicated newChatBtn; mobile: replace polish with new-chat */}
        {useCompactControls ? (
          <Tooltip title={t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
            <PromptInputButton
              className={NEW_CHAT_BTN_CLASS}
              onClick={onNewChat}
              size="icon"
            >
              <MessageSquarePlus size={15} strokeWidth={1.6} />
            </PromptInputButton>
          </Tooltip>
        ) : (
          <>
            <Tooltip title={t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
              <PromptInputButton
                className={NEW_CHAT_BTN_CLASS}
                onClick={onNewChat}
                size="icon"
              >
                <MessageSquarePlus size={15} strokeWidth={1.6} />
              </PromptInputButton>
            </Tooltip>
            <Tooltip title={t("chat.polish.tooltip")} mouseEnterDelay={0.4}>
              <PromptInputButton
                className={SECONDARY_BTN_CLASS}
                onClick={onPolish}
                size="icon"
                disabled={polishDisabled}
              >
                <Wand2
                  size={15}
                  strokeWidth={1.6}
                  className={polishing ? SPIN_ICON_CLASS : undefined}
                />
              </PromptInputButton>
            </Tooltip>
          </>
        )}
        <Tooltip
          title={
            !_sttAvailable
              ? t("voice.sttNotAvailable", "此设备不支持语音输入（需要 HTTPS）")
              : voiceHoldToTalk
              ? recording
                ? t("voice.releaseToStop", "松开结束")
                : t("voice.holdToTalk", "按住说话")
              : recording
              ? t("voice.stopRecording", "停止录音")
              : transcribing
              ? t("voice.transcribing", "识别中…")
              : t("voice.startRecording", "语音输入")
          }
          mouseEnterDelay={0.4}
        >
          <button
            className={cn(
              SECONDARY_BTN_CLASS,
              (recording || transcribing) && SECONDARY_BTN_ACTIVE_CLASS,
            )}
            type="button"
            // Dictation only fills the composer, so it stays available while a
            // reply is still streaming.
            disabled={disabled || transcribing || !_sttAvailable}
            onClick={voiceHoldToTalk ? undefined : onToggleVoice}
            onPointerDown={
              voiceHoldToTalk
                ? (event) => {
                    event.preventDefault();
                    handleVoicePressStart();
                  }
                : undefined
            }
            onPointerUp={voiceHoldToTalk ? handleVoicePressEnd : undefined}
            onPointerLeave={voiceHoldToTalk ? handleVoicePressEnd : undefined}
            onPointerCancel={voiceHoldToTalk ? handleVoicePressEnd : undefined}
            onContextMenu={
              voiceHoldToTalk ? (event) => event.preventDefault() : undefined
            }
            style={
              voiceHoldToTalk
                ? { touchAction: "none", userSelect: "none" }
                : undefined
            }
          >
            <Mic size={18} strokeWidth={1.5} />
          </button>
        </Tooltip>
        {(onStartBrowserRecording || onStopBrowserRecording) &&
          (!useCompactControls || browserRecording) && (
            <Tooltip
              title={
                browserRecording
                  ? t("browser.recordReplay.stop", "停止浏览器录制")
                  : t("browser.recordReplay.start", "开始浏览器录制")
              }
              mouseEnterDelay={0.4}
            >
              <button
                className={cn(
                  SECONDARY_BTN_CLASS,
                  browserRecording && SECONDARY_BTN_RECORDING_CLASS,
                )}
                type="button"
                disabled={disabled || browserReplayBusy}
                onClick={
                  browserRecording
                    ? onStopBrowserRecording
                    : onStartBrowserRecording
                }
              >
                {browserRecording ? (
                  <Square size={14} strokeWidth={1.6} />
                ) : (
                  <CircleDot size={17} strokeWidth={1.5} />
                )}
              </button>
            </Tooltip>
          )}
        {onReplayBrowserRecording &&
          (!useCompactControls || browserReplayBusy) && (
            <Tooltip
              title={
                browserLastRecordingId
                  ? t("browser.recordReplay.replay", "回放最近一次浏览器录制")
                  : t(
                      "browser.recordReplay.noRecording",
                      "请先完成一次浏览器录制",
                    )
              }
              mouseEnterDelay={0.4}
            >
              <button
                className={cn(
                  SECONDARY_BTN_CLASS,
                  browserReplayBusy && SECONDARY_BTN_ACTIVE_CLASS,
                )}
                type="button"
                disabled={
                  disabled ||
                  browserRecording ||
                  browserReplayBusy ||
                  !browserLastRecordingId
                }
                onClick={onReplayBrowserRecording}
              >
                {browserReplayBusy ? (
                  <Loader2
                    size={17}
                    strokeWidth={1.5}
                    className={SPIN_ICON_CLASS}
                  />
                ) : (
                  <Play size={17} strokeWidth={1.5} />
                )}
              </button>
            </Tooltip>
          )}
        {isStreaming ? (
          canSend ? (
            // Queue into the chip bar; ↵ Steer lives on the chip row.
            <Tooltip title={t("chat.queue.action")} mouseEnterDelay={0.4}>
              <PromptInputSubmit
                status="ready"
                className={SEND_BTN_CLASS}
                onClick={onSubmit}
                title={t("chat.queue.action")}
                aria-label={t("chat.queue.action")}
              >
                <Send
                  size={15}
                  strokeWidth={1.8}
                  style={{ transform: "translate(-0.5px, 0.5px)" }}
                />
              </PromptInputSubmit>
            </Tooltip>
          ) : (
            <Tooltip
              title={
                isTeam
                  ? t("chat.stopTeamHint", {
                      defaultValue:
                        "停止本轮生成；已开始的成员回复可能仍会继续推送",
                    })
                  : t("chat.stop", "Stop")
              }
              mouseEnterDelay={0.4}
            >
              <PromptInputSubmit
                status="streaming"
                className={SEND_BTN_CLASS}
                onClick={onCancel}
                title={
                  isTeam
                    ? t("chat.stopTeamHint", {
                        defaultValue:
                          "停止本轮生成；已开始的成员回复可能仍会继续推送",
                      })
                    : t("chat.stop", "Stop")
                }
                aria-label={t("chat.stop", "Stop")}
              >
                <Square size={13} strokeWidth={2} />
              </PromptInputSubmit>
            </Tooltip>
          )
        ) : (
          <PromptInputSubmit
            status="ready"
            className={SEND_BTN_CLASS}
            onClick={onSubmit}
            disabled={!canSend}
            title={t("chat.send", "Send")}
            aria-label={t("chat.send", "Send")}
          >
            <Send
              size={15}
              strokeWidth={1.8}
              style={{ transform: "translate(-0.5px, 0.5px)" }}
            />
          </PromptInputSubmit>
        )}
      </div>
    </PromptInputFooter>
  );
}
