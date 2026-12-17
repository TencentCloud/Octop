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
 * Merge page-config fields into the existing workspace .octop/manifest.json.
 * Missing file → start from {}. Invalid JSON is refused so we do not
 * clobber a hand-edited manifest.
 */
export async function persistWelcomeManifest(
  agentId: string,
  data: WelcomeConfigData,
): Promise<"ok" | "invalid-json"> {
  let existing: Record<string, unknown> = {};
  try {
    const file = await workspaceApi.readWorkspaceFile(
      agentId,
      "/.octop/manifest.json",
    );
    const parsed = parseManifestObject(file.content ?? "");
    if (!parsed.ok) return "invalid-json";
    existing = parsed.value;
  } catch (err) {
    if (!isNotFoundApiError(err)) throw err;
    // Legacy agents may still keep welcome metadata at workspace root.
    try {
      const legacy = await workspaceApi.readWorkspaceFile(
        agentId,
        "/manifest.json",
      );
      const parsed = parseManifestObject(legacy.content ?? "");
      if (!parsed.ok) return "invalid-json";
      existing = parsed.value;
    } catch (legacyErr) {
      if (!isNotFoundApiError(legacyErr)) throw legacyErr;
    }
  }
  const merged = mergeWelcomeIntoManifest(existing, data);
  await workspaceApi.createWorkspaceFile(
    agentId,
    "/.octop/manifest.json",
    JSON.stringify(merged, null, 2),
  );
  return "ok";
}
