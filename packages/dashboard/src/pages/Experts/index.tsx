/**
 * Experts page — redesigned as Agents Management Centre.
 *
 * Tab A: user's experts, shown as a card grid with start/stop/edit/delete.
 * Tab B: octop.cloud expert market, plus templates published by users on this instance.
 *
 * API (all via request() which already prefixes /api):
 *   GET  /experts/default                 → blank expert seed
 *   GET  /experts/published               → templates published on this instance
 *   GET  /experts/hub                     → octop.cloud market cards (+ scenes)
 *   GET  /experts/hub/{slug}              → market detail + quick prompts
 *   POST /experts/hub/{slug}/install      → create agent from market
 *   GET  /agents                          → via AgentContext
 *   POST /agents/from-expert/{id}         → create agent (via CreateFromExpertDrawer)
 *   POST /agents/{id}/start|stop          → lifecycle (via AgentCard)
 *   PATCH /agents/{id}                    → edit (via EditAgentDrawer)
 *   DELETE /agents/{id}                   → delete (via AgentCard)
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Input, Tabs, Segmented, Tooltip } from "@/ui";
import { message } from "@/utils/message";

import {
  Cable,
  Cloudy,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Store,
} from "lucide-react";
import { cn } from "@octop/ui";
import PageShell from "../../layouts/PageShell";
import BetaBadge from "../../components/BetaBadge";
import TabLabel from "../../components/TabLabel";
import StreamSetupGuide from "../../components/StreamSetupGuide/StreamSetupGuide";
import { useIsMobile } from "../../hooks/useIsMobile";
import { request } from "../../api/request";
import {
  publishedExpertsApi,
  type PublishedExpert,
} from "../../api/modules/publishedExperts";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import { useCardTableView } from "../../hooks/useCardTableView";
import type { OctopAgent } from "../../context/AgentContext";
import { AgentCard } from "./components/AgentCard";
import type { ExpertSummary } from "./components/ExpertCard";
import EditAgentDrawer from "./components/EditAgentDrawer";
import CreateFromExpertDrawer, {
  type CreateFromTemplateSource,
} from "./components/CreateFromExpertDrawer";
import ManagedDrawer from "./components/ManagedDrawer";
import TeamDrawer from "./components/TeamDrawer";
import type { TeamRecord } from "../../api/modules/teams";
import { TeamCard } from "./components/TeamCard";
import AgentExpertsTable from "./components/AgentExpertsTable";
import ExpertMarketTab from "./components/ExpertMarketTab";
import { OctopEmptyMascot } from "../../components/EmptyState";
import { isOwnedExpert, ownedExperts } from "../../utils/sharedExpert";
import {
  matchesExpertLocation,
  type ExpertLocationFilter,
} from "../../utils/resourceAudience";
import { ResourceAudienceFilter } from "../../components/ResourceAudienceFilter";
import { apiErrorMessage } from "../../utils/apiError";
import { navAllowed } from "../../utils/permissions";
import {
  CARD_GRID_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  SPINNING_CLASS,
  TITLE_WITH_BETA_CLASS,
  TOOLBAR_BTN_PRIMARY_CLASS,
  TOOLBAR_ICON_BTN_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "./expertStyles";
import "./experts.css";

const EMPTY_LAYOUT_CLASS = "flex h-full min-h-0 flex-col overflow-auto";
const EMPTY_LAYOUT_MOBILE_CLASS = "border-0 rounded-none bg-transparent";
const GRID_TOOLBAR_LEFT_CLASS = "flex min-w-0 flex-wrap items-center gap-2.5";
const GRID_COUNT_CLASS = "text-[13px] whitespace-nowrap text-muted-foreground";
const TOOLBAR_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-[5px] box-border rounded-[9px] border border-input bg-card px-2.5 text-[13px] leading-none font-medium whitespace-nowrap text-foreground shadow-[var(--shadow-surface)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--chip)]";
const SEARCH_EMPTY_CLASS =
  "px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground";

type TabKey = "my" | "teams" | "market";

function tabFromQuery(raw: string | null): TabKey | null {
  if (raw === "library" || raw === "market") return "market";
  if (raw === "managed") return "my";
  if (raw === "my" || raw === "teams") return raw;
  return null;
}

type ViewMode = "card" | "table";
const VIEW_STORAGE_KEY = "octop:experts-view";

function loadViewMode(): ViewMode {
  const stored = localStorage.getItem(VIEW_STORAGE_KEY);
  return stored === "table" ? "table" : "card";
}

async function fetchPublishedExperts(): Promise<PublishedExpert[]> {
  return publishedExpertsApi.list();
}

function textMatchesQuery(
  query: string,
  ...parts: Array<string | null | undefined>
): boolean {
  if (!query) return true;
  return parts.some((part) => (part ?? "").toLowerCase().includes(query));
}

function installedExpertIdsFromAgents(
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

export default function ExpertsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const lang: "zh" | "en" = i18n.language?.startsWith("zh") ? "zh" : "en";
  const isMobile = useIsMobile();
  const { agents, refresh: refreshAgents } = useAgent();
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
  const { viewMode, setViewMode, showCardView } = useCardTableView(
    loadViewMode(),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchNeedle = searchQuery.trim().toLowerCase();
  const [locationFilter, setLocationFilter] =
    useState<ExpertLocationFilter>("all");

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [agentList, publishedList] = await Promise.all([
        request<OctopAgent[]>("/agents"),
        fetchPublishedExperts(),
      ]);
      setLocalAgents(agentList);
      setPublishedExperts(publishedList);
      await refreshAgents({ silent: true, force: true });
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
      void refreshAgents();
    },
    [refreshAgents],
  );

  // ── Edit Drawer ────────────────────────────────────────────────
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const [teamDrawer, setTeamDrawer] = useState<
    { mode: "create" } | { mode: "edit"; team: OctopAgent } | null
  >(null);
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
      void refreshAgents({ silent: true });
    },
    [refreshAgents],
  );

  // ── Create-from-expert Drawer / Market create success ──────────
  const [createSource, setCreateSource] =
    useState<CreateFromTemplateSource | null>(null);

  const handleCreated = useCallback(
    (agentId: string, _agentName?: string) => {
      setCreateSource(null);
      void refreshAgents({ silent: true });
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
        className="w-[176px] max-w-full min-w-[120px] max-[640px]:w-auto max-[640px]:flex-[1_1_160px]"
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

  const myExpertsContent = useMemo(() => {
    if (expertAgents.length === 0) {
      return (
        <div
          className={cn(
            EMPTY_LAYOUT_CLASS,
            isMobile && EMPTY_LAYOUT_MOBILE_CLASS,
          )}
        >
          <StreamSetupGuide
            className="flex-1"
            wide
            plain
            icon={<OctopEmptyMascot />}
            title={t("experts.emptyGuideTitle")}
            description={t("experts.emptyGuideDesc")}
            steps={[
              {
                label: t("experts.emptyGuideStepWhat"),
                detail: t("experts.emptyGuideStepWhatDetail"),
              },
              {
                label: t("experts.emptyGuideStepHow"),
                detail: t("experts.emptyGuideStepHowDetail"),
              },
              {
                label: t("experts.emptyGuideStepTemplate"),
                detail: t("experts.emptyGuideStepTemplateDetail"),
              },
            ]}
            primaryAction={{
              label: t("experts.newExpert"),
              onClick: () => void openDefaultCreate(),
              icon: <Plus size={14} />,
              loading: defaultCreating,
              disabled: defaultCreating,
            }}
            secondaryAction={{
              label: t("experts.goToMarket"),
              onClick: openExpertMarket,
              icon: <Store size={14} />,
              type: "default",
            }}
            extraAction={
              canAddCloudExpert
                ? {
                    label: t("experts.addCloudExpert"),
                    onClick: openCloudCollab,
                    icon: <Cloudy size={14} />,
                    type: "default",
                    title: t("experts.addCloudExpertHint"),
                  }
                : undefined
            }
            moreActions={[
              {
                label: (
                  <span className={TITLE_WITH_BETA_CLASS}>
                    {t("experts.managed.createTitle")}
                    <BetaBadge />
                  </span>
                ),
                onClick: () => setManagedOpen(true),
                icon: <Cable size={14} />,
                type: "default",
              },
            ]}
          />
        </div>
      );
    }

    return (
      <>
        <div className={GRID_TOOLBAR_CLASS}>
          <div className={GRID_TOOLBAR_LEFT_CLASS}>
            <span className={GRID_COUNT_CLASS}>
              {t("experts.totalAgents", { count: visibleExpertAgents.length })}
            </span>
            {locationFilterControl}
          </div>
          <div className={GRID_TOOLBAR_RIGHT_CLASS}>
            {toolbarSearch}
            <Segmented
              size="small"
              value={viewMode}
              onChange={onViewChange}
              options={[
                {
                  value: "card",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <LayoutGrid size={14} />
                      {t("experts.viewCard", "卡片")}
                    </span>
                  ),
                },
                {
                  value: "table",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <List size={14} />
                      {t("experts.viewTable", "表格")}
                    </span>
                  ),
                },
              ]}
            />
            {refreshButton}
            {canAddCloudExpert ? (
              <Tooltip title={t("experts.addCloudExpertHint")}>
                <button
                  className={TOOLBAR_BTN_CLASS}
                  type="button"
                  onClick={openCloudCollab}
                >
                  <Cloudy size={14} />
                  {t("experts.addCloudExpert")}
                </button>
              </Tooltip>
            ) : null}
            <button
              className={TOOLBAR_BTN_CLASS}
              type="button"
              onClick={() => setManagedOpen(true)}
            >
              <Cable size={14} />
              <span className={TITLE_WITH_BETA_CLASS}>
                {t("experts.managed.createTitle")}
                <BetaBadge />
              </span>
            </button>
            <button
              className={TOOLBAR_BTN_CLASS}
              type="button"
              onClick={openExpertMarket}
            >
              <Store size={14} />
              {t("experts.addFromMarket")}
            </button>
            <button
              className={TOOLBAR_BTN_PRIMARY_CLASS}
              type="button"
              disabled={defaultCreating}
              onClick={() => void openDefaultCreate()}
            >
              <Plus size={14} />
              {t("experts.newExpert")}
            </button>
          </div>
        </div>
        {visibleExpertAgents.length === 0 ? (
          <div className={SEARCH_EMPTY_CLASS}>
            {searchNeedle || locationFilter !== "all"
              ? t("experts.filterEmpty")
              : t("experts.searchEmpty")}
          </div>
        ) : showCardView ? (
          <div className={CARD_GRID_CLASS}>
            {visibleExpertAgents.map((agent) => (
              <div
                key={agent.agent_id}
                className={
                  newAgentId === agent.agent_id
                    ? "octop-agent-card-new"
                    : undefined
                }
              >
                <AgentCard
                  agent={agent}
                  iconName={agent.icon_name}
                  iconUrl={agent.icon_url}
                  accentColor={agent.color}
                  publishedExpert={publishedByAgentId[agent.agent_id] ?? null}
                  onPublishedChange={() => {
                    void refreshPublishedExperts();
                  }}
                  onEdit={(id) =>
                    setEditAgent(
                      localAgents.find((a) => a.agent_id === id) ?? null,
                    )
                  }
                  onDeleted={handleDeleted}
                  onStateChange={handleStateChange}
                />
              </div>
            ))}
          </div>
        ) : (
          <AgentExpertsTable
            agents={visibleExpertAgents}
            publishedByAgentId={publishedByAgentId}
            onPublishedChange={() => {
              void refreshPublishedExperts();
            }}
            onEdit={(id) =>
              setEditAgent(
                visibleExpertAgents.find((a) => a.agent_id === id) ?? null,
              )
            }
            onDeleted={handleDeleted}
            onStateChange={handleStateChange}
          />
        )}
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    canAddCloudExpert,
    defaultCreating,
    expertAgents,
    isMobile,
    locationFilter,
    locationFilterControl,
    newAgentId,
    openCloudCollab,
    openDefaultCreate,
    openExpertMarket,
    publishedByAgentId,
    refreshButton,
    refreshPublishedExperts,
    searchNeedle,
    showCardView,
    t,
    toolbarSearch,
    visibleExpertAgents,
  ]);

  const teamsContent = useMemo(() => {
    if (teamAgents.length === 0) {
      const canCreate = localTeamMembers.length >= 2;
      return (
        <div
          className={cn(
            EMPTY_LAYOUT_CLASS,
            isMobile && EMPTY_LAYOUT_MOBILE_CLASS,
          )}
        >
          <StreamSetupGuide
            className="flex-1"
            wide
            plain
            icon={<OctopEmptyMascot />}
            title={t("experts.teams.emptyGuideTitle")}
            description={t("experts.teams.emptyGuideDesc")}
            steps={[
              {
                label: t("experts.teams.emptyGuideStepWhat"),
                detail: t("experts.teams.emptyGuideStepWhatDetail"),
              },
              {
                label: t("experts.teams.emptyGuideStepHow"),
                detail: t("experts.teams.emptyGuideStepHowDetail"),
              },
              {
                label: t("experts.teams.emptyGuideStepChat"),
                detail: t("experts.teams.emptyGuideStepChatDetail"),
              },
            ]}
            primaryAction={{
              label: t("experts.teams.create"),
              onClick: () => setTeamDrawer({ mode: "create" }),
              icon: <Plus size={14} />,
              disabled: !canCreate,
              title: canCreate ? undefined : t("experts.teams.membersMin"),
            }}
          />
        </div>
      );
    }
    return (
      <>
        <div className={GRID_TOOLBAR_CLASS}>
          <div className={GRID_TOOLBAR_LEFT_CLASS}>
            <span className={GRID_COUNT_CLASS}>
              {t("experts.teams.total", { count: visibleTeamAgents.length })}
            </span>
            {locationFilterControl}
          </div>
          <div className={GRID_TOOLBAR_RIGHT_CLASS}>
            {toolbarSearch}
            {refreshButton}
            <button
              className={TOOLBAR_BTN_PRIMARY_CLASS}
              type="button"
              onClick={() => setTeamDrawer({ mode: "create" })}
            >
              <Plus size={14} />
              {t("experts.teams.create")}
            </button>
          </div>
        </div>
        {visibleTeamAgents.length === 0 ? (
          <div className={SEARCH_EMPTY_CLASS}>
            {searchNeedle || locationFilter !== "all"
              ? t("experts.filterEmpty")
              : t("experts.searchEmpty")}
          </div>
        ) : (
          <div className={CARD_GRID_CLASS}>
            {visibleTeamAgents.map((agent) => (
              <div key={agent.agent_id}>
                <TeamCard
                  agent={agent}
                  experts={pickableExperts}
                  onEdit={(id) => {
                    const row = teamAgents.find((item) => item.agent_id === id);
                    if (row?.bridge) {
                      message.info(t("chat.remoteExpert.manageToast"));
                      return;
                    }
                    if (row) setTeamDrawer({ mode: "edit", team: row });
                  }}
                  onDeleted={handleDeleted}
                  onStateChange={handleStateChange}
                />
              </div>
            ))}
          </div>
        )}
      </>
    );
  }, [
    handleDeleted,
    handleStateChange,
    isMobile,
    localTeamMembers,
    locationFilter,
    locationFilterControl,
    pickableExperts,
    refreshButton,
    searchNeedle,
    t,
    teamAgents,
    toolbarSearch,
    visibleTeamAgents,
  ]);

  const marketContent = useMemo(
    () => (
      <ExpertMarketTab
        lang={lang}
        installedExpertIds={agentExpertIds}
        publishedExperts={publishedExperts}
        publishedLoading={publishedExpertLoading}
        onInstallPublished={(expert) =>
          setCreateSource({ kind: "published", expert })
        }
        onPublishedChanged={() => {
          void refreshPublishedExperts();
        }}
        onRequestCreate={(expert) =>
          setCreateSource({ kind: "market", expert })
        }
      />
    ),
    [
      agentExpertIds,
      lang,
      publishedExpertLoading,
      publishedExperts,
      refreshPublishedExperts,
    ],
  );

  return (
    <PageShell.FillTabs
      title={t("pageShell.experts.title")}
      subtitle={t("pageShell.experts.subtitle")}
    >
      <Tabs
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as TabKey)}
        items={[
          {
            key: "my",
            label: <TabLabel>{t("experts.myExperts")}</TabLabel>,
            children: myExpertsContent,
          },
          {
            key: "teams",
            label: <TabLabel>{t("experts.myTeams")}</TabLabel>,
            children: teamsContent,
          },
          {
            key: "market",
            label: <TabLabel>{t("experts.expertMarket")}</TabLabel>,
            children: marketContent,
          },
        ]}
      />

      <EditAgentDrawer
        open={!!editAgent}
        agent={editAgent}
        onClose={() => setEditAgent(null)}
        onSaved={handleEditSaved}
      />

      <CreateFromExpertDrawer
        open={!!createSource}
        source={createSource}
        lang={lang}
        onClose={() => setCreateSource(null)}
        onCreated={handleCreated}
      />

      <ManagedDrawer
        open={managedOpen}
        onClose={() => setManagedOpen(false)}
        onCreated={(agentId) => {
          setManagedOpen(false);
          setActiveTab("my");
          setNewAgentId(agentId);
          void refreshAgents({ silent: true, force: true });
          setTimeout(() => setNewAgentId(null), 1000);
        }}
      />

      <TeamDrawer
        open={!!teamDrawer}
        mode={teamDrawer?.mode ?? "create"}
        team={teamDrawer?.mode === "edit" ? teamDrawer.team : null}
        experts={localTeamMembers}
        onClose={() => setTeamDrawer(null)}
        onIconUrlChange={(agentId, iconUrl) => {
          setLocalAgents((prev) =>
            prev.map((item) =>
              item.agent_id === agentId ? { ...item, icon_url: iconUrl } : item,
            ),
          );
          void refreshAgents({ silent: true });
        }}
        onSaved={(saved: TeamRecord) => {
          setTeamDrawer(null);
          setActiveTab("teams");
          setLocalAgents((prev) =>
            prev.map((item) =>
              item.agent_id === saved.agent_id
                ? {
                    ...item,
                    name: saved.name,
                    description: saved.description ?? null,
                    default_model: saved.default_model ?? null,
                    color: saved.color ?? item.color,
                    icon_name: saved.icon_name ?? item.icon_name,
                    icon_url: saved.icon_url ?? item.icon_url,
                    welcome_message:
                      saved.welcome_message ?? item.welcome_message,
                    member_ids: saved.member_ids,
                    members: saved.members,
                    is_shared: saved.is_shared,
                    visibility: saved.visibility,
                    group_ids: saved.group_ids,
                  }
                : item,
            ),
          );
          void refreshAgents({ silent: true, force: true });
        }}
      />
    </PageShell.FillTabs>
  );
}
