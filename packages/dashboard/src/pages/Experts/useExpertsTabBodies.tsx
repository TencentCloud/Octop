import { useMemo } from "react";
import { Segmented, Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";
import { Cable, Cloudy, LayoutGrid, List, Plus, Store } from "lucide-react";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import { AgentCard } from "./components/AgentCard";
import { TeamCard } from "./components/TeamCard";
import AgentExpertsTable from "./components/AgentExpertsTable";
import { OctopEmptyMascot } from "@/components/EmptyState";
import {
  CARD_GRID_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  TOOLBAR_BTN_PRIMARY_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "./expertStyles";
import {
  EMPTY_LAYOUT_CLASS,
  EMPTY_LAYOUT_MOBILE_CLASS,
  GRID_TOOLBAR_LEFT_CLASS,
  GRID_COUNT_CLASS,
  TOOLBAR_BTN_CLASS,
  SEARCH_EMPTY_CLASS,
} from "./useExpertsPage";
import type { ExpertsPageModel } from "./useExpertsPage";

export function useExpertsTabBodies({ kbPage }: { kbPage: ExpertsPageModel }) {
  const {
    canAddCloudExpert,
    defaultCreating,
    expertAgents,
    handleDeleted,
    handleStateChange,
    isMobile,
    localAgents,
    localTeamMembers,
    locationFilter,
    locationFilterControl,
    newAgentId,
    onViewChange,
    openCloudCollab,
    openDefaultCreate,
    openExpertMarket,
    pickableExperts,
    publishedByAgentId,
    refreshButton,
    refreshPublishedExperts,
    searchNeedle,
    setEditAgent,
    setManagedOpen,
    setTeamDrawer,
    showCardView,
    t,
    teamAgents,
    toolbarSearch,
    viewMode,
    visibleExpertAgents,
    visibleTeamAgents,
  } = kbPage;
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
                label: t("experts.managed.createTitle"),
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
              data-responsive-icon-btn="true"
              title={t("experts.managed.createTitle")}
              aria-label={t("experts.managed.createTitle")}
              onClick={() => setManagedOpen(true)}
            >
              <Cable size={14} />
              <span className="octop-btn-label">
                {t("experts.managed.createTitle")}
              </span>
            </button>
            <button
              className={TOOLBAR_BTN_CLASS}
              type="button"
              data-responsive-icon-btn="true"
              title={t("experts.addFromMarket")}
              aria-label={t("experts.addFromMarket")}
              onClick={openExpertMarket}
            >
              <Store size={14} />
              <span className="octop-btn-label">
                {t("experts.addFromMarket")}
              </span>
            </button>
            <button
              className={TOOLBAR_BTN_PRIMARY_CLASS}
              type="button"
              data-responsive-icon-btn="true"
              title={t("experts.newExpert")}
              aria-label={t("experts.newExpert")}
              disabled={defaultCreating}
              onClick={() => void openDefaultCreate()}
            >
              <Plus size={14} />
              <span className="octop-btn-label">{t("experts.newExpert")}</span>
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
                className={cn(
                  "h-full min-w-0",
                  newAgentId === agent.agent_id && "octop-agent-card-new",
                )}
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
              data-responsive-icon-btn="true"
              title={t("experts.teams.create")}
              aria-label={t("experts.teams.create")}
              onClick={() => setTeamDrawer({ mode: "create" })}
            >
              <Plus size={14} />
              <span className="octop-btn-label">
                {t("experts.teams.create")}
              </span>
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
              <div key={agent.agent_id} className="h-full min-w-0">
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
    setTeamDrawer,
    t,
    teamAgents,
    toolbarSearch,
    visibleTeamAgents,
  ]);
  return { myExpertsContent, teamsContent };
}
