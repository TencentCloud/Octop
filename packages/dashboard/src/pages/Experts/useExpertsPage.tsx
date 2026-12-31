import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Input, Tooltip } from "@octop/ui";
import { message } from "@/utils/message";
import { RefreshCw, Search } from "lucide-react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { request } from "@/api/request";
import {
  publishedExpertsApi,
  type PublishedExpert,
} from "@/api/modules/publishedExperts";
import { useAgent } from "@/context/AgentContext";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useCardTableView } from "@/hooks/useCardTableView";
import type { OctopAgent } from "@/context/AgentContext";
import type { ExpertSummary } from "./components/ExpertCard";
import { type CreateFromTemplateSource } from "./components/CreateFromExpertDrawer";
import { isOwnedExpert, ownedExperts } from "@/utils/sharedExpert";
import {
  matchesExpertLocation,
  type ExpertLocationFilter,
} from "@/utils/resourceAudience";
import { ResourceAudienceFilter } from "@/components/ResourceAudienceFilter";
import { apiErrorMessage } from "@/utils/apiError";
import { navAllowed } from "@/utils/permissions";
import { SPINNING_CLASS, TOOLBAR_ICON_BTN_CLASS } from "./expertStyles";

export const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
export const EMPTY_LAYOUT_MOBILE_CLASS = "border-0 rounded-none bg-transparent";
export const GRID_TOOLBAR_LEFT_CLASS =
  "flex min-w-0 flex-wrap items-center gap-2.5";
export const GRID_COUNT_CLASS =
  "text-[13px] whitespace-nowrap text-muted-foreground";
export const TOOLBAR_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.25 box-border rounded-[9px] border border-input bg-card px-2.5 text-[13px] leading-none font-medium whitespace-nowrap text-foreground shadow-(--shadow-surface) transition-[background-color,border-color,color] duration-150 hover:border-(--border-strong) hover:bg-(--chip)";
export const SEARCH_EMPTY_CLASS =
  "px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground";

export type TabKey = "my" | "teams" | "market";

const ROSTER_RETRY_MS = [1_000, 3_000, 10_000];

export function tabFromQuery(raw: string | null): TabKey | null {
  if (raw === "library" || raw === "market") return "market";
  if (raw === "managed") return "my";
  if (raw === "my" || raw === "teams") return raw;
  return null;
}

export type ViewMode = "card" | "table";
export const VIEW_STORAGE_KEY = "octop:experts-view";

export function loadViewMode(): ViewMode {
  const stored = localStorage.getItem(VIEW_STORAGE_KEY);
  return stored === "table" ? "table" : "card";
}

export async function fetchPublishedExperts(): Promise<PublishedExpert[]> {
  return publishedExpertsApi.list();
}

export function textMatchesQuery(
  query: string,
  ...parts: Array<string | null | undefined>
): boolean {
  if (!query) return true;
  return parts.some((part) => (part ?? "").toLowerCase().includes(query));
}

export function installedExpertIdsFromAgents(
  agents: Pick<OctopAgent, "template_name" | "config">[],
): Set<string> {
  const ids = new Set<string>();
  for (const agent of agents) {
    const fromTemplate = agent.template_name?.trim();
    if (fromTemplate) {
      ids.add(fromTemplate);
      continue;
    }
    const legacy = agent.config?.expert_id;
    if (typeof legacy === "string" && legacy.trim()) {
      ids.add(legacy.trim());
    }
  }
  return ids;
}

export function useExpertsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lang: "zh" | "en" = i18n.language?.startsWith("zh") ? "zh" : "en";
  const isMobile = useIsMobile();
  const { agents, refresh: refreshAgents } = useAgent((state) => ({
    agents: state.agents,
    refresh: state.refresh,
  }));
  const currentUser = useCurrentUser();
  const canAddCloudExpert = navAllowed(currentUser, "bridge");
  const openCloudCollab = useCallback(() => {
    navigate("/bridge?create=1");
  }, [navigate]);

  // ── Tab state ──────────────────────────────────────────────────
  // Deep links may arrive as ?tab=. Apply once, then drop the param so the
  // address bar stays /experts while the user switches tabs.
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (searchParams.get("create") === "team") return "teams";
    return tabFromQuery(searchParams.get("tab")) ?? "my";
  });
  const { viewMode, setViewMode, showCardView } =
    useCardTableView(loadViewMode());
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchNeedle = searchQuery.trim().toLowerCase();
  const [locationFilter, setLocationFilter] =
    useState<ExpertLocationFilter>("all");

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [, publishedList] = await Promise.all([
        refreshAgents({ silent: true, force: true }),
        fetchPublishedExperts(),
      ]);
      setPublishedExperts(publishedList);
    } catch (err: unknown) {
      message.error(
        err instanceof Error ? err.message : t("experts.loadFailed"),
      );
    } finally {
      setRefreshing(false);
    }
  }, [refreshAgents, t]);

  const onViewChange = (value: string | number) => {
    const mode = value === "table" ? "table" : "card";
    setViewMode(mode);
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
  };

  const [publishedExperts, setPublishedExperts] = useState<PublishedExpert[]>(
    [],
  );
  const [publishedExpertLoading, setPublishedExpertLoading] = useState(false);

  const publishedByAgentId = useMemo(() => {
    const map: Record<string, PublishedExpert> = {};
    for (const item of publishedExperts) {
      if (item.source_agent_id) {
        map[item.source_agent_id] = item;
      }
    }
    return map;
  }, [publishedExperts]);

  const refreshPublishedExperts = useCallback(async () => {
    try {
      setPublishedExperts(await fetchPublishedExperts());
    } catch (err: unknown) {
      message.error(
        err instanceof Error ? err.message : t("experts.loadFailed"),
      );
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    setPublishedExpertLoading(true);
    fetchPublishedExperts()
      .then((publishedData) => {
        if (!cancelled) {
          setPublishedExperts(publishedData);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        message.error(
          err instanceof Error ? err.message : t("experts.loadFailed"),
        );
      })
      .finally(() => {
        if (!cancelled) {
          setPublishedExpertLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  // ── Local agent state (extends AgentContext for optimistic updates) ──
  const ownedAgents = useMemo(() => ownedExperts(agents), [agents]);
  const [localAgents, setLocalAgents] = useState<OctopAgent[]>(agents);
  const expertAgents = useMemo(
    () => localAgents.filter((item) => item.kind !== "team"),
    [localAgents],
  );
  const teamAgents = useMemo(
    () => localAgents.filter((item) => item.kind === "team"),
    [localAgents],
  );
  // A slow roster can finish in the background after the list is returned.
  // Share one bounded retry sequence across cards and wait for each read.
  const missingRoster = teamAgents.some(
    (team) => team.roster_state === "unknown",
  );
  useEffect(() => {
    if (!missingRoster) return;
    let cancelled = false;
    let timer: number;
    let attempt = 0;
    const schedule = () => {
      if (cancelled || attempt === ROSTER_RETRY_MS.length) return;
      timer = window.setTimeout(() => {
        void refreshAgents({ silent: true }).then(schedule);
      }, ROSTER_RETRY_MS[attempt++]);
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [missingRoster, refreshAgents]);
  const visibleExpertAgents = useMemo(
    () =>
      expertAgents.filter(
        (agent) =>
          matchesExpertLocation(agent, locationFilter) &&
          textMatchesQuery(
            searchNeedle,
            agent.name,
            agent.description,
            agent.template_name,
          ),
      ),
    [expertAgents, locationFilter, searchNeedle],
  );
  const visibleTeamAgents = useMemo(
    () =>
      teamAgents.filter(
        (agent) =>
          matchesExpertLocation(agent, locationFilter) &&
          textMatchesQuery(searchNeedle, agent.name, agent.description),
      ),
    [locationFilter, searchNeedle, teamAgents],
  );

  const locationFilterControl = useMemo(
    () => (
      <ResourceAudienceFilter
        includeCloud
        value={locationFilter}
        onChange={(value) => setLocationFilter(value as ExpertLocationFilter)}
      />
    ),
    [locationFilter],
  );
  const pickableExperts = useMemo(
    () =>
      agents.filter(
        (item) =>
          item.kind !== "team" && (isOwnedExpert(item) || item.is_shared),
      ),
    [agents],
  );
  const localTeamMembers = useMemo(
    () => pickableExperts.filter((item) => !item.bridge),
    [pickableExperts],
  );
  const [newAgentId, setNewAgentId] = useState<string | null>(null);

  useEffect(() => {
    setLocalAgents(agents);
  }, [agents]);

  const handleStateChange = useCallback((agentId: string, newState: string) => {
    setLocalAgents((prev) =>
      prev.map((a) => (a.agent_id === agentId ? { ...a, state: newState } : a)),
    );
  }, []);

  const handleDeleted = useCallback(
    (agentId: string) => {
      setLocalAgents((prev) =>
        prev
          .filter((item) => item.agent_id !== agentId)
          .map((item) =>
            item.kind === "team" && item.member_ids?.includes(agentId)
              ? {
                  ...item,
                  member_ids: item.member_ids.filter((id) => id !== agentId),
                }
              : item,
          ),
      );
      void refreshAgents({ force: true });
    },
    [refreshAgents],
  );

  // ── Edit Drawer ────────────────────────────────────────────────
  const [compactTarget, setCompactTarget] = useState<string | null>(null);
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const [teamDrawer, setTeamDrawer] = useState<
    { mode: "create" } | { mode: "edit"; team: OctopAgent } | null
  >(null);
  useEffect(() => {
    const target = searchParams.get("compactModel");
    if (!target) return;
    const agent = localAgents.find((item) => item.agent_id === target);
    if (!agent) return;
    if (
      agent.is_owner ||
      currentUser?.role === "admin" ||
      agent.user_id === currentUser?.id
    ) {
      setCompactTarget(target);
      setEditAgent(agent);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("compactModel");
    setSearchParams(next, { replace: true });
  }, [localAgents, currentUser, searchParams, setSearchParams]);
  const [managedOpen, setManagedOpen] = useState(false);

  const handleEditSaved = useCallback(
    (
      updated: Pick<
        OctopAgent,
        | "agent_id"
        | "name"
        | "description"
        | "default_model"
        | "is_shared"
        | "color"
        | "icon_url"
      >,
    ) => {
      setEditAgent(null);
      setCompactTarget(null);
      setLocalAgents((prev) =>
        prev.map((a) =>
          a.agent_id === updated.agent_id
            ? {
                ...a,
                name: updated.name,
                description: updated.description,
                default_model: updated.default_model,
                is_shared: updated.is_shared,
                color: updated.color,
                icon_url: updated.icon_url,
              }
            : a,
        ),
      );
      void refreshAgents({ silent: true, force: true });
    },
    [refreshAgents],
  );

  // ── Create-from-expert Drawer / Market create success ──────────
  const [createSource, setCreateSource] =
    useState<CreateFromTemplateSource | null>(null);

  const handleCreated = useCallback(
    (agentId: string, _agentName?: string) => {
      setCreateSource(null);
      void refreshAgents({ silent: true, force: true });
      setActiveTab("my");
      setNewAgentId(agentId);
      setTimeout(() => setNewAgentId(null), 1000);
    },
    [refreshAgents],
  );

  const [defaultCreating, setDefaultCreating] = useState(false);

  const openDefaultCreate = useCallback(async () => {
    setDefaultCreating(true);
    try {
      const expert = await request<ExpertSummary>("/experts/default");
      setCreateSource({ kind: "builtin", expert });
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("experts.createFailed"), t));
    } finally {
      setDefaultCreating(false);
    }
  }, [t]);

  // Chat nav deep links: ?tab= and ?create=expert|team. Drop them after apply.
  useEffect(() => {
    const tab = searchParams.get("tab");
    const create = searchParams.get("create");
    if (!tab && !create) return;
    const nextTab = tabFromQuery(tab);
    if (create === "team") setActiveTab("teams");
    else if (create === "expert") setActiveTab("my");
    else if (nextTab) setActiveTab(nextTab);
    if (create === "team") setTeamDrawer({ mode: "create" });
    if (create === "expert") void openDefaultCreate();
    const next = new URLSearchParams(searchParams);
    next.delete("tab");
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [openDefaultCreate, searchParams, setSearchParams]);

  const openExpertMarket = useCallback(() => {
    setActiveTab("market");
  }, []);

  // ── "Installed" badge lookup (template_name column; legacy config.expert_id) ──
  const agentExpertIds = useMemo(
    () => installedExpertIdsFromAgents(ownedAgents),
    [ownedAgents],
  );

  const refreshButton = useMemo(
    () => (
      <Tooltip title={t("common.refresh")}>
        <button
          className={TOOLBAR_ICON_BTN_CLASS}
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          type="button"
        >
          <RefreshCw
            size={14}
            className={refreshing ? SPINNING_CLASS : undefined}
          />
        </button>
      </Tooltip>
    ),
    [handleRefresh, refreshing, t],
  );

  const toolbarSearch = useMemo(
    () => (
      <Input
        size="small"
        className="w-44 max-w-full min-w-30 max-sm:w-auto max-sm:flex-[1_1_160px]"
        prefix={<Search size={14} />}
        allowClear
        value={searchQuery}
        placeholder={t("experts.searchPlaceholder")}
        onChange={(event) => setSearchQuery(event.target.value)}
      />
    ),
    [searchQuery, t],
  );

  // ── Render helpers ─────────────────────────────────────────────

  return {
    t,
    i18n,
    navigate,
    lang,
    isMobile,
    agents,
    refreshAgents,
    currentUser,
    canAddCloudExpert,
    openCloudCollab,
    searchParams,
    setSearchParams,
    activeTab,
    setActiveTab,
    viewMode,
    setViewMode,
    showCardView,
    refreshing,
    setRefreshing,
    searchQuery,
    setSearchQuery,
    searchNeedle,
    locationFilter,
    setLocationFilter,
    handleRefresh,
    onViewChange,
    publishedExperts,
    setPublishedExperts,
    publishedExpertLoading,
    setPublishedExpertLoading,
    publishedByAgentId,
    refreshPublishedExperts,
    ownedAgents,
    localAgents,
    setLocalAgents,
    expertAgents,
    teamAgents,
    visibleExpertAgents,
    visibleTeamAgents,
    locationFilterControl,
    pickableExperts,
    localTeamMembers,
    newAgentId,
    setNewAgentId,
    handleStateChange,
    handleDeleted,
    editAgent,
    setEditAgent,
    compactTarget,
    setCompactTarget,
    teamDrawer,
    setTeamDrawer,
    managedOpen,
    setManagedOpen,
    handleEditSaved,
    createSource,
    setCreateSource,
    handleCreated,
    defaultCreating,
    setDefaultCreating,
    openDefaultCreate,
    openExpertMarket,
    agentExpertIds,
    refreshButton,
    toolbarSearch,
  };
}

export type ExpertsPageModel = ReturnType<typeof useExpertsPage>;
