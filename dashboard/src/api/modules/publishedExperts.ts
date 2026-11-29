import { request } from "../request";
import type { AgentRuntimeApiFields } from "../../utils/agentRuntimeConfig";
import type { ResourceVisibilityMode } from "./userGroups";

export interface PublishedExpert {
  id: string;
  slug: string;
  name: string;
  description: string;
  created_by: string;
  creator_username: string | null;
  source_agent_id: string | null;
  icon_name: string | null;
  icon_url?: string | null;
  color: string | null;
  skill_count?: number;
  /** Who can see and install the template. */
  visibility?: ResourceVisibilityMode;
  /** Granted groups; only returned to the creator and admins. */
  group_ids?: string[];
  created_at: string;
  updated_at: string;
  welcome_message?: { zh?: string; en?: string };
  quick_prompts?: {
    title?: { zh?: string; en?: string };
    description?: { zh?: string; en?: string };
    prompt?: { zh?: string; en?: string };
    color?: string;
    icon_name?: string | null;
  }[];
}

export interface PublishExpertBody {
  name: string;
  description?: string;
  slug?: string;
  welcome_message?: { zh?: string; en?: string };
  visibility?: ResourceVisibilityMode;
  group_ids?: string[];
}

export type RefreshPublishedExpertBody = PublishExpertBody;

export interface InstallPublishedExpertBody extends AgentRuntimeApiFields {
  name: string;
  description?: string;
  providers?: string[];
  default_model?: string;
  backend?: Record<string, unknown>;
  skill_package_ids?: string[];
  knowledge_base_ids?: string[];
  mcp_servers?: string[];
  color?: string;
  welcome_message?: string;
  compaction?: {
    enabled?: boolean | null;
    trigger_fraction?: number | null;
    keep_fraction?: number | null;
    trim_tokens?: number | null;
  } | null;
  enable_trajectory?: boolean;
  file_overrides?: { name: string; content: string }[];
  omit_files?: string[];
  hub_skills?: {
    skill_name: string;
    display_name?: string;
    icon_url?: string;
    label?: { zh?: string; en?: string };
    summary?: { zh?: string; en?: string };
  }[];
  copy_skills?: { agent_id: string; slug: string }[];
  visibility?: "owner" | "all" | "groups";
  group_ids?: string[];
  quick_prompts?: {
    title: { zh?: string; en?: string };
    description: { zh?: string; en?: string };
    prompt: { zh?: string; en?: string };
    color?: string;
    icon_name?: string | null;
  }[];
}

export interface InstalledPublishedExpert {
  agent_id: string;
  name: string;
  description: string | null;
  state: string;
  published_expert_id: string;
  bootstrap_pending: boolean;
  hub_skill_errors?: string[];
  copy_skill_errors?: string[];
}

const publishedPath = (expertId: string) =>
  `/experts/published/${encodeURIComponent(expertId)}`;

export const publishedExpertsApi = {
  list: () => request<PublishedExpert[]>("/experts/published"),

  publish: (agentId: string, body: PublishExpertBody) =>
    request<PublishedExpert>(
      `/agents/${encodeURIComponent(agentId)}/publish-expert`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  refresh: (expertId: string, body?: RefreshPublishedExpertBody) =>
    request<PublishedExpert>(`${publishedPath(expertId)}/refresh`, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    }),

  unpublish: (expertId: string) =>
    request<void>(publishedPath(expertId), { method: "DELETE" }),

  install: (expertId: string, body: InstallPublishedExpertBody) =>
    request<InstalledPublishedExpert>(`${publishedPath(expertId)}/install`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
