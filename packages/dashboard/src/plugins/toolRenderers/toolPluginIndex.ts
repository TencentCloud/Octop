import { create } from "zustand";
import type { InstalledPlugin } from "@/api/modules/plugins";

/** tool_name → plugin_id from the last loaded plugin list. */
const toolToPlugin = new Map<string, string>();

export const useToolPluginIndexStore = create<{
  ready: boolean;
  version: number;
}>()(() => ({ ready: false, version: 0 }));

export function updateToolPluginIndex(plugins: InstalledPlugin[]): void {
  toolToPlugin.clear();
  for (const plugin of plugins) {
    if (plugin.error) continue;
    for (const tool of plugin.tools ?? []) {
      if (tool.name) {
        toolToPlugin.set(tool.name, plugin.id);
      }
    }
  }
  useToolPluginIndexStore.setState((s) => ({
    ready: true,
    version: s.version + 1,
  }));
}

/** Drop the catalog (tests). Lookups stay unknown until the next update. */
export function clearToolPluginIndex(): void {
  toolToPlugin.clear();
  useToolPluginIndexStore.setState((s) => ({
    ready: false,
    version: s.version + 1,
  }));
}

export function isToolPluginIndexReady(): boolean {
  return useToolPluginIndexStore.getState().ready;
}

export function subscribeToolPluginIndex(listener: () => void): () => void {
  return useToolPluginIndexStore.subscribe(() => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

export function getToolPluginIndexVersion(): number {
  return useToolPluginIndexStore.getState().version;
}

/** Re-render after the installed-plugin list arrives. */
export function useToolPluginIndexVersion(): number {
  return useToolPluginIndexStore((s) => s.version);
}

export function lookupPluginIdForTool(
  toolName: string | undefined,
): string | null {
  if (!toolName) return null;
  return toolToPlugin.get(toolName) ?? null;
}
