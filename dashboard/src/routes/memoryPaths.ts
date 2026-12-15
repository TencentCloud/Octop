export const memoryPaths = {
  overview: "/personalization/memory/overview",
  library: "/personalization/memory/library",
  episodes: "/personalization/memory/settings/care/episodes",
  conversations: "/personalization/memory/conversations",
  care: "/personalization/memory/settings/care",
  settings: "/personalization/memory/settings",
  global: "/personalization/memory/settings/global",
  mcp: "/personalization/memory/mcp",
} as const;

export type MemoryArea = keyof typeof memoryPaths;

export const legacyCarePaths = {
  libraryEpisodes: "/personalization/memory/library/episodes",
  care: "/personalization/memory/care",
  proactive: "/personalization/memory/proactive",
  episodes: "/personalization/memory/episodes",
} as const;
