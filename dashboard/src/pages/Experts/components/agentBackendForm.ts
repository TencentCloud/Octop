import { request } from "../../../api/request";

export const BUILTIN_BACKENDS = ["local_shell", "filesystem"] as const;

/**
 * Types an admin can allow. ``composite`` is a wrapper: the expert form always
 * offers it, and the allow-list only applies to the concrete backends inside.
 */
export const BACKEND_POLICY_TYPES = [
  "local_shell",
  "filesystem",
  "cos",
  "s3",
  "oss",
  "obs",
  "tos",
  "custom",
  "postgres",
  "docker",
  "opensandbox",
  "cubesandbox",
  "e2b_compat",
] as const;

/** Storage kind ``shell`` is the same policy type as builtin ``local_shell``. */
const BACKEND_POLICY_TYPE_ALIASES: Record<string, string> = {
  shell: "local_shell",
};

export function canonicalBackendPolicyType(type: string): string {
  const token = type.toLowerCase();
  return BACKEND_POLICY_TYPE_ALIASES[token] ?? token;
}

const BACKEND_POLICY_LABEL_KEYS: Record<
  (typeof BACKEND_POLICY_TYPES)[number],
  string
> = {
  local_shell: "storage.kindShell",
  filesystem: "storage.kindFilesystem",
  cos: "storage.kindCos",
  s3: "storage.kindS3",
  oss: "storage.kindOss",
  obs: "storage.kindObs",
  tos: "storage.kindTos",
  custom: "storage.kindCustom",
  postgres: "storage.kindPostgres",
  docker: "storage.kindDocker",
  opensandbox: "storage.kindOpensandbox",
  cubesandbox: "storage.kindCubesandbox",
  e2b_compat: "storage.kindE2bCompat",
};

export function backendPolicyTypeLabel(
  type: string,
  t: (key: string) => string,
): string {
  const key =
    BACKEND_POLICY_LABEL_KEYS[type as (typeof BACKEND_POLICY_TYPES)[number]];
  return key ? t(key) : type;
}

/** ``null`` means the user is not restricted. An empty list is also unrestricted. */
export function restrictedBackendTypes(
  allowed: readonly string[] | null | undefined,
): ReadonlySet<string> | null {
  if (!allowed || allowed.length === 0) return null;
  return new Set(allowed.map((type) => canonicalBackendPolicyType(type)));
}

export function isBackendPolicyTypeAllowed(
  type: string,
  allowed: ReadonlySet<string> | null,
): boolean {
  if (!allowed) return true;
  return allowed.has(canonicalBackendPolicyType(type));
}

/** Kept so an expert already saved as ``state`` still shows in the editor. */
export const LEGACY_STATE_BACKEND = "state";
export const DEFAULT_BACKEND: BuiltinBackend = "local_shell";
export type BuiltinBackend = (typeof BUILTIN_BACKENDS)[number];
export type BackendChoice = BuiltinBackend | "composite" | `named:${string}`;

const BACKEND_POLICY_TYPE_SET = new Set<string>(BACKEND_POLICY_TYPES);

/**
 * Create-form default. A user-level preferred type wins when it is allowed.
 * ``composite`` stands in when neither that type nor ``local_shell`` is allowed.
 */
export function defaultCreateBackendChoice(
  allowed: readonly string[] | null | undefined,
  preferred?: string | null,
): string {
  const restricted = restrictedBackendTypes(allowed);
  const requested = canonicalBackendPolicyType((preferred ?? "").trim());
  const choice =
    requested && BACKEND_POLICY_TYPE_SET.has(requested)
      ? requested
      : DEFAULT_BACKEND;
  if (!restricted || isBackendPolicyTypeAllowed(choice, restricted)) {
    return choice;
  }
  if (
    choice !== DEFAULT_BACKEND &&
    isBackendPolicyTypeAllowed(DEFAULT_BACKEND, restricted)
  ) {
    return DEFAULT_BACKEND;
  }
  return "composite";
}

/**
 * Replacement for a create-form backend choice that is outside the allow-list.
 * ``null`` keeps the current value. ``composite`` is always legal. Until the
 * user picks a value, the first allowed concrete backend replaces the
 * placeholder once the storage list has loaded.
 */
export function resolveCreateBackendChoice(
  current: string,
  concreteValues: readonly string[],
  options: { backendsLoading: boolean; userTouched: boolean },
): string | null {
  const concreteAllowed = concreteValues.includes(current);
  if (options.userTouched && (concreteAllowed || current === "composite")) {
    return null;
  }
  if (options.backendsLoading || concreteValues.length === 0) {
    return current === "composite" ? null : "composite";
  }
  const next = concreteValues[0];
  return current === next ? null : next;
}

/**
 * Composite child default under an allow-list.
 * ``null`` keeps the field, ``undefined`` clears a disallowed value.
 */
export function resolveRestrictedCompositeDefault(
  current: string,
  concreteValues: readonly string[],
  backendsLoading: boolean,
): string | null | undefined {
  if (backendsLoading) return null;
  if (concreteValues.includes(current)) return null;
  if (concreteValues.length > 0) return concreteValues[0];
  return undefined;
}

export interface PathMapping {
  path: string;
  backend: string;
}

export interface BackendOption {
  id: number;
  name: string;
  kind: string;
  enabled: boolean;
  bucket?: string | null;
}

export interface FilesystemDefaults {
  default_root_dir: string;
  tree_root: string;
  /**
   * Roots the picker may browse. Windows hosts list every ready drive, so the
   * tree is not confined to whichever drive holds the server's home directory.
   * Older servers omit this — fall back to `tree_root`.
   */
  browse_roots?: string[];
  /**
   * ``{OCTOP_HOME}/agents``. Create forms append the new expert id so the
   * field shows the path the server would assign.
   */
  default_workspace_dir?: string;
  /**
   * Full default workspace for the ``agent_id`` query. The server uses the
   * same rule as agent creation, including a scoped workspace root.
   */
  default_agent_workspace?: string;
  /**
   * True only when a non-root `root_dir` really gets OS-level confinement
   * (Linux + bubblewrap). Elsewhere it only bounds the agent's tool paths, so
   * the UI must not promise a sandbox.
   */
  jail_enforced?: boolean;
  /** True when the Octop server process runs inside a container. */
  in_container?: boolean;
}

export async function fetchFilesystemDefaults(
  agentId?: string,
): Promise<FilesystemDefaults> {
  const id = agentId?.trim();
  const query = id ? `?agent_id=${encodeURIComponent(id)}` : "";
  return request<FilesystemDefaults>(`/filesystem/defaults${query}`);
}

export function isNamedBackend(ref: string): ref is `named:${string}` {
  return ref.startsWith("named:");
}

export function backendRefToSpec(
  ref: string,
  rootDir?: string,
): Record<string, unknown> {
  if (isNamedBackend(ref)) {
    return { type: "named", name: ref.slice("named:".length) };
  }
  if (ref === LEGACY_STATE_BACKEND) {
    return { type: LEGACY_STATE_BACKEND };
  }
  if (ref === "local_shell" || ref === "filesystem") {
    return { type: ref, virtual_mode: true, root_dir: rootDir ?? "/" };
  }
  return { type: ref, virtual_mode: true };
}

export function isValidCompositePath(path: string): boolean {
  const trimmed = path.trim();
  return trimmed.length > 0 && trimmed.startsWith("/") && trimmed !== "/";
}

export function needsRootDirProbe(choice: string): boolean {
  return choice === "local_shell" || choice === "filesystem";
}

export type RootDirProbeCode =
  | "not_directory"
  | "permission_denied"
  | "write_failed"
  | "not_allowed"
  | "outside_home"
  | "outside_root";

export interface RootDirProbeResult {
  ok: boolean;
  code?: RootDirProbeCode;
  detail?: string;
  path?: string;
}

/** Normalize a root_dir for comparisons (empty → ``/``; strip trailing slashes). */
export function normalizeRootDir(rootDir?: string | null): string {
  const trimmed = (rootDir ?? "").trim();
  if (!trimmed || trimmed === "\\" || trimmed === "/") return "/";
  // Strip trailing POSIX or Windows separators (so ``C:/`` → ``C:``).
  const stripped = trimmed.replace(/[/\\]+$/, "");
  return stripped || "/";
}

/** True for POSIX ``/`` or a Windows drive root such as ``C:/`` / ``C:``. */
export function isHostRootDir(rootDir?: string | null): boolean {
  const normalized = normalizeRootDir(rootDir);
  if (normalized === "/") return true;
  return /^[A-Za-z]:$/.test(normalized);
}

/**
 * Mirror of Octop ``_backend_supports_host_skill_packages`` for local UI gates.
 *
 * Host root ``/`` or ``root_dir`` equal to the agent workspace root may mount
 * packages; scoped project roots and non-local backends may not.
 */
export function supportsHostSkillPackages(options: {
  backendChoice: string;
  rootDir?: string | null;
  workspaceDir?: string | null;
}): boolean {
  const choice = options.backendChoice;
  if (choice !== "local_shell" && choice !== "filesystem") {
    return false;
  }
  if (isHostRootDir(options.rootDir)) {
    return true;
  }
  const root = normalizeRootDir(options.rootDir);
  const workspace = normalizeRootDir(options.workspaceDir);
  if (!options.workspaceDir?.trim() || workspace === "/") {
    return false;
  }
  return root === workspace;
}

/** Gate skill-package UI from an agent ``config`` blob (list/detail). */
export function supportsHostSkillPackagesFromConfig(
  config: Record<string, unknown> | null | undefined,
): boolean {
  const parsed = parseBackendSpec(config?.backend);
  const workspaceRaw = config?.workspace_dir;
  const workspaceDir =
    typeof workspaceRaw === "string" && workspaceRaw.trim()
      ? workspaceRaw.trim()
      : null;
  return supportsHostSkillPackages({
    backendChoice: parsed.backendChoice,
    rootDir: parsed.rootDir,
    workspaceDir,
  });
}

/**
 * Whether the ACP page should lock runner enable/edit for this backend.
 *
 * Scoped ``root_dir`` enables the Linux bwrap jail. Host root ``/`` and the
 * agent workspace root are not treated as a jail (Windows defaults to the
 * workspace). Non-local backends count as locked for that UI. The per-agent
 * ``acp_runner`` tool toggle and inbound ``octop acp`` are unaffected.
 */
export function blocksAcpOutbound(options: {
  backendChoice: string;
  rootDir?: string | null;
  workspaceDir?: string | null;
}): boolean {
  const choice = options.backendChoice;
  if (choice !== "local_shell" && choice !== "filesystem") {
    return true;
  }
  if (isHostRootDir(options.rootDir)) {
    return false;
  }
  const root = normalizeRootDir(options.rootDir);
  const workspace = normalizeRootDir(options.workspaceDir);
  if (options.workspaceDir?.trim() && workspace !== "/" && root === workspace) {
    return false;
  }
  return true;
}

/** Detect ACP runner-lock (sandbox) from an agent ``config`` blob. */
export function blocksAcpOutboundFromConfig(
  config: Record<string, unknown> | null | undefined,
  workspaceDir?: string | null,
): boolean {
  const parsed = parseBackendSpec(config?.backend);
  const workspaceRaw = config?.workspace_dir;
  const fromConfig =
    typeof workspaceRaw === "string" && workspaceRaw.trim()
      ? workspaceRaw.trim()
      : null;
  return blocksAcpOutbound({
    backendChoice: parsed.backendChoice,
    rootDir: parsed.rootDir,
    workspaceDir: workspaceDir ?? fromConfig,
  });
}

const WORKSPACE_ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RESERVED_WORKSPACE_IDS = new Set(["api", "admin", "agents", "experts"]);

/** Same shape as the server's short agent id (Crockford base32, 6 chars). */
export function newWorkspaceAgentId(length = 6): string {
  const bytes = new Uint8Array(length);
  for (;;) {
    globalThis.crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (b) => WORKSPACE_ID_ALPHABET[b & 31]).join("");
    if (!RESERVED_WORKSPACE_IDS.has(id.toLowerCase())) return id;
  }
}

export function joinWorkspaceDir(parent: string, agentId: string): string {
  return `${parent.replace(/[/\\]+$/, "")}/${agentId}`;
}

export function workspaceDirBasename(path: string): string {
  const trimmed = path.trim().replace(/[/\\]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/**
 * Workspace directory the user may assign.
 *
 * Only host-rooted ``local_shell`` / ``filesystem`` accept one. A blank value
 * means "let the server pick the default".
 */
export function userWorkspaceDir(options: {
  backendChoice: string;
  rootDir?: string | null;
  workspaceDir?: string | null;
}): string | undefined {
  if (
    options.backendChoice !== "local_shell" &&
    options.backendChoice !== "filesystem"
  ) {
    return undefined;
  }
  if (!isHostRootDir(options.rootDir)) return undefined;
  const text = options.workspaceDir?.trim() ?? "";
  return text || undefined;
}

/**
 * Create payload for a host-root workspace.
 *
 * The prefilled default is ``{OCTOP_HOME}/agents/<id>``. Sending that path
 * together with the same id keeps the folder the server would have chosen.
 */
export function createWorkspaceSelection(options: {
  backendChoice: string;
  rootDir?: string | null;
  workspaceDir?: string | null;
  autoWorkspaceDir?: string | null;
  agentId?: string | null;
}): { workspaceDir?: string; agentId?: string } {
  const workspaceDir = userWorkspaceDir(options);
  const typed = options.agentId?.trim() || undefined;
  const auto = options.autoWorkspaceDir?.trim() || "";
  if (workspaceDir && auto && workspaceDir === auto) {
    const fromPath = workspaceDirBasename(workspaceDir);
    return { workspaceDir, agentId: typed || fromPath || undefined };
  }
  return { workspaceDir, agentId: typed };
}

export function shouldProbeWorkspaceDir(
  choice: string,
  workspaceDir?: string | null,
  autoWorkspaceDir?: string | null,
): boolean {
  const text = workspaceDir?.trim() ?? "";
  if (!text) return false;
  const auto = autoWorkspaceDir?.trim() || "";
  if (auto && text === auto) return false;
  return shouldProbeRootDir(choice, text);
}

export function shouldProbeRootDir(choice: string, rootDir?: string): boolean {
  if (!needsRootDirProbe(choice)) return false;
  return !isHostRootDir(rootDir);
}

export async function probeRootDir(path: string): Promise<RootDirProbeResult> {
  return request<RootDirProbeResult>("/filesystem/probe", {
    method: "POST",
    body: JSON.stringify({ path: path.trim() || "/" }),
  });
}

export type EnsureBwrapStatus = "ready" | "installed" | "skipped" | "degraded";

export interface EnsureBwrapResult {
  status: EnsureBwrapStatus;
  reason?: string;
  detail?: string;
}

export async function ensureBubblewrap(): Promise<EnsureBwrapResult> {
  return request<EnsureBwrapResult>("/filesystem/ensure-bwrap", {
    method: "POST",
  });
}

/** After a successful root_dir probe: ensure bwrap without blocking save. */
export async function ensureBubblewrapAfterProbe(): Promise<EnsureBwrapResult> {
  try {
    return await ensureBubblewrap();
  } catch {
    return {
      status: "degraded",
      reason: "install_failed",
      detail: "",
    };
  }
}

export function ensureBwrapToastKind(
  status: EnsureBwrapStatus,
): "none" | "success" | "warning" {
  if (status === "ready" || status === "skipped") return "none";
  if (status === "installed") return "success";
  return "warning";
}

export function ensureBwrapMessage(
  result: EnsureBwrapResult,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  return t(`experts.ensureBwrap.${result.status}`, {
    detail: result.detail ?? "",
  });
}

export function rootDirProbeMessage(
  result: RootDirProbeResult,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (result.ok) return "";
  const code = result.code ?? "write_failed";
  const key = `experts.rootDirProbe.${code}`;
  return t(key, { detail: result.detail ?? "" });
}

export function validatePathMappings(
  mappings: PathMapping[],
  t: (key: string) => string,
): string | null {
  for (const mapping of mappings) {
    if (!mapping.backend) continue;
    const trimmed = mapping.path.trim();
    if (!trimmed) return t("experts.backendModes.pathInvalidRoot");
    if (trimmed === "/" || !trimmed.startsWith("/")) {
      return t("experts.backendModes.pathInvalidRoot");
    }
  }
  return null;
}

export function buildBackendSpec(
  choice: string,
  compositeDefault: string,
  pathMappings: PathMapping[],
  rootDir?: string,
): Record<string, unknown> {
  if (choice === "composite") {
    const routes: Record<string, unknown> = {};
    for (const mapping of pathMappings) {
      if (!isValidCompositePath(mapping.path) || !mapping.backend) continue;
      routes[mapping.path.trim()] = backendRefToSpec(mapping.backend);
    }
    return {
      type: "composite",
      default: backendRefToSpec(compositeDefault),
      routes,
    };
  }
  return backendRefToSpec(choice, rootDir);
}

/**
 * Backend written when saving an expert.
 *
 * Managed experts hide the backend picker, so the form never registers
 * `backend_choice`. Rebuilding from that missing value calls `startsWith`
 * on undefined. Keep the stored spec; the server pins the filesystem root.
 */
export function backendSpecForAgentSave(
  kind: string | undefined,
  storedBackend: unknown,
  choice: string | undefined,
  compositeDefault: string,
  pathMappings: PathMapping[],
  rootDir?: string,
): unknown {
  if (kind === "managed" || !choice) return storedBackend;
  return buildBackendSpec(choice, compositeDefault, pathMappings, rootDir);
}

function specToBackendRef(spec: Record<string, unknown>): string {
  const type = String(spec.type ?? "");
  if (type === "named") {
    const name = spec.name;
    return typeof name === "string" ? `named:${name}` : DEFAULT_BACKEND;
  }
  if (
    type === LEGACY_STATE_BACKEND ||
    BUILTIN_BACKENDS.includes(type as BuiltinBackend)
  ) {
    return type;
  }
  return DEFAULT_BACKEND;
}

export function parseBackendSpec(spec: unknown): {
  backendChoice: string;
  compositeDefault: string;
  pathMappings: PathMapping[];
  rootDir: string;
} {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    return {
      backendChoice: DEFAULT_BACKEND,
      compositeDefault: DEFAULT_BACKEND,
      pathMappings: [],
      rootDir: "/",
    };
  }
  const obj = spec as Record<string, unknown>;
  const rootDir = typeof obj.root_dir === "string" ? obj.root_dir : "/";
  if (obj.type !== "composite") {
    return {
      backendChoice: specToBackendRef(obj),
      compositeDefault: DEFAULT_BACKEND,
      pathMappings: [],
      rootDir,
    };
  }
  const defaultSpec = obj.default;
  const compositeDefault =
    defaultSpec &&
    typeof defaultSpec === "object" &&
    !Array.isArray(defaultSpec)
      ? specToBackendRef(defaultSpec as Record<string, unknown>)
      : DEFAULT_BACKEND;
  const routes = obj.routes;
  const pathMappings: PathMapping[] = [];
  if (routes && typeof routes === "object" && !Array.isArray(routes)) {
    for (const [path, routeSpec] of Object.entries(routes)) {
      if (
        routeSpec &&
        typeof routeSpec === "object" &&
        !Array.isArray(routeSpec)
      ) {
        pathMappings.push({
          path,
          backend: specToBackendRef(routeSpec as Record<string, unknown>),
        });
      }
    }
  }
  return {
    backendChoice: "composite",
    compositeDefault,
    pathMappings,
    rootDir: "/",
  };
}

export function builtinLabel(
  mode: BuiltinBackend | typeof LEGACY_STATE_BACKEND,
  t: (key: string) => string,
): string {
  const keys: Record<BuiltinBackend | typeof LEGACY_STATE_BACKEND, string> = {
    local_shell: "experts.backendModes.localShell",
    filesystem: "experts.backendModes.filesystem",
    state: "experts.backendModes.state",
  };
  return t(keys[mode]);
}

export function builtinDesc(
  mode: string,
  t: (key: string) => string,
): { text: string; warning?: string } | null {
  if (mode === "composite")
    return { text: t("experts.backendModes.compositeDesc") };
  if (isNamedBackend(mode)) return null;
  const keys: Record<string, string> = {
    local_shell: "experts.backendModes.localShellDesc",
    filesystem: "experts.backendModes.filesystemDesc",
    state: "experts.backendModes.stateDesc",
  };
  if (!keys[mode]) return null;
  const result: { text: string; warning?: string } = { text: t(keys[mode]) };
  if (mode === "local_shell") {
    result.warning = t("experts.backendModes.localShellWarning");
  }
  return result;
}
