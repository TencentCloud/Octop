import { memoryDashboardApi } from "../../../api/modules/memoryDashboard";
import { readAtlasPages } from "./memoryAtlasLayout";

export function readMemoryTopics(agentId: string, active: () => boolean) {
  return readAtlasPages(
    (offset) =>
      memoryDashboardApi.listEntities(agentId, {
        offset,
        limit: 200,
        order_by: "atom_count",
        order: "desc",
      }),
    active,
  );
}
