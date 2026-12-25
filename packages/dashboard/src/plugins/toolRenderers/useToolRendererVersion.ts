import { useToolRendererRegistryStore } from "./registry";

/** Re-render when plugin UI modules register/unregister renderers. */
export function useToolRendererVersion(): number {
  return useToolRendererRegistryStore((s) => s.version);
}
