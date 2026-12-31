import { request } from "../request";
import type { OctopUser } from "./auth";

export type TencentAuthMode = "oauth" | "cam_aksk" | "cam_sts" | "cam_role";
export type TencentCamMode = "cam_aksk" | "cam_sts" | "cam_role";
export type TencentOAuthFlow = "tccli" | "callback";

export interface TencentCallerIdentity {
  account_id: string;
  user_id: string;
  principal_id: string;
  arn: string;
  identity_type: "Root" | "CAMSubUser" | "CAMRole" | "FederatedUser" | string;
}

export interface TencentCloudAccountStatus {
  authorized: boolean;
  state: "valid" | "expired" | "missing";
  auth_mode?: TencentAuthMode;
  identity?: TencentCallerIdentity;
  secret_id_masked?: string;
  role_arn?: string;
  expires_at?: number | null;
  remaining_seconds?: number | null;
  can_refresh?: boolean;
  last_verified_at?: number | null;
  mirror_tccli?: boolean;
  tccli_mirror?: "ok" | "skipped" | "failed";
  sso_linked?: boolean;
  sso_subject?: string | null;
  can_unbind_sso?: boolean;
  oauth_flow?: TencentOAuthFlow;
  error?: string;
}

export interface TencentPublicLoginStatus {
  enabled: boolean;
  display_name: string;
  allow_oauth: boolean;
  allow_cam: boolean;
  oauth_flow: TencentOAuthFlow;
}

export interface TencentOAuthStartResponse {
  flow: TencentOAuthFlow;
  auth_url: string;
  state: string;
  expires_in: number;
}

export interface TencentCamPayload {
  mode: TencentCamMode;
  secret_id: string;
  secret_key: string;
  token?: string;
  expires_at?: number;
  role_arn?: string;
  external_id?: string;
  role_session_name?: string;
  duration_seconds?: number;
  mirror_tccli?: boolean;
}

export interface TencentLoginResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: OctopUser;
  cloud_status?: TencentCloudAccountStatus;
}

export interface TencentAdminConfig {
  enabled: boolean;
  display_name: string;
  allow_oauth: boolean;
  allow_cam: boolean;
  oauth_flow: TencentOAuthFlow;
  oauth_app_id: string;
  has_oauth_client_secret: boolean;
  oauth_authorize_url: string;
  oauth_token_url: string;
  oauth_sts_url: string;
  oauth_scope: string;
  dashboard_origin: string | null;
  redirect_uri: string;
  auto_provision: boolean;
  allowed_account_ids: string;
  grant_cloud_permission: boolean;
  warnings: string[];
}

export interface TencentAdminConfigPut {
  enabled?: boolean;
  display_name?: string;
  allow_oauth?: boolean;
  allow_cam?: boolean;
  oauth_flow?: TencentOAuthFlow;
  oauth_app_id?: string;
  oauth_client_secret?: string;
  oauth_authorize_url?: string;
  oauth_token_url?: string;
  oauth_sts_url?: string;
  oauth_scope?: string;
  dashboard_origin?: string | null;
  auto_provision?: boolean;
  allowed_account_ids?: string;
  grant_cloud_permission?: boolean;
}

export interface TencentLinkedMember {
  user_id: number;
  username: string;
  display_name: string | null;
  role: string;
  disabled: boolean;
  last_login_at: number | null;
  linked_at: number | null;
  subject: string;
  account_id: string;
  tencent_user_id: string;
  identity_type: string;
  auth_mode: TencentAuthMode | null;
  credential_valid: boolean;
  secret_id_masked: string;
}

export interface TencentLinkedAccountGroup {
  account_id: string;
  total_members: number;
  root_count: number;
  sub_user_count: number;
  role_count: number;
}

export interface TencentLinkedMembersResponse {
  total: number;
  accounts: TencentLinkedAccountGroup[];
  members: TencentLinkedMember[];
}

export const tencentCloudAuthApi = {
  getLoginStatus: () =>
    request<TencentPublicLoginStatus>("/auth/tencent/status"),

  startOauthLogin: (redirect_after?: string) =>
    request<TencentOAuthStartResponse>("/auth/tencent/oauth/start", {
      method: "POST",
      body: JSON.stringify(redirect_after ? { redirect_after } : {}),
    }),

  completeOauthLogin: (code: string, state?: string) =>
    request<TencentLoginResponse>("/auth/tencent/oauth/complete", {
      method: "POST",
      body: JSON.stringify({ code, state }),
    }),

  loginWithCam: (payload: TencentCamPayload) =>
    request<TencentLoginResponse>("/auth/tencent/cam/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getAccount: (autoRefresh = true) =>
    request<TencentCloudAccountStatus>(
      `/auth/tencent/account?auto_refresh=${autoRefresh ? "true" : "false"}`,
    ),

  startOauthBind: (redirect_after?: string) =>
    request<TencentOAuthStartResponse>("/auth/tencent/bind/oauth/start", {
      method: "POST",
      body: JSON.stringify(redirect_after ? { redirect_after } : {}),
    }),

  completeOauthBind: (code: string, state?: string) =>
    request<TencentCloudAccountStatus>("/auth/tencent/bind/oauth/complete", {
      method: "POST",
      body: JSON.stringify({ code, state }),
    }),

  bindCam: (payload: TencentCamPayload) =>
    request<TencentCloudAccountStatus>("/auth/tencent/bind/cam", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  refreshAccount: () =>
    request<TencentCloudAccountStatus>("/auth/tencent/account/refresh", {
      method: "POST",
    }),

  unbindAccount: (unlinkLogin = false) =>
    request<{
      cleared: boolean;
      tccli_removed: boolean;
      sso_linked: boolean;
      can_unbind_sso: boolean;
    }>(`/auth/tencent/account?unlink_login=${unlinkLogin ? "true" : "false"}`, {
      method: "DELETE",
    }),

  importFromTccli: () =>
    request<TencentCloudAccountStatus>("/auth/tencent/account/import-tccli", {
      method: "POST",
    }),

  getAdminConfig: () => request<TencentAdminConfig>("/auth/tencent/config"),

  putAdminConfig: (body: TencentAdminConfigPut) =>
    request<TencentAdminConfig>("/auth/tencent/config", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  getLinkedMembers: () =>
    request<TencentLinkedMembersResponse>("/auth/tencent/members"),
};
