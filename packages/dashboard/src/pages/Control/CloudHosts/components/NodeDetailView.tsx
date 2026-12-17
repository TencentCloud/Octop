import { NodeDetailStateProvider } from "./nodeDetailContext";
import { NodeDetailHero } from "./NodeDetailHero";
import { NodeDetailMetrics } from "./NodeDetailMetrics";
import { useNodeDetailState } from "./useNodeDetailState";

export type { DetailInstance, DetailRange } from "./nodeDetailModel";

export default function NodeDetailView(
  props: Parameters<typeof useNodeDetailState>[0],
) {
  const state = useNodeDetailState(props);
  return (
    <NodeDetailStateProvider value={state}>
      <div className="flex min-w-0 flex-col gap-3.5 pt-1 pb-0.5 text-[#202735] max-[520px]:gap-2.75">
        <NodeDetailHero />
        <NodeDetailMetrics />
      </div>
    </NodeDetailStateProvider>
  );
}
