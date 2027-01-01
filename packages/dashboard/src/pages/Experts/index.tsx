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

import { useCurrentUser } from "@/hooks/useCurrentUser";
import { userCan } from "@/utils/permissions";
import Collaboration from "./A2A";
import { useMemo } from "react";
import { Tabs } from "@octop/ui";
import PageShell from "@/layouts/PageShell";
import TabLabel from "@/components/TabLabel";
import EditAgentDrawer from "./components/EditAgentDrawer";
import CreateFromExpertDrawer from "./components/CreateFromExpertDrawer";
import ManagedDrawer from "./components/ManagedDrawer";
import TeamDrawer from "./components/TeamDrawer";
import type { TeamRecord } from "@/api/modules/teams";
import ExpertMarketTab from "./components/ExpertMarketTab";
import { TabKey } from "./useExpertsPage";
import { useExpertsPage } from "./useExpertsPage";
import { useExpertsTabBodies } from "./useExpertsTabBodies";

export default function ExpertsPage() {
  const kbPage = useExpertsPage();
  const { myExpertsContent, teamsContent } = useExpertsTabBodies({ kbPage });
  const {
    activeTab,
    agentExpertIds,
    createSource,
    editAgent,
    handleCreated,
    handleEditSaved,
    lang,
    localTeamMembers,
    managedOpen,
    publishedExpertLoading,
    publishedExperts,
    refreshAgents,
    refreshPublishedExperts,
    setActiveTab,
    setCreateSource,
    setEditAgent,
    setLocalAgents,
    setManagedOpen,
    setNewAgentId,
    setTeamDrawer,
    t,
    teamDrawer,
  } = kbPage;
  const localUser = useCurrentUser();
  const { setSearchParams } = kbPage;
  const marketContent = useMemo(
    () => (
      <ExpertMarketTab
        onBrowsePeers={
          userCan(localUser, "connector_custom")
            ? () => setSearchParams({ tab: "a2a", view: "catalog" })
            : undefined
        }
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
      localUser,
      setSearchParams,
      lang,
      publishedExpertLoading,
      publishedExperts,
      refreshPublishedExperts,
      setCreateSource,
    ],
  );

  return (
    <PageShell.FillTabs
      title={t("pageShell.experts.title")}
      subtitle={t("pageShell.experts.subtitle")}
    >
      <Tabs
        activeKey={activeTab}
        onChange={(k) => {
          setActiveTab(k as TabKey);
          kbPage.setSearchParams(k === "a2a" ? { tab: "a2a" } : {}, {
            replace: true,
          });
        }}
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
            key: "a2a",
            label: <TabLabel>{t("a2a.title")}</TabLabel>,
            children: activeTab === "a2a" ? <Collaboration /> : null,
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
          void refreshAgents({ silent: true, force: true });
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
                    roster_state: saved.roster_state,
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
