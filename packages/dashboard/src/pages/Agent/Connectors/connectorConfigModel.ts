import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import type {
  ConnectorCatalogEntry,
  ConnectorCredentialsPreview,
  ConnectorInstanceDetail,
} from "@/api/modules/connectors";
import { caldavProviderIdForUrl } from "./caldavProviders";

export const AUTH_HINT_CLASS =
  "mt-0 mb-3 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-normal text-muted-foreground";
export const CLI_INSTALL_HINT_CLASS =
  "mb-4 flex flex-col gap-2 rounded-md bg-muted px-3 py-2.5 text-[13px] leading-normal text-muted-foreground";
export const CONFIGURED_BADGE_CLASS =
  "mb-3 rounded-sm bg-[color-mix(in_srgb,var(--success)_10%,transparent)] px-2.5 py-2 text-[13px] text-success";
export const LIST_TOOLBAR_CLASS =
  "mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-3";
export const LIST_TOOLBAR_META_CLASS =
  "min-w-0 text-[13px] leading-[1.4] text-muted-foreground";
export const FILTER_EMPTY_CLASS =
  "px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground";
export const TYPE_GRID_CLASS =
  "grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4 pt-1 pb-9 *:min-w-0 max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-3";

export type BrowserLoginPhase =
  | "idle"
  | "starting"
  | "pending"
  | "authorized"
  | "error";

export const BROWSER_LOGIN_KINDS = new Set([
  "kdocs",
  "wps-knowledgebase",
  "cnb",
]);

export function nextAvailableDisplayName(
  baseName: string,
  existingNames?: Set<string>,
): string {
  const base = baseName.trim();
  if (!base || !existingNames || existingNames.size === 0) return base;
  const taken = new Set(
    Array.from(existingNames, (name) => name.trim().toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} ${Date.now()}`;
}

export function buildCredentials(
  entry: ConnectorCatalogEntry,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const credentials: Record<string, unknown> = {};
  if (entry.auth_kind === "personal_token") {
    const token = String(values.token ?? "").trim();
    if (token) credentials.token = token;
  } else if (entry.auth_kind === "oauth2") {
    if (entry.kind === "qcc") {
      const api_key = String(values.api_key ?? "").trim();
      if (api_key) {
        credentials.api_key = api_key;
        return credentials;
      }
    }
    const access_token = String(values.access_token ?? "").trim();
    if (access_token && access_token !== "__configured__") {
      credentials.access_token = access_token;
    }
    if (values.refresh_token) credentials.refresh_token = values.refresh_token;
    if (values.expires_at) credentials.expires_at = values.expires_at;
    if (values.oauth_client_id)
      credentials.oauth_client_id = values.oauth_client_id;
    if (values.oauth_client_secret)
      credentials.oauth_client_secret = values.oauth_client_secret;
    if (values.openid) credentials.openid = values.openid;
  } else if (entry.auth_kind === "auth_code") {
    const code = String(values.auth_code ?? "").trim();
    if (code) credentials.code = code;
  } else if (entry.auth_kind === "api_key") {
    if (entry.kind === "feishu-cli") {
      if (values.app_id) credentials.app_id = String(values.app_id).trim();
      const app_secret = String(values.app_secret ?? "").trim();
      if (app_secret) credentials.app_secret = app_secret;
      if (values.default_as === "user") credentials.default_as = "user";
      if (values.cli_config_key) {
        credentials.cli_config_key = String(values.cli_config_key).trim();
      }
    } else if (entry.kind === "wecom-cli") {
      if (values.bot_id) credentials.bot_id = String(values.bot_id).trim();
      const bot_secret = String(values.bot_secret ?? "").trim();
      if (bot_secret) credentials.bot_secret = bot_secret;
    } else {
      const api_key = String(values.api_key ?? "").trim();
      if (api_key) credentials.api_key = api_key;
      if (entry.kind === "tencent-ima" && values.client_id) {
        credentials.client_id = values.client_id;
      }
      if (entry.kind === "tencent-lexiang" && values.client_id) {
        credentials.client_id = values.client_id;
      }
    }
  } else if (entry.auth_kind === "imap_app_password") {
    credentials.email = values.email;
    const password = String(values.password ?? "").trim();
    if (password) credentials.password = password;
    if (values.mail_provider) {
      credentials.mail_provider = values.mail_provider;
    }
    if (values.mail_provider === "custom") {
      if (values.imap_host) credentials.imap_host = values.imap_host;
      if (values.smtp_host) credentials.smtp_host = values.smtp_host;
    }
  } else if (entry.auth_kind === "api_credentials") {
    credentials.app_id = values.app_id;
    credentials.sdk_id = values.sdk_id;
    const secret_key = String(values.secret_key ?? "").trim();
    if (secret_key) credentials.secret_key = secret_key;
  } else if (entry.auth_kind === "custom_fields") {
    for (const field of entry.credential_fields ?? []) {
      const text = String(values[field.key] ?? "").trim();
      if (!text) continue;
      credentials[field.key] =
        field.field_type === "tags"
          ? text
              .split(",")
              .map((item) => item.trim())
              .filter(Boolean)
          : text;
    }
  }
  return credentials;
}

export function visibilityFromDetail(
  detail: {
    visibility?: ResourceVisibilityMode | null;
    shared?: boolean;
    group_ids?: string[] | null;
  } | null,
): {
  visibility: ResourceVisibilityMode;
  groupIds: string[];
} {
  if (!detail) return { visibility: "owner", groupIds: [] };
  if (detail.visibility === "groups") {
    return { visibility: "groups", groupIds: detail.group_ids ?? [] };
  }
  if (detail.visibility === "all" || detail.shared) {
    return { visibility: "all", groupIds: [] };
  }
  return { visibility: "owner", groupIds: [] };
}

export function visibilityFields(
  visibility: ResourceVisibilityMode,
  groupIds: string[],
) {
  return {
    visibility,
    group_ids: visibility === "groups" ? groupIds : [],
    shared: visibility !== "owner",
  };
}

export function previewToFormValues(
  entry: ConnectorCatalogEntry,
  detail: ConnectorInstanceDetail | null,
): Record<string, unknown> {
  if (!detail) {
    return {
      display_name: entry.name,
      description: entry.description,
      mail_provider: "qq",
      default_open: false,
    };
  }
  const preview = detail.credentials_preview ?? {};
  const values: Record<string, unknown> = {
    display_name: detail.display_name || entry.name,
    description: detail.description || entry.description,
    default_open:
      detail.default_open === true || detail.config?.default_open === true,
  };
  if (preview.email) values.email = preview.email;
  if (preview.mail_provider) values.mail_provider = preview.mail_provider;
  if (preview.imap_host) values.imap_host = preview.imap_host;
  if (preview.smtp_host) values.smtp_host = preview.smtp_host;
  if (preview.bkn) values.bkn = preview.bkn;
  if (preview.knowledge_base_id)
    values.knowledge_base_id = preview.knowledge_base_id;
  if (preview.app_id) values.app_id = preview.app_id;
  if (preview.bot_id) values.bot_id = preview.bot_id;
  if (preview.cli_config_key) values.cli_config_key = preview.cli_config_key;
  if (preview.default_as === "user") values.default_as = "user";
  if (preview.client_id) values.client_id = preview.client_id;
  if (preview.sdk_id) values.sdk_id = preview.sdk_id;
  if (entry.auth_kind === "oauth2" && preview.oauth_configured) {
    values.access_token = "__configured__";
  }
  if (entry.auth_kind === "custom_fields") {
    for (const field of entry.credential_fields ?? []) {
      if (field.secret) continue;
      const value = preview[field.key];
      if (Array.isArray(value)) {
        values[field.key] = value.join(", ");
      } else if (value !== undefined && value !== null) {
        values[field.key] = value;
      }
    }
  }
  if (entry.kind === "caldav") {
    values.caldav_provider = caldavProviderIdForUrl(String(values.url ?? ""));
  }
  return values;
}

export function hasFreshCredentialInput(
  entry: ConnectorCatalogEntry,
  values: Record<string, unknown>,
): boolean {
  if (entry.auth_kind === "personal_token") {
    return Boolean(String(values.token ?? "").trim());
  }
  if (entry.auth_kind === "oauth2") {
    if (entry.kind === "qcc") {
      const apiKey = String(values.api_key ?? "").trim();
      if (apiKey) return true;
    }
    const token = String(values.access_token ?? "").trim();
    return Boolean(token && token !== "__configured__");
  }
  if (entry.auth_kind === "auth_code") {
    return Boolean(String(values.auth_code ?? "").trim());
  }
  if (entry.auth_kind === "api_key") {
    if (entry.kind === "feishu-cli") {
      return Boolean(String(values.app_secret ?? "").trim());
    }
    if (entry.kind === "wecom-cli") {
      return Boolean(String(values.bot_secret ?? "").trim());
    }
    return Boolean(String(values.api_key ?? "").trim());
  }
  if (entry.auth_kind === "imap_app_password") {
    return Boolean(String(values.password ?? "").trim());
  }
  if (entry.auth_kind === "api_credentials") {
    return Boolean(String(values.secret_key ?? "").trim());
  }
  if (entry.auth_kind === "custom_fields") {
    return (entry.credential_fields ?? []).some(
      (field) =>
        field.secret && Boolean(String(values[field.key] ?? "").trim()),
    );
  }
  return false;
}

export function customCredentialConfigChanged(
  entry: ConnectorCatalogEntry,
  values: Record<string, unknown>,
  preview: ConnectorCredentialsPreview,
): boolean {
  if (entry.auth_kind !== "custom_fields") return false;
  return (entry.credential_fields ?? []).some((field) => {
    if (field.secret) return false;
    const current = String(values[field.key] ?? "").trim();
    const storedValue = preview[field.key];
    const stored = Array.isArray(storedValue)
      ? storedValue.join(", ")
      : String(storedValue ?? "").trim();
    return current !== stored;
  });
}

export function openAuthorizeLabel(
  kind: string,
  t: (key: string, fallback: string) => string,
): string {
  if (kind === "tencent-ima") {
    return t("connectors.openAuthorizePage", "打开授权页");
  }
  return t("connectors.openTokenPage", "打开授权页");
}

export function authCodeGuideLabel(
  kind: string,
  t: (key: string, fallback: string) => string,
): string {
  if (kind === "tencent-news") {
    return t("connectors.newsAuthGuide", "如何获取腾讯新闻 API Key");
  }
  return t("connectors.authCodeDoc", "查看如何获取授权码");
}

export function secretFieldRules(required: boolean) {
  const trimRule = {
    validator: (_: unknown, value: unknown) => {
      const text = String(value ?? "").trim();
      if (required && !text) {
        return Promise.reject(new Error(""));
      }
      return Promise.resolve();
    },
  };
  return required ? [{ required: true, message: "" }, trimRule] : [trimRule];
}

export function configuredExtra(
  preview: ConnectorCredentialsPreview | undefined,
  key: string,
  t: (key: string, fallback: string) => string,
) {
  if (!preview?.[key]) return undefined;
  return t("connectors.secretConfigured", "已配置，留空表示不修改");
}

export { isHostCliConnector } from "./HostCliSection";
