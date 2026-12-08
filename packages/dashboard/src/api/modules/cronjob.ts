import { request } from "../request";
import type {
  OctopCronRow,
  OctopCronCreateBody,
  OctopCronPatchBody,
} from "../types";

export interface OctopCronSettings {
  timezone: string;
}

export interface CronTaskExamples {
  zh?: string[];
  en?: string[];
}

export interface CronRunRow {
  run_id: string;
  cron_id: string;
  thread_id: string;
  status: string;
  started_at: number | null;
  finished_at: number | null;
  summary: string;
  error: string | null;
  pending_id: string | null;
  created_at: number;
  live?: boolean;
}

export interface CronRunPage {
  items: CronRunRow[];
  total: number;
  page: number;
  page_size: number;
}

export const octopCronApi = {
  settings: () => request<OctopCronSettings>("/cron/settings"),

  list: (agentId: string) => request<OctopCronRow[]>(`/agents/${agentId}/cron`),

  create: (agentId: string, body: OctopCronCreateBody) =>
    request<OctopCronRow>(`/agents/${agentId}/cron`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  get: (agentId: string, cronId: string) =>
    request<OctopCronRow>(`/agents/${agentId}/cron/${cronId}`),

  patch: (agentId: string, cronId: string, body: OctopCronPatchBody) =>
    request<OctopCronRow>(`/agents/${agentId}/cron/${cronId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  delete: (agentId: string, cronId: string) =>
    request<void>(`/agents/${agentId}/cron/${cronId}`, { method: "DELETE" }),

  runNow: (agentId: string, cronId: string) =>
    request<void>(`/agents/${agentId}/cron/${cronId}/run-now`, {
      method: "POST",
    }),

  listRuns: (agentId: string, cronId: string, page = 1, pageSize = 10) =>
    request<CronRunPage>(
      `/agents/${agentId}/cron/${cronId}/runs?page=${page}&page_size=${pageSize}`,
    ),
};
