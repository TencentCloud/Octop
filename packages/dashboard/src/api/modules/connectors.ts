import { request, requestUpload } from "../request";

export type ConnectorCategory =
  | "office"
  | "knowledge"
  | "travel"
  | "productivity"
  | "calendar"
  | "media"
  | "professional"
  | "self_hosted";

export interface ConnectorCatalogEntry {
  kind: string;
  name: string;
  description: string;
  auth_kind: string;
  doc_url: string;
  icon: string;
  color: string;
  phase: "available" | "coming_soon";
  mcp_mode: "remote" | "gateway" | "internal";
  category: ConnectorCategory;
  quick_auth_url?: string | null;
  login_url?: string | null;
  guide_url?: string | null;
  manual_url?: string | null;
  auth_hint?: string | null;
  supports_quick_auth?: boolean;
  oauth_mode?: "dynamic" | "configured" | null;
  oauth_ready?: boolean;
  credential_fields?: ConnectorCredentialField[];
}

export interface ConnectorCredentialField {
  key: string;
  label: string;
  field_type: "text" | "password" | "url" | "tags";
  required: boolean;
  placeholder?: string | null;
  help?: string | null;
  secret: boolean;
}

export interface ConnectorAuthInfo {
  authorize_url: string | null;
  login_url: string | null;
  guide_url: string | null;
  manual_url: string | null;
  auth_hint: string | null;
}

export interface ConnectorInstance {
  instance_id: string;
  kind: string;
  display_name: string;
  description?: string | null;
  status: string;
  mcp_server_name: string;
  has_credentials: boolean;
  /** When true, chat composer pre-selects this connector. */
  default_open?: boolean;
  shared: boolean;
  visibility?: "owner" | "all" | "groups";
  group_ids?: string[];
  /** False when this instance is not usable by the current user. */
  usable?: boolean;
  avatar_icon?: string | null;
  avatar_url?: string | null;
  owner_user_id: number;
  owner_username?: string | null;
  owner_display_name?: string | null;
  can_manage: boolean;
  /** Custom MCP servers using OAuth: whether the user has to authorize (again). */
  auth_status?: ConnectorAuthStatus;
  source_channel_id?: string | null;
  source_channel_name?: string | null;
  created_at: number;
  updated_at: number;
}

export type ConnectorAuthStatus = "ok" | "required" | "expired";

export interface ConnectorCredentialsPreview {
  [key: string]: unknown;
  token_configured?: boolean;
  oauth_configured?: boolean;
  expires_at?: number;
  auth_configured?: boolean;
  bkn?: string;
  knowledge_base_id?: string;
  api_key_configured?: boolean;
  client_id?: string;
  email?: string;
  mail_provider?: string;
  imap_host?: string;
  smtp_host?: string;
  password_configured?: boolean;
  app_id?: string;
  bot_id?: string;
  app_secret_configured?: boolean;
  bot_secret_configured?: boolean;
  default_as?: string;
  user_auth_configured?: boolean;
  user_auth_valid?: boolean;
  user_auth_needs_reauth?: boolean;
  user_token_status?: string | null;
  user_token_expires_at?: string | null;
  user_refresh_expires_at?: string | null;
  search_docs_scope?: boolean;
  cli_config_key?: string;
  sdk_id?: string;
  secret_key_configured?: boolean;
}

export interface ConnectorInstanceDetail extends ConnectorInstance {
  config: Record<string, unknown>;
  credentials_preview: ConnectorCredentialsPreview;
}

export interface ConnectorProbeResult {
  ok: boolean;
  tool_count?: number;
  tools?: { name: string; description: string }[];
  error?: string;
  error_code?: string;
  details?: Record<string, unknown>;
  error_type?: string;
  status_code?: number;
  oauth?: {
    available: boolean;
    /** The authorization server has no dynamic registration: needs `oauth_client`. */
    client_required?: boolean;
    issuer?: string;
    resource?: string;
  };
}

export interface WeKnoraLocalDetection {
  found: boolean;
  base_url?: string;
  console_url?: string;
}

export type CustomMcpTransport = "streamable_http" | "stdio";

export interface CustomMcpOAuthPreview {
  configured?: boolean;
  required?: boolean;
  expires_at?: number;
}

/** Pre-registered OAuth app for servers without dynamic client registration. */
export interface CustomMcpOAuthClient {
  client_id: string;
  /** Write-only: omit to keep the saved secret. */
  client_secret?: string;
  has_client_secret?: boolean;
  scope?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
}

export interface CustomMcpServerSpec {
  transport: CustomMcpTransport;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
  /** Friendly label shown in chat / connector lists (optional). */
  display_name?: string;
  /** When true, chat composer pre-selects this MCP server. */
  default_open?: boolean;
  shared?: boolean;
  visibility?: "owner" | "all" | "groups";
  group_ids?: string[];
  avatar_icon?: string | null;
  oauth?: CustomMcpOAuthPreview;
  oauth_client?: CustomMcpOAuthClient;
}

export type OAuthStartTarget =
  | { type: "catalog"; kind: string }
  | { type: "custom_mcp"; server_name: string };

/** Result of an authorization started from the dashboard. */
export interface OAuthPendingResult {
  /** ``ok`` unless the user cancelled or the provider / token exchange failed. */
  status?: "ok" | "cancelled" | "error";
  message?: string | null;
  kind: string;
  tokens: Record<string, unknown>;
  server_name?: string;
  applied?: boolean;
}

export type CustomMcpServers = Record<string, CustomMcpServerSpec>;

export interface ConnectorCliInstallResult {
  ok: boolean;
  already_installed?: boolean;
  kind: string;
  binary: string;
  npm_package: string;
  install_command: string;
  doc_url: string;
  guide_url?: string | null;
  installed: boolean;
  binary_path?: string | null;
  version?: string | null;
  min_version?: string | null;
  outdated?: boolean;
  error?: string;
}

export interface FeishuUserAuthStartResult {
  device_code: string;
  verification_url: string;
  expires_in?: number | null;
  user_code?: string | null;
  hint?: string | null;
  cli_config_key: string;
}

export interface FeishuUserAuthCompleteResult {
  ok: boolean;
  identity: string;
  default_as: string;
  user_available: boolean;
  bot_available?: boolean;
  search_docs_scope?: boolean;
  warning?: string | null;
  cli_config_key: string;
}

export interface BrowserLoginStartResult {
  kind: string;
  code: string;
  authorize_url: string;
  expires_in?: number;
  user_code?: string;
  interval?: number;
}

export interface BrowserLoginPollResult {
  status: "pending" | "authorized" | "cancelled" | "error";
  token?: string;
  expires_in?: number;
  refresh_token?: string;
  oauth_client_id?: string;
  slow_down?: boolean;
  error?: string;
}

export interface AgentlyAuthStatus {
  status: "idle" | "pending" | "authorized" | "expired" | "error";
  verification_url: string | null;
  user_code: string | null;
  expires_at: number | null;
  error: string | null;
}

export const connectorsApi = {
  catalog: () => request<ConnectorCatalogEntry[]>("/connectors/catalog"),

  detectLocalWeKnora: () =>
    request<WeKnoraLocalDetection>("/connectors/weknora/detect-local"),

  listInstances: (agentId?: string | null) =>
    request<ConnectorInstance[]>("/connector-instances", {
      headers: agentId?.trim()
        ? { "X-Octop-Agent-Id": agentId.trim() }
        : undefined,
    }),

  getInstance: (instanceId: string) =>
    request<ConnectorInstanceDetail>(
      `/connector-instances/${encodeURIComponent(instanceId)}`,
    ),

  createInstance: (body: {
    kind: string;
    display_name: string;
    description?: string;
    credentials: Record<string, unknown>;
    default_open?: boolean;
    shared?: boolean;
    visibility?: "owner" | "all" | "groups";
    group_ids?: string[];
  }) =>
    request<ConnectorInstance>("/connector-instances", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deleteInstance: (instanceId: string) =>
    request<void>(`/connector-instances/${encodeURIComponent(instanceId)}`, {
      method: "DELETE",
    }),

  patchInstance: (
    instanceId: string,
    body: {
      status?: "active" | "disabled";
      default_open?: boolean;
      display_name?: string;
      description?: string;
      credentials?: Record<string, unknown>;
      shared?: boolean;
      visibility?: "owner" | "all" | "groups";
      group_ids?: string[];
    },
  ) =>
    request<ConnectorInstance>(
      `/connector-instances/${encodeURIComponent(instanceId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  testInstance: (instanceId: string) =>
    request<ConnectorProbeResult>(
      `/connector-instances/${encodeURIComponent(instanceId)}/test`,
      {
        method: "POST",
      },
    ),

  oauthStart: (target: OAuthStartTarget, redirectAfter?: string) =>
    request<{ authorize_url: string; state_id: string }>(
      "/connectors/oauth/start",
      {
        method: "POST",
        body: JSON.stringify({ target, redirect_after: redirectAfter }),
      },
    ),

  /** @deprecated Prefer oauthStart with `{ type: "catalog", kind }`. */
  oauthStartCatalog: (kind: string, redirectAfter?: string) =>
    request<{ authorize_url: string; state_id: string }>(
      `/connectors/oauth/${kind}/start`,
      {
        method: "POST",
        body: JSON.stringify({ redirect_after: redirectAfter }),
      },
    ),

  oauthPending: (stateId: string) =>
    request<OAuthPendingResult>(`/connectors/oauth/pending/${stateId}`),

  authorizeUrl: (kind: string) =>
    request<{ authorize_url: string | null }>(
      `/connectors/auth/${kind}/authorize-url`,
    ),

  authInfo: (kind: string) =>
    request<ConnectorAuthInfo>(`/connectors/auth/${kind}/info`),

  exchangeAuthCode: (
    kind: string,
    body: { code: string; bkn?: string; knowledge_base_id?: string },
  ) =>
    request<{ credentials: Record<string, unknown> }>(
      `/connectors/auth/${kind}/exchange-code`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  startBrowserLogin: (kind: string, baseUrl?: string) =>
    request<BrowserLoginStartResult>(
      `/connectors/auth/${encodeURIComponent(kind)}/browser-login/start`,
      {
        method: "POST",
        body: JSON.stringify(baseUrl ? { base_url: baseUrl } : {}),
      },
    ),

  pollBrowserLogin: (kind: string, code: string, baseUrl?: string) =>
    request<BrowserLoginPollResult>(
      `/connectors/auth/${encodeURIComponent(kind)}/browser-login/poll`,
      {
        method: "POST",
        body: JSON.stringify(baseUrl ? { code, base_url: baseUrl } : { code }),
      },
    ),

  testCredentials: (body: {
    kind: string;
    credentials: Record<string, unknown>;
  }) =>
    request<ConnectorProbeResult>("/connectors/test-credentials", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  cliStatus: (kind: string) =>
    request<ConnectorCliInstallResult>(
      `/connectors/${encodeURIComponent(kind)}/cli-status`,
    ),

  installCli: (kind: string, options?: { upgrade?: boolean }) => {
    const query = options?.upgrade ? "?upgrade=true" : "";
    return request<ConnectorCliInstallResult>(
      `/connectors/${encodeURIComponent(kind)}/install-cli${query}`,
      {
        method: "POST",
      },
    );
  },

  agentlyAuth: (
    instanceId: string,
    action: "start" | "status" | "logout" | "refresh",
  ) =>
    request<AgentlyAuthStatus>(
      `/connector-instances/${encodeURIComponent(instanceId)}/agently-auth/${action}`,
      { method: action === "status" ? "GET" : "POST" },
    ),

  feishuUserAuthStart: (body: {
    app_id: string;
    app_secret: string;
    cli_config_key?: string;
    domains?: string[];
  }) =>
    request<FeishuUserAuthStartResult>(
      "/connectors/feishu-cli/user-auth/start",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  feishuUserAuthComplete: (body: {
    app_id: string;
    app_secret: string;
    device_code: string;
    cli_config_key: string;
  }) =>
    request<FeishuUserAuthCompleteResult>(
      "/connectors/feishu-cli/user-auth/complete",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  feishuUserAuthStartInstance: (instanceId: string) =>
    request<FeishuUserAuthStartResult>(
      `/connector-instances/${encodeURIComponent(instanceId)}/feishu-user-auth/start`,
      { method: "POST" },
    ),

  feishuUserAuthCompleteInstance: (
    instanceId: string,
    body: { device_code: string; cli_config_key?: string },
  ) =>
    request<FeishuUserAuthCompleteResult>(
      `/connector-instances/${encodeURIComponent(instanceId)}/feishu-user-auth/complete`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  getCustomMcp: () =>
    request<{ servers: CustomMcpServers }>("/connectors/custom-mcp"),

  putCustomMcp: (servers: CustomMcpServers) =>
    request<{ servers: CustomMcpServers }>("/connectors/custom-mcp", {
      method: "PUT",
      body: JSON.stringify({ servers }),
    }),

  uploadCustomMcpAvatar: (name: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return requestUpload<{ avatar_url: string }>(
      `/connectors/custom-mcp/servers/${encodeURIComponent(name)}/avatar`,
      body,
    );
  },

  deleteCustomMcpAvatar: (name: string) =>
    request<void>(
      `/connectors/custom-mcp/servers/${encodeURIComponent(name)}/avatar`,
      {
        method: "DELETE",
      },
    ),

  patchCustomMcpServer: (
    name: string,
    body: {
      enabled?: boolean;
      default_open?: boolean;
      shared?: boolean;
      visibility?: "owner" | "all" | "groups";
      group_ids?: string[];
    },
  ) =>
    request<{ servers: CustomMcpServers }>(
      `/connectors/custom-mcp/servers/${encodeURIComponent(name)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    ),

  testCustomMcp: (body: { name?: string; server?: CustomMcpServerSpec }) =>
    request<ConnectorProbeResult>("/connectors/custom-mcp/test", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
