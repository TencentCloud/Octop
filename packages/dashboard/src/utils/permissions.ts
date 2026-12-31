import { legacyCarePaths, memoryPaths } from "../routes/memoryPaths";

/** Client-side helpers mirroring backend ``user_has_permission``. */

export type PermissionHolder = {
  role: "admin" | "user" | string;
  permissions?: string[] | null;
};

/** Any-of module keys, or ``"admin"`` for role-only. */
export type PermissionKeys = readonly string[] | "admin";

export const PERM = {
  skills: ["skills"],
  subagents: ["subagents"],
  tools: ["tools"],
  agentPlugins: ["agent_plugins"],
  mbti: ["mbti"],
  memory: ["memory"],
  /** Personalization tabs other than channels, which has its own nav item. */
  personalization: [
    "skills",
    "skill_builtin",
    "skill_market",
    "skill_packages_use",
    "subagents",
    "tools",
    "agent_plugins",
    "mbti",
    "memory",
    "memory_defaults",
  ],
  channels: ["channels"],
  connectors: ["connector_enabled", "connector_builtin", "connector_custom"],
  skillPackages: ["skill_packages", "skill_packages_use"],
  knowledgeBases: ["knowledge_bases", "knowledge_bases_private"],
  knowledgeSettings: ["knowledge_settings"],
  knowledgeBasesPage: [
    "knowledge_bases",
    "knowledge_bases_private",
    "knowledge_settings",
  ],
  bridge: ["bridge"],
  workbench: ["browser", "terminal", "cloud"],
  browser: ["browser"],
  terminal: ["terminal"],
  cloud: ["cloud"],
  desktop: ["desktop"],
  mobile: ["mobile"],
  usersPage: [
    "users",
    "user_roles",
    "user_groups",
    "sso_feishu",
    "sso_wecom",
    "sso_dingtalk",
    "sso_oidc",
    "sso_ldap",
    "sso_tencent_cloud",
  ],
  modelsPage: [
    "providers",
    "ollama_models",
    "onnx_models",
    "model_generation",
    "voice",
    "model_decision",
    "search",
  ],
  storage: ["storage_backends"],
  memoryDefaults: ["memory_defaults"],
  plugins: ["plugins", "themes", "plugin_market"],
  securityPage: [
    "security_hitl",
    "security_filesystem",
    "security_pii",
    "security_tool_guard",
    "security_skill_scan",
    "admin_console",
  ],
  advancedPage: [
    "update",
    "envs",
    "tls",
    "observability",
    "backup",
    "captcha",
    "app_config",
  ],
  experts: ["experts"],
  tasks: ["tasks"],
  tokenUsage: ["token_usage"],
} as const satisfies Record<string, readonly string[]>;

/** Sidebar item key → permission keys. Shared with path guards. */
export const PERSONALIZATION_TAB_PERMISSIONS = {
  skills: ["skills", "skill_builtin", "skill_market", "skill_packages_use"],
  subagents: "subagents",
  tools: "tools",
  plugins: "agent_plugins",
  mbti: "mbti",
  memory: ["memory", "memory_defaults"],
  channels: "channels",
} as const;

export const CONNECTOR_TAB_PERMISSIONS = {
  enabled: "connector_enabled",
  builtin: "connector_builtin",
} as const;

export const PLUGIN_TAB_PERMISSIONS = {
  installed: "plugins",
  themes: "themes",
  market: "plugin_market",
} as const;

export const NAV_PERMISSIONS = {
  experts: PERM.experts,
  tasks: PERM.tasks,
  "token-usage": PERM.tokenUsage,
  personalization: PERM.personalization,
  channels: PERM.channels,
  connectors: PERM.connectors,
  "skill-packages": PERM.skillPackages,
  "knowledge-bases": PERM.knowledgeBasesPage,
  devices: PERM.bridge,
  bridge: PERM.bridge,
  workbench: PERM.workbench,
  "remote-desktop": ["desktop", "mobile"],
  "remote-phone": PERM.mobile,
  acp: "admin",
  "admin-users": PERM.usersPage,
  models: PERM.modelsPage,
  "admin-storage": PERM.storage,
  "admin-plugins": PERM.plugins,
  "admin-security": PERM.securityPage,
  "admin-advanced": PERM.advancedPage,
} as const satisfies Record<string, PermissionKeys>;

export type NavPermissionKey = keyof typeof NAV_PERMISSIONS;

export const USERS_TAB_PERMISSIONS = {
  local: "users",
  roles: "user_roles",
  groups: "user_groups",
  login: [
    "users",
    "sso_feishu",
    "sso_wecom",
    "sso_dingtalk",
    "sso_oidc",
    "sso_ldap",
    "sso_tencent_cloud",
  ],
} as const;

export const ADVANCED_TAB_PERMISSIONS = {
  "env-vars": "envs",
  observability: "observability",
  backup: "backup",
  https: "tls",
  updates: "update",
  config: "app_config",
  captcha: "captcha",
  // Same gate as /api/settings/webauthn (require_permission("captcha")).
  webauthn: "captcha",
} as const;

export const SECURITY_TAB_PERMISSIONS = {
  hitl: "security_hitl",
  filesystem: "security_filesystem",
  pii: "security_pii",
  tool_guard: "security_tool_guard",
  skill_scan: "security_skill_scan",
  audit: "admin_console",
} as const;

/** True when the user may access the module ``key`` (admin bypasses). */
export function userCan(
  user: PermissionHolder | null | undefined,
  key: string,
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return (user.permissions ?? []).includes(key);
}

/** True when the user holds any of the given keys (admin bypasses). */
export function userCanAny(
  user: PermissionHolder | null | undefined,
  keys: readonly string[],
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  const held = new Set(user.permissions ?? []);
  return keys.some((k) => held.has(k));
}

export function canAccessKeys(
  user: PermissionHolder | null | undefined,
  keys: PermissionKeys,
): boolean {
  if (keys === "admin") return Boolean(user && user.role === "admin");
  return userCanAny(user, keys);
}

export function navAllowed(
  user: PermissionHolder | null | undefined,
  navKey: NavPermissionKey,
): boolean {
  return canAccessKeys(user, NAV_PERMISSIONS[navKey]);
}

export function userCanKey(
  user: PermissionHolder | null | undefined,
  key: string | readonly string[],
): boolean {
  return typeof key === "string" ? userCan(user, key) : userCanAny(user, key);
}

/**
 * Permissions that unlock a dashboard path (any-of).
 * ``"admin"`` means role===admin only (no module key this round).
 * ``null`` means no special gate.
 */
export function pathPermissionKeys(pathname: string): PermissionKeys | null {
  if (pathname.startsWith("/admin/users") || pathname === "/admin/sso") {
    return PERM.usersPage;
  }
  if (
    pathname.startsWith("/admin/models") ||
    pathname === "/models" ||
    pathname.startsWith("/admin/voice")
  ) {
    return PERM.modelsPage;
  }
  const memoryPath = pathname.replace(/\/$/, "");
  if (
    memoryPath === memoryPaths.overview ||
    memoryPath === memoryPaths.library ||
    memoryPath === memoryPaths.episodes ||
    memoryPath === memoryPaths.conversations ||
    memoryPath === memoryPaths.care ||
    memoryPath === legacyCarePaths.care ||
    memoryPath === legacyCarePaths.proactive ||
    memoryPath === legacyCarePaths.episodes ||
    memoryPath === legacyCarePaths.libraryEpisodes ||
    memoryPath === memoryPaths.mcp ||
    memoryPath === "/memory"
  )
    return PERM.memory;
  if (
    memoryPath === memoryPaths.global ||
    pathname.startsWith("/admin/memory")
  ) {
    return PERM.memoryDefaults;
  }
  if (pathname.startsWith("/admin/backend")) {
    return PERM.storage;
  }
  if (
    pathname.startsWith("/admin/plugins") ||
    pathname === "/plugins" ||
    pathname.startsWith("/plugins/")
  ) {
    return PERM.plugins;
  }
  if (
    pathname.startsWith("/admin/security") ||
    pathname.startsWith("/admin/audit")
  ) {
    return PERM.securityPage;
  }
  if (
    pathname.startsWith("/admin/advanced") ||
    pathname.startsWith("/admin/updates")
  ) {
    return PERM.advancedPage;
  }
  if (pathname.startsWith("/admin/")) {
    return "admin";
  }
  if (pathname === "/tokens" || pathname.startsWith("/tokens/")) {
    return PERM.memory;
  }
  if (pathname === "/channels" || pathname.startsWith("/channels/")) {
    return PERM.channels;
  }
  if (
    pathname === "/personalization" ||
    pathname.startsWith("/personalization/") ||
    pathname === "/skills" ||
    pathname === "/subagents" ||
    pathname === "/mbti" ||
    pathname === "/memory"
  ) {
    const tab =
      pathname === "/skills"
        ? "skills"
        : pathname === "/subagents"
          ? "subagents"
          : pathname === "/mbti"
            ? "mbti"
            : pathname === "/memory"
              ? "memory"
              : (pathname.split("/")[2] ?? "");
    const key =
      PERSONALIZATION_TAB_PERMISSIONS[
        tab as keyof typeof PERSONALIZATION_TAB_PERMISSIONS
      ];
    if (key) return typeof key === "string" ? [key] : [...key];
    if (tab) return null;
    return [...PERM.personalization, ...PERM.channels];
  }
  if (pathname === "/connectors" || pathname.startsWith("/connectors/")) {
    return PERM.connectors;
  }
  if (
    pathname === "/skill-packages" ||
    pathname.startsWith("/skill-packages/")
  ) {
    return PERM.skillPackages;
  }
  if (
    pathname === "/knowledge-bases" ||
    pathname.startsWith("/knowledge-bases/")
  ) {
    return PERM.knowledgeBasesPage;
  }
  if (pathname === "/bridge" || pathname.startsWith("/bridge/")) {
    return PERM.bridge;
  }
  if (pathname === "/remote-desktop/desktop" || pathname === "/live-control") {
    return PERM.desktop;
  }
  if (
    pathname === "/remote-desktop/phone" ||
    pathname === "/remote-phone" ||
    pathname.startsWith("/remote-phone/") ||
    pathname === "/remote-android" ||
    pathname.startsWith("/remote-android/")
  ) {
    return PERM.mobile;
  }
  if (
    pathname === "/remote-desktop" ||
    pathname.startsWith("/remote-desktop/")
  ) {
    return ["desktop", "mobile"];
  }
  if (pathname === "/workbench/cloud") {
    return PERM.cloud;
  }
  if (pathname === "/workbench/terminal" || pathname === "/terminal") {
    return PERM.terminal;
  }
  if (pathname === "/workbench/browser" || pathname === "/remote-browser") {
    return PERM.browser;
  }
  if (pathname === "/workbench" || pathname.startsWith("/workbench/")) {
    return PERM.workbench;
  }
  // ACP: no module key this round — admin role only.
  if (pathname === "/acp" || pathname.startsWith("/acp/")) {
    return "admin";
  }
  if (pathname === "/experts" || pathname.startsWith("/experts/")) {
    return PERM.experts;
  }
  if (pathname === "/tasks" || pathname.startsWith("/tasks/")) {
    return PERM.tasks;
  }
  if (pathname === "/token-usage" || pathname.startsWith("/token-usage/")) {
    return PERM.tokenUsage;
  }
  return null;
}

/** True when this route config path should be wrapped in RequirePermission. */
export function routeNeedsPermission(routePath: string): boolean {
  const probe = routePath.replace(/\/\*$/, "").replace(/\/:[^/]+/g, "");
  if (pathPermissionKeys(probe) !== null) return true;
  if (probe === "/personalization" || probe.startsWith("/personalization/")) {
    return true;
  }
  if (probe === "/workbench" || probe.startsWith("/workbench/")) return true;
  if (probe.startsWith("/admin")) return true;
  return false;
}

export function canAccessPath(
  user: PermissionHolder | null | undefined,
  pathname: string,
): boolean {
  const req = pathPermissionKeys(pathname);
  if (req === null) return true;
  return canAccessKeys(user, req);
}
