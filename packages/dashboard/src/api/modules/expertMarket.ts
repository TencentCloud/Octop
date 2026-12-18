import { request } from "../request";
import type { AgentRuntimeApiFields } from "../../utils/agentRuntimeConfig";

export interface LocalizedText {
  zh?: string;
  en?: string;
}

export interface ExpertMarketQuickPrompt {
  title: LocalizedText;
  description: LocalizedText;
  prompt: LocalizedText;
  color?: string;
  icon_name?: string | null;
}

export interface MarketExpert {
  id: string;
  slug: string;
  label: LocalizedText;
  description: LocalizedText;
  scene?: string;
  sub_scene?: string;
  icon_url?: string | null;
  icon_name?: string | null;
  color?: string | null;
  skill_slugs?: string[];
  skill_count?: number;
  source?: string;
  /** True when this card is a template that ships with Octop. */
  featured?: boolean;
  content?: LocalizedText;
  quick_prompts?: ExpertMarketQuickPrompt[];
  task_examples?: { zh?: string[]; en?: string[] } | null;
}

export interface ExpertHubListResponse {
  items: MarketExpert[];
  scenes: string[];
}

export interface CreateMarketExpertResponse {
  id: number | string;
  agent_id: string;
  user_id: number;
  name: string;
  description?: string | null;
  default_model?: string | null;
  state: string;
  expert_id: string;
  icon_name?: string | null;
  icon_url?: string | null;
  color?: string | null;
  market: {
    source: string;
    kind: string;
    slug: string;
    welcome_enrichment: "pending" | "skipped" | "succeeded" | "failed" | string;
  };
  bootstrap_pending: boolean;
  hub_skill_errors?: string[];
  copy_skill_errors?: string[];
}

export interface CreateMarketExpertBody extends AgentRuntimeApiFields {
  name?: string;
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
  quick_prompts?: ExpertMarketQuickPrompt[];
}

function hubListPath(query: string, scene: string, skillset = false): string {
  const params = new URLSearchParams();
  const q = query.trim();
  const s = scene.trim();
  if (q) params.set("q", q);
  if (s) params.set("scene", s);
  if (skillset) params.set("skillset", "1");
  const qs = params.toString();
  return qs ? `/experts/hub?${qs}` : "/experts/hub";
}

export const expertMarketApi = {
  list: (query: string, scene = "", options?: { skillset?: boolean }) =>
    request<ExpertHubListResponse>(
      hubListPath(query, scene, Boolean(options?.skillset)),
    ),

  get: (slug: string) =>
    request<MarketExpert>(`/experts/hub/${encodeURIComponent(slug)}`),

  install: (slug: string, body: CreateMarketExpertBody = {}) =>
    request<CreateMarketExpertResponse>(
      `/experts/hub/${encodeURIComponent(slug)}/install`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),
};
