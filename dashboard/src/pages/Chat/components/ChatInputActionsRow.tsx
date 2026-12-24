import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { Tooltip, Popover } from "antd";
import cx from "classnames";
import { message } from "@/utils/antdMessage";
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
import styles from "../index.module.less";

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
const PICKER_PANEL_TARGET_HEIGHT = 400;
const PICKER_PANEL_VIEWPORT_GUTTER = 16;

function capPickerPanelHeight(menuHeight: number): number {
  const available = window.innerHeight - PICKER_PANEL_VIEWPORT_GUTTER;
  return Math.max(menuHeight, Math.min(PICKER_PANEL_TARGET_HEIGHT, available));
}

function PlusMenuCount({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span className={cx(styles.mobileOverflowItemCount, className)}>
      <span className={styles.mobileOverflowItemCountText}>{count}</span>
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
  const [plusMenuEl, setPlusMenuEl] = useState<HTMLDivElement | null>(null);
  const [plusPanelEl, setPlusPanelEl] = useState<HTMLDivElement | null>(null);
  const [plusPanelMaxHeight, setPlusPanelMaxHeight] = useState<number | null>(
    null,
  );
  const [plusPanelAlignBottom, setPlusPanelAlignBottom] = useState(false);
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

  useLayoutEffect(() => {
    if (!plusMenuEl || isMobile) {
      setPlusPanelMaxHeight(null);
      setPlusPanelAlignBottom(false);
      return;
    }
    const sync = () => {
      const menuH = Math.round(plusMenuEl.getBoundingClientRect().height);
      if (menuH > 0) {
        const capped = capPickerPanelHeight(menuH);
        setPlusPanelMaxHeight((prev) => (prev === capped ? prev : capped));
      }
      if (!plusPanelEl) {
        setPlusPanelAlignBottom(false);
        return;
      }
      const panelH = plusPanelEl.getBoundingClientRect().height;
      if (menuH > 0 && panelH > 0) {
        setPlusPanelAlignBottom(panelH > menuH);
      }
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(plusMenuEl);
    if (plusPanelEl) observer.observe(plusPanelEl);
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [plusMenuEl, plusPanelEl, isMobile]);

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
    <div className={styles.reasoningMenuPanel}>
      <div className={styles.reasoningMenuHeader}>
        <button
          type="button"
          className={styles.reasoningMenuBack}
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
        <div className={styles.reasoningStatusRow}>
          <Brain size={16} />
          <span>{t("chat.reasoningAlways", "始终推理")}</span>
          <Check size={16} />
        </div>
      ) : (
        <>
          <div className={styles.reasoningMenuSectionLabel}>
            {t("chat.reasoningMode", "思考模式")}
          </div>
          {(reasoningModelCapability.toggle
            ? (["auto", "enabled", "disabled"] as const)
            : (["auto", "enabled"] as const)
          ).map((mode) => (
            <button
              key={mode}
              type="button"
              className={cx(
                styles.reasoningMenuChoice,
                activeReasoningMode === mode &&
                  styles.reasoningMenuChoiceActive,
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
              <div className={styles.reasoningMenuDivider} />
              <div className={styles.reasoningMenuSectionLabel}>
                {t("chat.reasoningEffort", "思考强度")}
              </div>
              {reasoningModelCapability.efforts.map((effort) => (
                <button
                  key={effort}
                  type="button"
                  className={cx(
                    styles.reasoningMenuChoice,
                    activeReasoningEffort === effort &&
                      styles.reasoningMenuChoiceActive,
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
    <div className={styles.modelPickerPanel}>
      {!reasoningMenu && (
        <div className={styles.modelMenuColumn}>
          <div className={styles.skillPickerSearch}>
            <input
              type="search"
              className={styles.skillPickerSearchInput}
              placeholder={t("chat.modelPickerSearch", "Search models")}
              value={modelQuery}
              onChange={(event) => setModelQuery(event.target.value)}
            />
            <Search
              size={15}
              className={styles.skillPickerSearchIcon}
              aria-hidden
            />
          </div>
          <div className={styles.modelMenu}>
            {showAutoModel ? (
              <button
                type="button"
                className={cx(
                  styles.modelMenuItem,
                  !selectedModel && styles.modelMenuItemActive,
                )}
                onClick={() => {
                  modelChange?.(null);
                  closePlusMenu();
                }}
              >
                <span className={styles.modelMenuTitle}>
                  <Route size={16} aria-hidden />
                  <span className={styles.modelMenuLabel}>{autoLabel}</span>
                </span>
                <span className={styles.modelMenuHint}>{autoHint}</span>
              </button>
            ) : null}
            {groupedFilteredModels.map((group) => (
              <div
                key={group.key}
                className={styles.modelMenuGroup}
                role="group"
                aria-label={group.providerLabel}
              >
                <div className={styles.modelMenuGroupHeader}>
                  <img
                    src={resolveModelLogo(group)}
                    alt=""
                    className={styles.modelMenuGroupIcon}
                  />
                  <span className={styles.modelMenuGroupLabel}>
                    {group.providerLabel}
                  </span>
                </div>
                {group.models.map((model) => {
                  const value = modelOptionValue(model);
                  const active = selectedModel === value;
                  const capability = model.reasoning_config;
                  const summary = reasoningSummary(model, active);
                  const modelDisplayName = model.name || model.model;
                  return (
                    <div
                      key={value}
                      className={cx(
                        styles.modelMenuRow,
                        active && styles.modelMenuItemActive,
                      )}
                    >
                      <button
                        type="button"
                        className={styles.modelMenuSelect}
                        onClick={() => {
                          modelChange?.(active ? null : value);
                          closePlusMenu();
                        }}
                      >
                        <span className={styles.modelMenuLabel}>
                          {modelDisplayName}
                        </span>
                      </button>
                      {capability && onReasoningChange && (
                        <button
                          type="button"
                          className={styles.modelMenuReasoning}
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
              </div>
            ))}
            {!showAutoModel && groupedFilteredModels.length === 0 ? (
              <div className={styles.skillPickerEmpty}>
                {t("chat.modelPickerEmpty", "No matching models")}
              </div>
            ) : null}
          </div>
          <div className={styles.modelMenuDivider} />
          <button
            type="button"
            className={cx(
              styles.modelMenuFooter,
              remoteManaged && styles.modelMenuFooterMuted,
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
    <div className={styles.shortcutPickerPanel}>
      <div className={styles.skillPickerList}>
        <SlashCommandMenu
          groups={slashPickerGroups}
          flatItems={slashMenuItems}
          activeIndex={-1}
          disabled={isStreaming || disabled}
          variant="popover"
          itemsGridClassName={styles.slashMenuGrid}
          itemClassName={styles.slashPickerItem}
          activeClassName=""
          categoryClassName={styles.slashMenuCategory}
          labelClassName={styles.skillPickerText}
          nameClassName={styles.skillPickerName}
          cmdClassName={styles.skillPickerDesc}
          iconWrapClassName={(tone) =>
            cx(
              styles.shortcutPickerIcon,
              SHORTCUT_ICON_TONE_CLASS[tone] ?? styles.shortcutPickerIconBlue,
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
    <div className={styles.mobileOverflowMenu}>
      {showModePicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "mode" && styles.mobileOverflowItemActive,
          )}
          title={settingsLockedHint}
          onClick={() => {
            if (lockThreadSettings) return;
            openCompactPicker("mode");
          }}
        >
          <span className={styles.mobileOverflowItemMain}>
            <ModeIcon size={16} />
            <span>{t("chat.conversationMode.picker")}</span>
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <span className={styles.mobileOverflowItemMetaLabel}>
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
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "model" && styles.mobileOverflowItemActive,
          )}
          title={settingsLockedHint}
          onClick={() => {
            if (lockThreadSettings) return;
            openCompactPicker("model");
          }}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Cpu size={16} />
            <span>{t("chat.selectModel", "Model")}</span>
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <span className={styles.mobileOverflowItemMetaLabel}>
              {selectedModelTriggerLabel}
            </span>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showConnectorPicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "connector" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("connector")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Link2 size={16} />
            <span>{t("connectors.chatPicker")}</span>
            <PlusMenuCount count={selectedConnectors.length} />
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showKnowledgePicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "knowledge" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("knowledge")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <BookOpen size={16} />
            <span>{t("chat.knowledgePicker")}</span>
            <PlusMenuCount count={selectedKnowledgeBaseIds.length} />
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showSkillPicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "skill" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("skill")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Sparkles size={16} />
            <span>{t("chat.skillPicker")}</span>
            <PlusMenuCount count={activeSkillSlugs.length} />
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showExpertPicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "expert" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("expert")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <GraduationCap size={16} />
            <span>{t("chat.expertPicker")}</span>
            <PlusMenuCount
              count={mentionedExperts.length}
              className={styles.mobileOverflowItemCountExpert}
            />
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {showSubagentPicker && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "subagent" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("subagent")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Bot size={16} />
            <span>{t("chat.subagentPicker")}</span>
            <PlusMenuCount
              count={mentionedSubagents.length}
              className={styles.mobileOverflowItemCountSubagent}
            />
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && !managed && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "shortcut" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("shortcut")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Zap size={16} />
            <span>{t("shortcut.title", "快捷指令")}</span>
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && (
        <button
          type="button"
          className={cx(
            styles.mobileOverflowItem,
            compactPicker === "upload" && styles.mobileOverflowItemActive,
          )}
          onClick={() => openCompactPicker("upload")}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Paperclip size={16} />
            <span>{t("upload.action", "Upload")}</span>
          </span>
          <span className={styles.mobileOverflowItemMeta}>
            <ChevronRight size={16} />
          </span>
        </button>
      )}
      {useCompactControls && (
        <button
          type="button"
          className={styles.mobileOverflowItem}
          disabled={polishDisabled}
          onClick={() => {
            onPolish();
            closePlusMenu();
          }}
        >
          <span className={styles.mobileOverflowItemMain}>
            <Wand2
              size={16}
              className={polishing ? styles.spinIcon : undefined}
            />
            <span>{t("chat.polish.tooltip")}</span>
          </span>
        </button>
      )}
      {useCompactControls &&
        (onStartBrowserRecording || onStopBrowserRecording) && (
          <button
            type="button"
            className={styles.mobileOverflowItem}
            disabled={disabled || browserReplayBusy}
            onClick={() => {
              if (browserRecording) onStopBrowserRecording?.();
              else onStartBrowserRecording?.();
              closePlusMenu();
            }}
          >
            <span className={styles.mobileOverflowItemMain}>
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
          className={styles.mobileOverflowItem}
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
          <span className={styles.mobileOverflowItemMain}>
            {browserReplayBusy ? (
              <Loader2 size={16} className={styles.spinIcon} />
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
    <div className={styles.mobileOverflowMenu} role="menu">
      <button
        type="button"
        role="menuitem"
        className={styles.mobileOverflowItem}
        onClick={() => {
          close();
          onFileSelect();
        }}
      >
        <span className={styles.mobileOverflowItemMain}>
          <FileUp size={16} />
          <span>{t("upload.files", "Files")}</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={styles.mobileOverflowItem}
        onClick={() => {
          close();
          onFolderSelect();
        }}
      >
        <span className={styles.mobileOverflowItemMain}>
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

  const renderCompactPickerContent = () =>
    compactPicker ? renderPickerBody(compactPicker) : null;

  const renderSecondaryActions = () => {
    const plusButton = (
      <button
        className={cx(
          styles.secondaryBtn,
          overflowBadgeCount > 0 && styles.secondaryBtnActive,
        )}
        type="button"
        aria-label={t("chat.composerMore", "更多工具")}
        data-testid="composer-plus"
      >
        <Plus size={18} strokeWidth={1.5} />
        {overflowBadgeCount > 0 && (
          <span className={styles.toolbarBadge}>{overflowBadgeCount}</span>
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
              overlayClassName={styles.skillPickerPopover}
              content={renderPickerBody(key)}
            >
              <Tooltip title={compactPickerTitle[key]} mouseEnterDelay={0.4}>
                <button
                  className={styles.secondaryBtn}
                  type="button"
                  aria-label={compactPickerTitle[key]}
                >
                  {overflowIcon(key)}
                </button>
              </Tooltip>
            </Popover>
          ))}
        {showOverflowMenu && (
          <Popover
            trigger="click"
            placement="topLeft"
            arrow={false}
            open={overflowPopoverOpen}
            overlayClassName={styles.plusMenuPopover}
            content={
              <div className={styles.plusFlyout}>
                {!isMobile || !compactPicker ? (
                  <div ref={setPlusMenuEl} className={styles.plusFlyoutMenu}>
                    {renderPlusMenu()}
                  </div>
                ) : null}
                {compactPicker ? (
                  <div
                    ref={isMobile ? undefined : setPlusPanelEl}
                    className={cx(
                      isMobile && styles.plusFlyoutPanelInPlace,
                      !isMobile && styles.plusFlyoutPanel,
                      !isMobile &&
                        plusPanelAlignBottom &&
                        styles.plusFlyoutPanelAlignBottom,
                    )}
                    style={
                      !isMobile && plusPanelMaxHeight
                        ? { maxHeight: plusPanelMaxHeight }
                        : undefined
                    }
                    data-testid="composer-plus-panel"
                    data-align={plusPanelAlignBottom ? "bottom" : "top"}
                  >
                    {isMobile ? (
                      <button
                        type="button"
                        className={styles.compactPickerBack}
                        onClick={closeCompactPicker}
                      >
                        <ChevronLeft size={16} />
                        <span>{compactPickerTitle[compactPicker]}</span>
                      </button>
                    ) : null}
                    <div className={styles.plusFlyoutPanelBody}>
                      {renderCompactPickerContent()}
                    </div>
                  </div>
                ) : null}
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
            overlayClassName={styles.skillPickerPopover}
            content={shortcutMenu}
          >
            <Tooltip
              title={t("shortcut.title", "快捷指令")}
              mouseEnterDelay={0.4}
            >
              <button
                className={styles.secondaryBtn}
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
            overlayClassName={styles.skillPickerPopover}
            content={renderUploadMenu(() => setUploadOpen(false))}
          >
            <Tooltip
              title={t("upload.tooltip", "Upload")}
              mouseEnterDelay={0.4}
            >
              <button
                className={styles.secondaryBtn}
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
    <div
      ref={actionsRowRef}
      className={cx(
        styles.actionsRow,
        useCompactControls && styles.actionsRowCompact,
      )}
    >
      <div className={styles.secondaryActions}>{renderSecondaryActions()}</div>
      {conversationMode !== "craft" && !isCompact ? (
        <p className={styles.modeHint} data-testid="conversation-mode-hint">
          <ModeIcon size={14} aria-hidden />
          <span>{t(`chat.conversationMode.${conversationMode}Reminder`)}</span>
        </p>
      ) : null}
      <div className={styles.inputActions}>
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
            <button
              className={styles.newChatBtn}
              onClick={onNewChat}
              type="button"
            >
              <MessageSquarePlus size={15} strokeWidth={1.6} />
            </button>
          </Tooltip>
        ) : (
          <>
            <Tooltip title={t("chatWelcome.newChat")} mouseEnterDelay={0.4}>
              <button
                className={styles.newChatBtn}
                onClick={onNewChat}
                type="button"
              >
                <MessageSquarePlus size={15} strokeWidth={1.6} />
              </button>
            </Tooltip>
            <Tooltip title={t("chat.polish.tooltip")} mouseEnterDelay={0.4}>
              <button
                className={styles.secondaryBtn}
                onClick={onPolish}
                type="button"
                disabled={polishDisabled}
              >
                <Wand2
                  size={15}
                  strokeWidth={1.6}
                  className={polishing ? styles.spinIcon : undefined}
                />
              </button>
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
            className={cx(
              styles.secondaryBtn,
              (recording || transcribing) && styles.secondaryBtnActive,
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
                className={cx(
                  styles.secondaryBtn,
                  browserRecording && styles.secondaryBtnRecording,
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
                className={cx(
                  styles.secondaryBtn,
                  browserReplayBusy && styles.secondaryBtnActive,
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
                    className={styles.spinIcon}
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
              <button
                className={styles.sendBtn}
                onClick={onSubmit}
                title={t("chat.queue.action")}
                type="button"
                aria-label={t("chat.queue.action")}
              >
                <Send
                  size={15}
                  strokeWidth={1.8}
                  style={{ transform: "translate(-0.5px, 0.5px)" }}
                />
              </button>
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
              <button
                className={styles.sendBtn}
                onClick={onCancel}
                title={
                  isTeam
                    ? t("chat.stopTeamHint", {
                        defaultValue:
                          "停止本轮生成；已开始的成员回复可能仍会继续推送",
                      })
                    : t("chat.stop", "Stop")
                }
                type="button"
                aria-label={t("chat.stop", "Stop")}
              >
                <Square size={13} strokeWidth={2} />
              </button>
            </Tooltip>
          )
        ) : (
          <button
            className={styles.sendBtn}
            onClick={onSubmit}
            disabled={!canSend}
            title={t("chat.send", "Send")}
            type="button"
          >
            <Send
              size={15}
              strokeWidth={1.8}
              style={{ transform: "translate(-0.5px, 0.5px)" }}
            />
          </button>
        )}
      </div>
    </div>
  );
}
