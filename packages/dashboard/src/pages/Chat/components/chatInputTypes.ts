import type {
  ChangeEvent,
  ComponentType,
  DragEvent,
  ClipboardEvent,
  KeyboardEvent,
  MutableRefObject,
  ReactNode,
  RefObject,
} from "react";
import type { i18n as I18nInstance, TFunction } from "i18next";
import type { NavigateFunction } from "react-router-dom";
import type { AcpSessionMode } from "@/api/modules/acp";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { UserPreferences } from "@/api/modules/preferences";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ResolvedModel, ReasoningCapability } from "@/api/types";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import type { SlashMenuGroup } from "@/utils/slashCategories";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { ChatAttachment } from "../hooks/useChat";
import type {
  EnqueueChatItemInput,
  QueuedChatItem,
} from "../hooks/useChatMessageQueue";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import type { MentionPick } from "./MentionPickerMenu";
import type { ChatAgentOption } from "./ExpertAgentAvatar";
import type { CompactPickerKey } from "./ChatInputActionsRow";

export type ChatConnectorItem = {
  mcp_server_name: string;
  label: string;
  kind: string;
  avatar_icon?: string | null;
  avatar_url?: string | null;
};

export interface ChatInputBodyProps {
  agentId?: string | null;
  attachedFooter?: ReactNode;
  attachments: ChatAttachment[];
  availableConnectors?: ChatConnectorItem[];
  availableExperts: ChatAgentOption[];
  availableKnowledgeBases?: KnowledgeBase[];
  availableModels?: ResolvedModel[];
  availableSkills?: SkillSpec[];
  availableSubagents?: AgentSubagentSummary[];
  browserLastRecordingId?: string | null;
  browserRecording?: boolean;
  browserReplayBusy?: boolean;
  canSend: boolean;
  contextMaxTokens: number;
  contextUsedTokens: number | null;
  conversationMode?: "ask" | "plan" | "craft";
  decisionSaved: number;
  defaultModel?: string | null;
  disabled?: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  filesError: "need_agent" | "failed" | null;
  filesLoading: boolean;
  filesTruncated: boolean;
  folderInputRef: RefObject<HTMLInputElement | null>;
  handleDragEnter: (event: DragEvent<HTMLDivElement>) => void;
  handleDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  handleDragOver: (event: DragEvent<HTMLDivElement>) => void;
  handleDrop: (event: DragEvent<HTMLDivElement>) => void;
  handleFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleFileSelect: () => void;
  handleFolderSelect: () => void;
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  handleMentionSelect: (item: MentionPick) => void;
  handlePaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  handlePolish: () => Promise<void>;
  handleReclaimQueued: (id: string) => void;
  handleSlashSelect: (command: string) => void;
  handleTextChange: (val: string) => void;
  hitlPolicy?: HitlSessionPolicy;
  holdSend?: boolean;
  insertExpertMention: (agent: ChatAgentOption) => void;
  insertSkillCommand: (slug: string) => void;
  insertSubagentMention: (subagent: AgentSubagentSummary) => void;
  isMobile: boolean;
  isStreaming: boolean;
  isTeam?: boolean;
  leading?: ReactNode;
  lockThreadSettings?: boolean;
  managed?: boolean;
  mentionAgents: ChatAgentOption[];
  mentionItems: MentionPick[];
  mentionMenuIndex: number;
  mentionMenuOpen: boolean;
  mentionQuery: string;
  modelReasoning?: UserPreferences["model_reasoning"];
  onCancel: () => void;
  onConnectorsChange?: (names: string[]) => void;
  onConversationModeChange?: (mode: "ask" | "plan" | "craft") => void;
  onHitlPolicyChange?: (policy: HitlSessionPolicy) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  onModelChange?: (model: string | null) => void;
  onModelReasoningChange?: (
    modelReasoning: UserPreferences["model_reasoning"],
  ) => void;
  onNewChat: () => void;
  onQueue?: (item: EnqueueChatItemInput) => "ok" | "empty" | "full";
  onReasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  onReclaimQueued?: (id: string) => QueuedChatItem | null;
  onRemoveQueued?: (id: string) => void;
  onReplayBrowserRecording?: () => void;
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  onSessionModeChange?: (modeId: string) => void;
  onStartBrowserRecording?: () => void;
  onSteerQueued?: (id: string) => void;
  onStopBrowserRecording?: () => void;
  placeholder?: string;
  polishing: boolean;
  queuedItems: QueuedChatItem[];
  realtimeVoice: boolean;
  reasoningEffort?: string | null;
  reasoningMode?: "auto" | "enabled" | "disabled";
  recording: boolean;
  removeAttachment: (index: number) => void;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  selectedModel?: string | null;
  sessionMode?: string;
  sessionModes?: AcpSessionMode[];
  setMentionMenuIndex: (index: number) => void;
  setSlashMenuIndex: (index: number) => void;
  shellRef: RefObject<HTMLDivElement | null>;
  showDrop: boolean;
  slashMenuFlat: SlashMenuItem[];
  slashMenuGroups: SlashMenuGroup<SlashMenuItem>[] | null;
  slashMenuIndex: number;
  slashMenuItems: SlashMenuItem[];
  slashMenuOpen: boolean;
  slashPickerGroups: SlashMenuGroup<SlashMenuItem>[] | null;
  startVoice: () => Promise<void> | void;
  stopVoice: () => Promise<void> | void;
  submitMessage: () => void;
  t: TFunction;
  taskDock?: ReactNode;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  threadId?: string | null;
  toggleVoice: () => void;
  transcribing: boolean;
  uploading: boolean;
  userHasEditedRef: MutableRefObject<boolean>;
}

export interface BuildChatInputMenusParams {
  MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS: string;
  MOBILE_OVERFLOW_ITEM_CLASS: string;
  MOBILE_OVERFLOW_ITEM_MAIN_CLASS: string;
  MOBILE_OVERFLOW_ITEM_META_CLASS: string;
  PlusMenuCount: ComponentType<{ count: number; className?: string }>;
  REASONING_CHOICE_ACTIVE_CLASS: string;
  REASONING_CHOICE_CLASS: string;
  REASONING_SECTION_LABEL_CLASS: string;
  SPIN_ICON_CLASS: string;
  activeReasoningEffort: string | null;
  activeReasoningMode: "auto" | "enabled" | "disabled";
  activeSessionMode: AcpSessionMode | undefined;
  activeSkillSlugs: string[];
  applyModelReasoningChange: (
    nextMode: "auto" | "enabled" | "disabled",
    nextEffort: string | null,
  ) => void;
  autoHint?: string;
  autoLabel: string;
  availableConnectors?: ChatConnectorItem[];
  availableExperts?: ChatAgentOption[];
  availableKnowledgeBases?: KnowledgeBase[];
  availableSkills?: SkillSpec[];
  availableSubagents?: AgentSubagentSummary[];
  browserLastRecordingId?: string | null;
  browserRecording?: boolean;
  browserReplayBusy?: boolean;
  closePlusMenu: () => void;
  compactPicker: CompactPickerKey | null;
  conversationMode: "ask" | "plan" | "craft";
  disabled?: boolean;
  filteredModels?: ResolvedModel[];
  groupedFilteredModels: Array<{
    key: string;
    provider_name: string;
    provider_kind: string;
    providerLabel: string;
    models: ResolvedModel[];
  }>;
  handleExpertSelect: (agent: ChatAgentOption) => void;
  handleSubagentSelect: (subagent: AgentSubagentSummary) => void;
  i18n: I18nInstance;
  isStreaming: boolean;
  lockThreadSettings: boolean;
  managed: boolean;
  mentionedExperts: string[];
  mentionedSubagents: string[];
  modeChange?: (mode: "ask" | "plan" | "craft") => void;
  modelChange?: (model: string | null) => void;
  modelQuery: string;
  navigate: NavigateFunction;
  onConnectorsChange?: (names: string[]) => void;
  onFileSelect: () => void;
  onFolderSelect: () => void;
  onInsertSkillCommand?: (slug: string) => void;
  onKnowledgeBaseIdsChange?: (ids: string[]) => void;
  onPolish: () => void;
  onReasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  onReplayBrowserRecording?: () => void;
  onSessionModeChange?: (modeId: string) => void;
  onSlashShortcutSelect: (command: string) => void;
  onStartBrowserRecording?: () => void;
  onStopBrowserRecording?: () => void;
  openCompactPicker: (key: CompactPickerKey) => void;
  openModelReasoning: (modelRef: string) => void;
  polishDisabled: boolean;
  polishing: boolean;
  preferredModelRef?: string | null;
  reasoningChange?: (
    mode: "auto" | "enabled" | "disabled",
    effort: string | null,
  ) => void;
  reasoningEffort: string | null;
  reasoningMode: "auto" | "enabled" | "disabled";
  reasoningModeLabel: (mode: "auto" | "enabled" | "disabled") => string;
  reasoningModel: ResolvedModel | undefined;
  reasoningModelCapability: ReasoningCapability | null | undefined;
  reasoningSummary: (model: ResolvedModel, active: boolean) => string | null;
  remoteManaged: boolean;
  resolveModelLogo: (model: {
    provider_name: string;
    provider_kind: string;
  }) => string;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  selectedModel?: string | null;
  selectedModelTriggerLabel: string;
  sessionMode: string;
  sessionModes?: AcpSessionMode[];
  setModelQuery: (query: string) => void;
  setReasoningModelRef: (ref: string | null) => void;
  setShortcutOpen: (open: boolean) => void;
  settingsLockedHint?: string;
  showAutoModel: boolean;
  showConnectorPicker: boolean;
  showExpertPicker: boolean;
  showKnowledgePicker: boolean;
  showManagedModes: boolean;
  showModePicker: boolean;
  showModelPicker: boolean;
  showSkillPicker: boolean;
  showSubagentPicker: boolean;
  slashMenuItems: SlashMenuItem[];
  slashPickerGroups: SlashMenuGroup<SlashMenuItem>[] | null;
  t: TFunction;
  useCompactControls: boolean;
}

export interface ChatInputActionsBarProps {
  ModeIcon: ComponentType<{ size?: number; strokeWidth?: number }>;
  NEW_CHAT_BTN_CLASS: string;
  PLUS_MENU_ITEM_CLASS: string;
  PLUS_MENU_SUBTRIGGER_CLASS: string;
  PLUS_MENU_SUBTRIGGER_MAIN_CLASS: string;
  PlusMenuCount: ComponentType<{ count: number; className?: string }>;
  SECONDARY_BTN_ACTIVE_CLASS: string;
  SECONDARY_BTN_CLASS: string;
  SECONDARY_BTN_RECORDING_CLASS: string;
  SEND_BTN_CLASS: string;
  SPIN_ICON_CLASS: string;
  _sttAvailable: boolean;
  actionsRowRef: RefObject<HTMLDivElement | null>;
  activeSessionMode: AcpSessionMode | undefined;
  activeSkillSlugs: string[];
  agentId?: string | null;
  browserLastRecordingId?: string | null;
  browserRecording: boolean;
  browserReplayBusy: boolean;
  canSend: boolean;
  closeCompactPicker: () => void;
  closePlusMenu: () => void;
  compactPicker: CompactPickerKey | null;
  compactPickerTitle: Record<CompactPickerKey, string>;
  contextMaxTokens: number;
  contextUsedTokens: number | null;
  conversationMode: "ask" | "plan" | "craft";
  decisionSaved: number;
  disabled?: boolean;
  flattenOverflow: boolean;
  handleVoicePressEnd: () => void;
  handleVoicePressStart: () => void;
  hitlChange?: (policy: HitlSessionPolicy) => void;
  hitlPolicy?: HitlSessionPolicy;
  i18n: I18nInstance;
  inlinePicker: CompactPickerKey | null;
  isCompact: boolean;
  isMobile: boolean;
  isStreaming: boolean;
  isTeam: boolean;
  lockThreadSettings: boolean;
  managed: boolean;
  mentionedExperts: string[];
  mentionedSubagents: string[];
  onCancel: () => void;
  onCompact?: () => void;
  onHitlPolicyChange?: (policy: HitlSessionPolicy) => void;
  onNewChat: () => void;
  onPolish: () => void;
  onReplayBrowserRecording?: () => void;
  onStartBrowserRecording?: () => void;
  onStopBrowserRecording?: () => void;
  onSubmit: () => void;
  onToggleVoice: () => void;
  overflowBadgeCount: number;
  overflowKeys: CompactPickerKey[];
  overflowPopoverOpen: boolean;
  polishDisabled: boolean;
  polishing: boolean;
  recording: boolean;
  renderPickerBody: (key: CompactPickerKey) => ReactNode;
  renderPlusMenu: () => ReactNode;
  renderUploadMenu: (onClose: () => void) => ReactNode;
  selectedConnectors: string[];
  selectedKnowledgeBaseIds: string[];
  selectedModelTriggerLabel: string;
  sessionMode: string;
  sessionModes?: AcpSessionMode[];
  setInlinePicker: (key: CompactPickerKey | null) => void;
  setOverflowPopoverOpen: (open: boolean) => void;
  setShortcutOpen: (open: boolean) => void;
  setUploadOpen: (open: boolean) => void;
  settingsLockedHint?: string;
  shortcutMenu: ReactNode;
  shortcutOpen: boolean;
  showConnectorPicker: boolean;
  showExpertPicker: boolean;
  showKnowledgePicker: boolean;
  showManagedModes: boolean;
  showModePicker: boolean;
  showModelPicker: boolean;
  showOverflowMenu: boolean;
  showSkillPicker: boolean;
  showSubagentPicker: boolean;
  t: TFunction;
  threadId?: string | null;
  transcribing: boolean;
  uploadOpen: boolean;
  uploading: boolean;
  useCompactControls: boolean;
  voiceHoldToTalk: boolean;
}
