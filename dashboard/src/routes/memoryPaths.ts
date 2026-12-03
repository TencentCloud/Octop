export const memoryPaths = {
  overview: "/personalization/memory/overview",
  library: "/personalization/memory/library",
  care: "/personalization/memory/care",
  settings: "/personalization/memory/settings",
  global: "/personalization/memory/settings/global",
  mcp: "/personalization/memory/mcp",
} as const;

export type MemoryArea = keyof typeof memoryPaths;

export const legacyCarePaths = {
  proactive: "/personalization/memory/proactive",
  episodes: "/personalization/memory/episodes",
} as const;
