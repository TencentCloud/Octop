import type {
  CustomMcpOAuthClient,
  CustomMcpServerSpec,
  CustomMcpServers,
  CustomMcpTransport,
} from "../../../api/modules/connectors";

export type EditorMode = "visual" | "json";

export interface ServerCardState {
  key: string;
  name: string;
  displayName: string;
  transport: CustomMcpTransport;
  url: string;
  headersText: string;
  command: string;
  argsText: string;
  envText: string;
  enabled: boolean;
  defaultOpen: boolean;
  shared: boolean;
  visibility: "owner" | "all" | "groups";
  groupIds: string[];
  avatarIcon: string;
  collapsed: boolean;
  oauthConfigured: boolean;
  oauthExpiresAt?: number;
  oauthClientId: string;
  /** Newly typed secret; empty keeps the saved one. */
  oauthClientSecret: string;
  oauthClientSecretSaved: boolean;
  oauthScope: string;
  oauthAuthorizationEndpoint: string;
  oauthTokenEndpoint: string;
  oauthClientOpen: boolean;
}

export const PROBE_ON_SAVE_KEY = "octop.customMcp.probeOnSave";

export const EXAMPLE_JSON = `{
  "deepwiki": {
    "display_name": "DeepWiki",
    "url": "https://mcp.deepwiki.com/mcp",
    "transport": "streamable_http"
  }
}`;

/** Prefer friendly display name; fall back to technical server id. */
export function friendlyServerLabel(card: {
  name: string;
  displayName?: string;
}): string {
  const label = (card.displayName ?? "").trim();
  return label || card.name.trim() || "mcp-server";
}

/** Stable accent colors for custom MCP cards (avoid all looking the same). */
const MCP_ACCENT_PALETTE = [
  "#0d9488", // teal
  "#2563eb", // blue
  "#7c3aed", // violet
  "#db2777", // pink
  "#ea580c", // orange
  "#0891b2", // cyan
  "#65a30d", // lime
  "#d97706", // amber
  "#4f46e5", // indigo
  "#e11d48", // rose
] as const;

export function accentForServerName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return MCP_ACCENT_PALETTE[hash % MCP_ACCENT_PALETTE.length];
}

export function headersToText(headers?: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

export function parseHeadersText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx <= 0) {
      throw new Error(`invalid header line: ${trimmed}`);
    }
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!key) throw new Error(`invalid header line: ${trimmed}`);
    out[key] = value;
  }
  return out;
}

export function envToText(env?: Record<string, string>): string {
  if (!env) return "";
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf("=");
    if (idx <= 0) {
      throw new Error(`invalid env line: ${trimmed}`);
    }
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1);
    if (!key) throw new Error(`invalid env line: ${trimmed}`);
    out[key] = value;
  }
  return out;
}

/** OAuth app fields of a card as the API expects them, or undefined when blank. */
export function oauthClientFromCard(
  card: ServerCardState,
): CustomMcpOAuthClient | undefined {
  const client: CustomMcpOAuthClient = { client_id: card.oauthClientId.trim() };
  const scope = card.oauthScope.trim();
  const authorizationEndpoint = card.oauthAuthorizationEndpoint.trim();
  const tokenEndpoint = card.oauthTokenEndpoint.trim();
  if (scope) client.scope = scope;
  if (authorizationEndpoint) {
    client.authorization_endpoint = authorizationEndpoint;
  }
  if (tokenEndpoint) client.token_endpoint = tokenEndpoint;
  if (card.oauthClientSecret) client.client_secret = card.oauthClientSecret;
  const blank = !client.client_id && Object.keys(client).length === 1;
  return blank ? undefined : client;
}

export function serversToCards(servers: CustomMcpServers): ServerCardState[] {
  return Object.entries(servers).map(([name, spec], index) => ({
    key: `${name}-${index}`,
    name,
    displayName: (spec.display_name ?? "").trim(),
    transport: spec.transport === "stdio" ? "stdio" : "streamable_http",
    url: spec.url ?? "",
    headersText: headersToText(spec.headers),
    command: spec.command ?? "",
    argsText: (spec.args ?? []).join("\n"),
    envText: envToText(spec.env),
    enabled: spec.enabled !== false,
    defaultOpen: spec.default_open === true,
    shared:
      spec.shared === true ||
      spec.visibility === "all" ||
      spec.visibility === "groups",
    visibility:
      spec.visibility === "groups"
        ? "groups"
        : spec.visibility === "all" || spec.shared === true
          ? "all"
          : "owner",
    groupIds: spec.visibility === "groups" ? (spec.group_ids ?? []) : [],
    avatarIcon: (spec.avatar_icon ?? "").trim(),
    collapsed: true,
    oauthConfigured: spec.oauth?.configured === true,
    oauthExpiresAt: spec.oauth?.expires_at,
    oauthClientId: spec.oauth_client?.client_id ?? "",
    oauthClientSecret: spec.oauth_client?.client_secret ?? "",
    oauthClientSecretSaved: spec.oauth_client?.has_client_secret === true,
    oauthScope: spec.oauth_client?.scope ?? "",
    oauthAuthorizationEndpoint: spec.oauth_client?.authorization_endpoint ?? "",
    oauthTokenEndpoint: spec.oauth_client?.token_endpoint ?? "",
    oauthClientOpen: Boolean(spec.oauth_client?.client_id),
  }));
}

export function cardsToServers(cards: ServerCardState[]): CustomMcpServers {
  const servers: CustomMcpServers = {};
  for (const card of cards) {
    const name = card.name.trim();
    if (!name) {
      throw new Error("empty_name");
    }
    if (servers[name]) {
      throw new Error("duplicate_name");
    }
    const spec: CustomMcpServerSpec = {
      transport: card.transport,
      enabled: card.enabled,
    };
    const displayName = card.displayName.trim();
    if (displayName) {
      spec.display_name = displayName;
    }
    if (card.defaultOpen) {
      spec.default_open = true;
    }
    spec.visibility = card.visibility;
    spec.shared = card.visibility !== "owner";
    if (card.visibility === "groups") {
      spec.group_ids = card.groupIds;
    }
    if (card.avatarIcon.trim()) {
      spec.avatar_icon = card.avatarIcon.trim();
    }
    if (card.transport === "streamable_http") {
      spec.url = card.url.trim();
      const headers = parseHeadersText(card.headersText);
      if (Object.keys(headers).length > 0) {
        spec.headers = headers;
      }
      const oauthClient = oauthClientFromCard(card);
      if (oauthClient) {
        spec.oauth_client = oauthClient;
      }
    } else {
      spec.command = card.command.trim();
      const args = card.argsText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (args.length > 0) {
        spec.args = args;
      }
      const env = parseEnvText(card.envText);
      if (Object.keys(env).length > 0) {
        spec.env = env;
      }
    }
    servers[name] = spec;
  }
  return servers;
}

const SERVER_ID = /^[A-Za-z0-9_-]+$/;

/** Pretty JSON for one connector, in the same shape as an MCP servers map. */
export function serverJsonText(card: ServerCardState): string {
  try {
    return JSON.stringify(cardsToServers([card]), null, 2);
  } catch {
    return "";
  }
}

/**
 * Parse one connector's JSON back onto the form card.
 * Accepts `{ "id": { ...spec } }` or a bare spec object.
 */
export function applyServerJson(
  text: string,
  current: ServerCardState,
  options?: { nameLocked?: boolean },
): ServerCardState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("json_invalid");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("json_shape");
  }
  const record = parsed as Record<string, unknown>;
  let name: string;
  let raw: unknown;
  if (
    typeof record.transport === "string" ||
    typeof record.url === "string" ||
    typeof record.command === "string"
  ) {
    name = current.name.trim() || "mcp-server";
    raw = record;
  } else {
    const keys = Object.keys(record);
    if (keys.length !== 1) {
      throw new Error("json_shape");
    }
    name = keys[0].trim();
    raw = record[keys[0]];
  }
  if (!name || !SERVER_ID.test(name)) {
    throw new Error("empty_name");
  }
  if (options?.nameLocked && name !== current.name.trim()) {
    throw new Error("name_locked");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("json_shape");
  }
  const spec = raw as CustomMcpServerSpec;
  const [next] = serversToCards({ [name]: spec });
  const client = spec.oauth_client;
  const sameClient =
    next.oauthClientId.trim() !== "" &&
    next.oauthClientId === current.oauthClientId;
  const secretInJson = Boolean(client?.client_secret);
  return {
    ...next,
    key: current.key,
    collapsed: false,
    oauthConfigured: spec.oauth
      ? next.oauthConfigured
      : current.oauthConfigured,
    oauthExpiresAt: spec.oauth ? next.oauthExpiresAt : current.oauthExpiresAt,
    oauthClientSecret:
      next.oauthClientSecret ||
      (sameClient && !secretInJson ? current.oauthClientSecret : ""),
    oauthClientSecretSaved:
      next.oauthClientSecretSaved ||
      Boolean(next.oauthClientSecret) ||
      (sameClient && !secretInJson && current.oauthClientSecretSaved),
  };
}

/** Whether any server uses HTTP transport (probe / OAuth apply to these only). */
export function hasHttpProbeTargets(
  cards: ServerCardState[] | CustomMcpServers,
): boolean {
  if (Array.isArray(cards)) {
    return cards.some((card) => card.transport === "streamable_http");
  }
  return Object.values(cards).some(
    (spec) =>
      spec &&
      typeof spec === "object" &&
      (spec as CustomMcpServerSpec).transport !== "stdio",
  );
}

export function mergeCustomMcpCards(
  servers: CustomMcpServers,
  prevCards: ServerCardState[],
): ServerCardState[] {
  return serversToCards(servers).map((card) => {
    const prev = prevCards.find((c) => c.name.trim() === card.name.trim());
    if (!prev) return card;
    return {
      ...card,
      key: prev.key,
      collapsed: prev.collapsed,
      oauthClientOpen: prev.oauthClientOpen || card.oauthClientOpen,
    };
  });
}

export function oauthHintsFromServers(
  servers: CustomMcpServers,
  cards: ServerCardState[],
): Record<string, boolean> {
  const hints: Record<string, boolean> = {};
  for (const card of cards) {
    const spec = servers[card.name.trim()];
    if (
      card.transport === "streamable_http" &&
      spec?.oauth?.required &&
      spec.oauth?.configured !== true
    ) {
      hints[card.key] = true;
    }
  }
  return hints;
}

export function newCard(
  transport: CustomMcpTransport,
  index: number,
): ServerCardState {
  const base = transport === "stdio" ? "stdio-server" : "http-server";
  const name = `${base}-${index + 1}`;
  return {
    key: `${base}-${Date.now()}-${index}`,
    name,
    displayName: "",
    transport,
    url: "",
    headersText: "",
    command: "",
    argsText: "",
    envText: "",
    enabled: true,
    defaultOpen: false,
    shared: false,
    visibility: "owner",
    groupIds: [],
    avatarIcon: "",
    collapsed: false,
    oauthConfigured: false,
    oauthClientId: "",
    oauthClientSecret: "",
    oauthClientSecretSaved: false,
    oauthScope: "",
    oauthAuthorizationEndpoint: "",
    oauthTokenEndpoint: "",
    oauthClientOpen: false,
  };
}

/** Notify chat composer to refresh connector list after custom MCP save. */
export const CONNECTORS_CHANGED_EVENT = "octop:connectors-changed";

export function notifyConnectorsChanged(): void {
  window.dispatchEvent(new CustomEvent(CONNECTORS_CHANGED_EVENT));
}
