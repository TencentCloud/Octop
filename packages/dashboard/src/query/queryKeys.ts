export const queryKeys = {
  swarmRun: (userId: number, teamId: string, threadId: string, runId: string) =>
    ["swarmRun", userId, teamId, threadId, runId] as const,
  swarmRoster: (userId: number, teamId: string) =>
    ["swarmRoster", userId, teamId] as const,
  swarm: (userId: number, teamId: string) => ["swarm", userId, teamId] as const,
  connectors: {
    all: ["connectors"] as const,
    instances: (agentId?: string | null) =>
      ["connectors", "instances", agentId ?? "local"] as const,
    catalog: (agentId?: string | null) =>
      ["connectors", "catalog", agentId ?? "local"] as const,
  },
  channels: {
    all: ["channels"] as const,
    list: (agentId?: string | null) =>
      ["channels", "list", agentId ?? "default"] as const,
  },
  skills: {
    all: ["skills"] as const,
    list: (agentId?: string | null) =>
      ["skills", "list", agentId ?? "default"] as const,
  },
  subagents: {
    all: ["subagents"] as const,
    list: (agentId?: string | null) =>
      ["subagents", "list", agentId ?? "default"] as const,
  },
  knowledgeBases: {
    all: ["knowledgeBases"] as const,
    list: (agentId?: string | null) =>
      ["knowledgeBases", "list", agentId ?? "local"] as const,
    capability: (agentId?: string | null) =>
      ["knowledgeBases", "capability", agentId ?? "local"] as const,
  },
  models: {
    all: ["models"] as const,
    resolved: (agentId?: string | null) =>
      ["models", "resolved", agentId ?? "default"] as const,
    active: (agentId?: string | null) =>
      ["models", "active", agentId ?? "default"] as const,
  },
  preferences: {
    all: ["preferences"] as const,
    current: () => ["preferences", "current"] as const,
  },
  browser: {
    all: ["browser"] as const,
    recordReplayStatus: () => ["browser", "recordReplayStatus"] as const,
    bookmarks: () => ["browser", "bookmarks"] as const,
  },
  server: {
    all: ["server"] as const,
    timezone: () => ["server", "timezone"] as const,
    uploadLimit: () => ["server", "uploadLimit"] as const,
    capabilities: () => ["server", "capabilities"] as const,
    toolDisplayNames: () => ["server", "toolDisplayNames"] as const,
    updateStatus: () => ["server", "updateStatus"] as const,
  },
  agents: {
    all: ["agents"] as const,
    hitlEnabled: (agentId?: string | null) =>
      ["agents", "hitlEnabled", agentId ?? "default"] as const,
    acpSessionModes: (runner: string) =>
      ["agents", "acpSessionModes", runner] as const,
    slashCommands: (surface: string) =>
      ["agents", "slashCommands", surface] as const,
  },
  control: {
    all: ["control"] as const,
    cronJobs: (agentId?: string | null) =>
      ["control", "cronJobs", agentId ?? "default"] as const,
    cloudHosts: () => ["control", "cloudHosts"] as const,
    desktop: () => ["control", "desktop"] as const,
    android: () => ["control", "android"] as const,
    tokenUsage: (params?: unknown) =>
      ["control", "tokenUsage", params ?? "default"] as const,
  },
  settings: {
    all: ["settings"] as const,
    embedding: () => ["settings", "embedding"] as const,
    environments: () => ["settings", "environments"] as const,
    mediaGeneration: () => ["settings", "mediaGeneration"] as const,
    searchConfig: () => ["settings", "searchConfig"] as const,
    acpRunners: (scopeId?: string | null) =>
      ["settings", "acpRunners", scopeId ?? "local"] as const,
  },
} as const;
