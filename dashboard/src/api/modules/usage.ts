import { request, requestBlobWithHeaders } from "../request";
import type {
  UsageContextResponse,
  UsageExportResult,
  UsageLedgerResponse,
  UsageOverviewResponse,
  UsageSessionSort,
  UsageSessionsResponse,
  UsageSourceFilter,
  UsageSplitBy,
  UsageUserOption,
} from "../types/usage";

export interface UsageQueryScope {
  isAdmin: boolean;
  window: string;
  userId?: number | null;
  agentId?: string | null;
  source?: UsageSourceFilter;
  model?: string | null;
}

function buildParams(
  scope: UsageQueryScope,
  extra?: Record<string, string | number | undefined | null>,
): string {
  const qs = new URLSearchParams({ window: scope.window });
  if (scope.isAdmin && scope.userId != null) {
    qs.set("user_id", String(scope.userId));
  }
  if (scope.agentId) {
    qs.set("agent_id", scope.agentId);
  }
  if (scope.source && scope.source !== "all") {
    qs.set("source", scope.source);
  }
  if (scope.model && scope.model !== "all") {
    qs.set("model", scope.model);
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        qs.set(k, String(v));
      }
    }
  }
  return qs.toString();
}

function basePath(isAdmin: boolean): string {
  return isAdmin ? "/admin/usage" : "/usage";
}

export const usageApi = {
  listUsers: (): Promise<UsageUserOption[]> =>
    request<UsageUserOption[]>("/users"),

  getOverview: (
    scope: UsageQueryScope,
    splitBy: UsageSplitBy = "model",
  ): Promise<UsageOverviewResponse> =>
    request<UsageOverviewResponse>(
      `${basePath(scope.isAdmin)}/overview?${buildParams(scope, {
        split_by: splitBy,
      })}`,
    ),

  getLedger: (
    scope: UsageQueryScope,
    opts: { query?: string; limit?: number; offset?: number } = {},
  ): Promise<UsageLedgerResponse> =>
    request<UsageLedgerResponse>(
      `${basePath(scope.isAdmin)}/ledger?${buildParams(scope, {
        q: opts.query,
        limit: opts.limit ?? 20,
        offset: opts.offset ?? 0,
      })}`,
    ),

  getSessions: (
    scope: UsageQueryScope,
    opts: { sortBy?: UsageSessionSort; query?: string; limit?: number } = {},
  ): Promise<UsageSessionsResponse> =>
    request<UsageSessionsResponse>(
      `${basePath(scope.isAdmin)}/sessions?${buildParams(scope, {
        sort_by: opts.sortBy ?? "tokens",
        q: opts.query,
        limit: opts.limit ?? 30,
      })}`,
    ),

  getContext: (scope: UsageQueryScope): Promise<UsageContextResponse> =>
    request<UsageContextResponse>(
      `${basePath(scope.isAdmin)}/context?${buildParams({
        isAdmin: scope.isAdmin,
        window: scope.window,
        userId: scope.userId,
        agentId: scope.agentId,
      })}`,
    ),

  exportXlsx: async (scope: UsageQueryScope): Promise<UsageExportResult> => {
    const { blob, headers } = await requestBlobWithHeaders(
      `${basePath(scope.isAdmin)}/export.xlsx?${buildParams(scope)}`,
    );
    const truncated = headers.get("x-octop-export-truncated") === "true";
    const exportedRows = Number(headers.get("x-octop-export-rows") || "0") || 0;
    const totalRows =
      Number(headers.get("x-octop-export-total-rows") || "0") || 0;
    return { blob, truncated, exportedRows, totalRows };
  },
};
