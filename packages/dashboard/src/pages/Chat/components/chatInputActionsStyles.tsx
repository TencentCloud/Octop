import { cn } from "@octop/ui";
import { customProviderLogo, getProviderLogo } from "@/assets/providers";
import type { AcpSessionMode } from "@/api/modules/acp";
import type { KnowledgeBase } from "@/api/modules/knowledgeBases";
import type { UserPreferences } from "@/api/modules/preferences";
import type { AgentSubagentSummary } from "@/api/modules/subagents";
import type { ResolvedModel } from "@/api/types";
import type { HitlSessionPolicy } from "@/utils/hitlSessionPolicy";
import type { SlashMenuGroup } from "@/utils/slashCategories";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import type { SlashMenuItem } from "../hooks/useSlashMentionInput";
import type { ChatAgentOption } from "./ExpertAgentAvatar";

export interface ChatInputActionsRowProps {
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

export const SECONDARY_BTN_CLASS =
  "chat-secondary-btn relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-(--octop-ease) outline-none hover:bg-(--chip) hover:text-foreground active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
export const SECONDARY_BTN_ACTIVE_CLASS =
  "text-info-foreground! bg-(--info-surface)! ring-1 ring-inset ring-info/35 hover:bg-info/20!";
export const SECONDARY_BTN_RECORDING_CLASS =
  "octop-listen-pulse text-destructive-foreground! bg-(--destructive-surface)! ring-1 ring-inset ring-destructive/35 hover:bg-destructive/20!";
export const NEW_CHAT_BTN_CLASS =
  "chat-new-chat-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-transparent bg-transparent text-muted-foreground transition-[color,background-color,box-shadow,transform] duration-150 ease-(--octop-ease) outline-none hover:bg-(--chip) hover:text-foreground active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
export const SEND_BTN_CLASS =
  "chat-send-btn octop-btn-primary inline-flex size-8 cursor-pointer items-center justify-center rounded-[10px] border-0 shadow-none transition-[opacity,background-color,box-shadow,transform,filter] duration-150 ease-(--octop-ease) outline-none active:enabled:scale-[0.95] disabled:cursor-not-allowed disabled:bg-(--chip)! disabled:text-muted-foreground! disabled:opacity-65 focus-visible:outline-2 focus-visible:outline-(--focus-accent) focus-visible:outline-offset-2";
export const MOBILE_OVERFLOW_ITEM_CLASS =
  "relative flex min-h-9 w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-left text-[13px] text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-accent active:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-45";
export const MOBILE_OVERFLOW_ITEM_ACTIVE_CLASS =
  "bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] text-primary hover:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] active:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]";
export const MOBILE_OVERFLOW_ITEM_MAIN_CLASS =
  "inline-flex flex-none items-center gap-2 whitespace-nowrap text-[13px] font-normal text-foreground [&_svg]:shrink-0";
export const PLUS_MENU_ITEM_CLASS =
  "min-h-9 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
export const PLUS_MENU_SUBTRIGGER_CLASS =
  "min-h-9 max-w-[min(320px,calc(100vw-32px))] min-w-0 rounded-[8px] px-2.5 py-2 text-[13px] leading-5";
export const PLUS_MENU_SUBTRIGGER_MAIN_CLASS =
  "inline-flex min-w-0 flex-1 items-center gap-2 font-normal text-foreground [&_svg]:shrink-0 [&>span:first-of-type]:min-w-0 [&>span:first-of-type]:truncate";
export const MOBILE_OVERFLOW_ITEM_META_CLASS =
  "inline-flex shrink-0 items-center justify-end gap-2 text-muted-foreground [&_svg]:shrink-0";
export const REASONING_CHOICE_CLASS =
  "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-left text-sm text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
export const REASONING_CHOICE_ACTIVE_CLASS =
  "bg-accent text-primary font-medium";
export const REASONING_SECTION_LABEL_CLASS =
  "px-2.5 pt-2 pb-1 text-[11px] text-muted-foreground";
export const SPIN_ICON_CLASS = "animate-[spin_0.8s_linear_infinite]";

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
  | "upload"
  | "artifact";

export type ToolbarPickerKey = Exclude<
  CompactPickerKey,
  "shortcut" | "upload" | "artifact"
>;

export function resolveModelLogo(model: {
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

export function PlusMenuCount({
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
