import "../experts.css";
import { workspaceApi } from "../../../api/modules/workspace";
import { isNotFoundApiError } from "../../../utils/apiError";
import { type OctopAgent } from "../../../context/AgentContext";
import { type ConversationMode } from "../../Chat/utils/conversationMode";
import {
  type AgentCompactionFormValues,
  type AgentRuntimeApiFields,
  type AgentRuntimeFormValues,
} from "../../../utils/agentRuntimeConfig";
import {
  mergeWelcomeIntoManifest,
  parseManifestObject,
  resolveWelcomeManifestPaths,
  type WelcomeConfigData,
} from "./welcomeManifest";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";

export interface AgentDetail extends AgentRuntimeApiFields {
  id: string;
  name: string;
  description: string | null;
  default_model: string | null;
  color?: string | null;
  icon_url?: string | null;
  compaction?: AgentCompactionFormValues | null;
  welcome_message?: string | null;
  is_shared?: boolean;
  visibility?: ResourceVisibilityMode | null;
  group_ids?: string[];
  knowledge_base_ids?: string[];
  mcp_servers?: string[];
  skill_package_ids?: string[];
  config?: Record<string, unknown>;
}

export interface SkillSummary {
  slug?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  kind?: "builtin" | "workspace";
  emoji?: string;
  icon_url?: string;
  corrupt?: boolean;
  error?: string;
}

export interface SubagentSummary {
  slug: string;
  name: string;
  description?: string;
  path: string;
  emoji?: string;
}

export function workspaceSkills(skills: SkillSummary[]): SkillSummary[] {
  return skills.filter((s) => s.kind !== "builtin");
}

export function subagentFilePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

export interface EditFormValues extends AgentRuntimeFormValues {
  name: string;
  description: string;
  welcome_message?: string;
  default_model: string;
  conversation_mode: ConversationMode;
  backend_choice: string;
  composite_default: string;
  root_dir?: string;
  workspace_dir?: string;
  enable_trajectory?: boolean;
  knowledge_base_ids?: string[];
  mcp_servers?: string[];
  skill_package_ids?: string[];
  runner?: string;
  permission_mode?: boolean;
  session_mode?: string;
}

export interface EditAgentDrawerProps {
  open: boolean;
  agent: OctopAgent | null;
  onClose: () => void;
  onSaved: (
    updated: Pick<
      OctopAgent,
      | "agent_id"
      | "name"
      | "description"
      | "default_model"
      | "is_shared"
      | "color"
      | "icon_url"
    >,
  ) => void;
}

export interface EditAgentDrawerBodyProps {
  agent: OctopAgent;
  onClose: () => void;
  onSaved: EditAgentDrawerProps["onSaved"];
  onSaveReady: (save: () => Promise<void>) => void;
  onSavingChange: (saving: boolean) => void;
}

/**
 * Merge page-config fields into the existing workspace manifest.json under the
 * agent's system directory (e.g. ``.octop/manifest.json`` or ``.claude/manifest.json``
 * for managed experts). Missing file → start from {}. Invalid JSON is refused so
 * we do not clobber a hand-edited manifest.
 */
export async function persistWelcomeManifest(
  agentId: string,
  data: WelcomeConfigData,
  systemFilesPath?: unknown,
): Promise<"ok" | "invalid-json"> {
  const { primary, readPaths } = resolveWelcomeManifestPaths(systemFilesPath);
  let existing: Record<string, unknown> = {};
  for (const candidate of readPaths) {
    try {
      const file = await workspaceApi.readWorkspaceFile(agentId, candidate);
      const parsed = parseManifestObject(file.content ?? "");
      if (!parsed.ok) return "invalid-json";
      existing = parsed.value;
      break;
    } catch (err) {
      if (!isNotFoundApiError(err)) throw err;
    }
  }
  const merged = mergeWelcomeIntoManifest(existing, data);
  await workspaceApi.createWorkspaceFile(
    agentId,
    primary,
    JSON.stringify(merged, null, 2),
  );
  return "ok";
}
