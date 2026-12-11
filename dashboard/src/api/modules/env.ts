import { request } from "../request";
import type { EnvVar } from "../types";

export const envsApi = {
  listEnvs: () => request<EnvVar[]>("/envs"),

  /** Batch save – full replacement of all env vars. */
  batchSaveEnvs: (envs: Record<string, string>) =>
    request<EnvVar[]>("/envs", {
      method: "PUT",
      body: JSON.stringify(envs),
    }),

  /** Replace the per-key descriptions shown in the list (#3316). */
  saveEnvDescriptions: (descriptions: Record<string, string>) =>
    request<EnvVar[]>("/envs/descriptions", {
      method: "PUT",
      body: JSON.stringify(descriptions),
    }),

  deleteEnv: (key: string) =>
    request<EnvVar[]>(`/envs/${encodeURIComponent(key)}`, {
      method: "DELETE",
    }),
};

// For backward compatibility
export const envApi = envsApi;
