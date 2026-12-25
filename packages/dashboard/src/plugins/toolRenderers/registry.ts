import { create } from "zustand";
import type { ComponentType } from "react";
import type {
  ParsedToolOutput,
  ToolRendererRegistration,
  ToolRenderProps,
} from "./types";

const byKey = new Map<string, ToolRendererRegistration>();
const byToolName = new Map<string, ToolRendererRegistration>();

export const useToolRendererRegistryStore = create<{ version: number }>()(
  () => ({ version: 0 }),
);

function rendererKey(pluginId: string, id: string): string {
  return `${pluginId}::${id}`;
}

function bump(): void {
  useToolRendererRegistryStore.setState((s) => ({ version: s.version + 1 }));
}

/** Subscribe to registry changes (plugin UI load / unload). */
export function subscribeToolRenderers(listener: () => void): () => void {
  return useToolRendererRegistryStore.subscribe(() => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

export function getToolRendererVersion(): number {
  return useToolRendererRegistryStore.getState().version;
}

export function clearToolRenderers(): void {
  byKey.clear();
  byToolName.clear();
  bump();
}

export function registerToolRenderer(reg: ToolRendererRegistration): void {
  byKey.set(rendererKey(reg.pluginId, reg.id), reg);
  for (const tool of reg.tools ?? []) {
    const name = tool.trim();
    if (!name) continue;
    byToolName.set(name, reg);
  }
  bump();
}

export function unregisterPluginRenderers(pluginId: string): void {
  let changed = false;
  for (const [key, reg] of Array.from(byKey.entries())) {
    if (reg.pluginId === pluginId) {
      byKey.delete(key);
      changed = true;
    }
  }
  for (const [tool, reg] of Array.from(byToolName.entries())) {
    if (reg.pluginId === pluginId) {
      byToolName.delete(tool);
      changed = true;
    }
  }
  if (changed) bump();
}

export function resolveToolRenderer(opts: {
  toolName?: string;
  pluginId?: string | null;
  parsed: ParsedToolOutput;
}): ToolRendererRegistration | null {
  const { toolName, pluginId, parsed } = opts;
  const hint = parsed.octopUi;
  if (hint?.renderer) {
    if (pluginId) {
      const hit = byKey.get(rendererKey(pluginId, hint.renderer));
      if (hit) return hit;
    }
    for (const reg of byKey.values()) {
      if (reg.id === hint.renderer) return reg;
    }
  }
  if (toolName) {
    const byTool = byToolName.get(toolName);
    if (byTool) return byTool;
  }
  return null;
}

export function listRegisteredRenderers(): ToolRendererRegistration[] {
  return [...byKey.values()];
}

export type { ComponentType, ToolRenderProps };
