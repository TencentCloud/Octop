import { request } from "../../../api/request";
import type { ProviderModel } from "./useProviders";

export interface TestProviderDraftParams {
  name: string;
  kind: string;
  api_key?: string;
  base_url?: string | null;
  model_id: string;
  api_mode?: "chat_completions" | "responses";
  api_fallback?: "none" | "chat_completions";
  extra_json?: string | null;
  embedding?: boolean;
  rerank?: boolean;
  /** When set, a blank api_key is read from this saved provider. */
  provider_id?: number;
}

export interface TestProviderResult {
  ok: boolean;
  latency_ms?: number;
  error?: string;
  fallback_used?: boolean;
  api_mode_used?: "chat_completions" | "responses";
}

export async function testProviderDraft(
  params: TestProviderDraftParams,
): Promise<TestProviderResult> {
  return request<TestProviderResult>("/admin/providers/test-draft", {
    method: "POST",
    body: JSON.stringify({
      name: params.name,
      kind: params.kind,
      api_key: params.api_key?.trim() || null,
      base_url: params.base_url?.trim() || null,
      model_id: params.model_id,
      api_mode: params.api_mode ?? "chat_completions",
      api_fallback: params.api_fallback ?? "none",
      extra_json: params.extra_json ?? null,
      embedding: params.embedding === true,
      rerank: params.rerank === true,
      provider_id: params.provider_id ?? null,
    }),
  });
}

export interface FetchProviderModelsParams {
  kind: string;
  api_key?: string;
  base_url?: string | null;
  extra_json?: string | null;
  name?: string | null;
  /** When set, a blank api_key is read from this saved provider. */
  provider_id?: number;
}

export interface FetchedProviderModel {
  id: string;
  name: string;
  input?: string[];
  context_window?: number;
  max_tokens?: number;
  reasoning?: boolean;
  reasoning_config?: ProviderModel["reasoning_config"];
}

export interface FetchProviderModelsResult {
  ok: boolean;
  models?: FetchedProviderModel[];
  error?: string;
}

export async function fetchProviderModels(
  params: FetchProviderModelsParams,
): Promise<FetchProviderModelsResult> {
  return request<FetchProviderModelsResult>("/admin/providers/fetch-models", {
    method: "POST",
    body: JSON.stringify({
      kind: params.kind,
      api_key: params.api_key?.trim() || null,
      base_url: params.base_url?.trim() || null,
      extra_json: params.extra_json ?? null,
      name: params.name?.trim() || null,
      provider_id: params.provider_id ?? null,
    }),
  });
}

export interface CodexOAuthStatus {
  connected: boolean;
  plan_usage_enabled: boolean;
  email: string;
  client_id: string;
  usage_url: string;
  legacy_token_present: boolean;
}

export type CodexCatalogResult =
  | {
      ok: true;
      total: number;
      enabled: number;
      added: string[];
      removed: string[];
      changed: boolean;
    }
  | {
      ok: false;
      reason: "authorization" | "empty" | "changed" | "unavailable";
    };

export function syncCodexModels() {
  return request<CodexCatalogResult>(
    "/admin/providers/codex-oauth/sync-models",
    {
      method: "POST",
    },
  );
}

export interface CodexOAuthPendingResult {
  catalog?: CodexCatalogResult;
  status: "pending" | "ok" | "plan_usage_not_granted" | "error";
  code?: string;
  error?: string;
  email?: string;
  provider_id?: number;
  provider_name?: string;
  usage_url?: string;
}

export async function getCodexOAuthStatus() {
  return request<CodexOAuthStatus>("/admin/providers/codex-oauth/status");
}

export async function startCodexOAuth(options?: {
  new_account?: boolean;
  force_consent?: boolean;
}) {
  return request<{
    state_id: string;
    authorize_url: string;
    redirect_uri: string;
    is_registration: boolean;
    existing_email: string;
  }>("/admin/providers/codex-oauth/start", {
    method: "POST",
    body: JSON.stringify({
      new_account: Boolean(options?.new_account),
      force_consent: Boolean(options?.force_consent),
    }),
  });
}

export async function completeCodexOAuthCallback(
  stateId: string,
  callbackUrl: string,
) {
  return request<CodexOAuthPendingResult>(
    "/admin/providers/codex-oauth/callback",
    {
      method: "POST",
      body: JSON.stringify({
        state_id: stateId,
        callback_url: callbackUrl,
      }),
    },
  );
}

export async function pollCodexOAuth(stateId: string) {
  return request<CodexOAuthPendingResult>(
    `/admin/providers/codex-oauth/pending/${encodeURIComponent(stateId)}`,
  );
}

export async function logoutCodexOAuth() {
  return request<{ revocation_confirmed: boolean }>(
    "/admin/providers/codex-oauth",
    {
      method: "DELETE",
    },
  );
}
