import { useCallback, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useMatch, useNavigate } from "react-router-dom";
import { Alert, Button, Empty } from "@octop/ui";
import {
  Bot,
  Brain,
  Notebook,
  Puzzle,
  Sparkles,
  Waypoints,
  Wrench,
} from "lucide-react";
import PageShell, { pageShellStyles } from "@/layouts/PageShell";
import { useAgent } from "@/context/AgentContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePathTabs } from "@/hooks/usePathTabs";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import {
  PERSONALIZATION_TAB_PERMISSIONS,
  userCanKey,
} from "@/utils/permissions";
import { ownedExperts } from "@/utils/sharedExpert";
import { isTeamAgent } from "@/utils/teamAgent";
import SkillsTabs from "../Skills/components/SkillsTabs";
import ToolsTabs from "../Tools/ToolsTabs";
import SubagentManager from "../../Experts/components/SubagentManager";
import MBTISelector from "./components/MBTISelector";
import AgentPluginsPanel from "./components/AgentPluginsPanel";
import MemoryPanel from "../Memory/MemoryPanel";
import { ManagedMemoryContext } from "../Memory/shared/managedMemory";
import ChannelsPanel from "../Channels/ChannelsPanel";

const PANEL_CLASS = "flex min-h-0 flex-1 flex-col overflow-auto";

export type PersonalizationTab =
  | "skills"
  | "subagents"
  | "tools"
  | "plugins"
  | "mbti"
  | "memory"
  | "channels";

const PERSONALIZATION_TABS = [
  "skills",
  "subagents",
  "tools",
  "plugins",
  "mbti",
  "memory",
  "channels",
] as const satisfies readonly PersonalizationTab[];

const TAB_ICONS = {
  skills: Sparkles,
  subagents: Bot,
  tools: Wrench,
  plugins: Puzzle,
  mbti: Brain,
  memory: Notebook,
  channels: Waypoints,
} as const;

export default function PersonalizationPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const mcpAccessActive = Boolean(useMatch("/personalization/memory/mcp"));
  const isMobile = useIsMobile();
  const user = useCurrentUser();
  const { activeAgentId, agents, loading } = useAgent((state) => ({
    activeAgentId: state.activeAgentId,
    agents: state.agents,
    loading: state.loading,
  }));
  // Personalization edits the selected expert, so it must be one the user
  // owns. The agent list puts other users' shared experts first, and the
  // agent bar only corrects the selection when the user owns an expert, so a
  // new account would otherwise browse and edit someone else's (#1097).
  const ownedAgents = useMemo(() => ownedExperts(agents), [agents]);
  const activeAgent = ownedAgents.find((a) => a.agent_id === activeAgentId);
  const agentId = activeAgent?.agent_id ?? null;
  const isAllowed = useCallback(
    (tab: PersonalizationTab) =>
      userCanKey(user, PERSONALIZATION_TAB_PERMISSIONS[tab]),
    [user],
  );
  const defaultTab =
    PERSONALIZATION_TABS.find((tab) => isAllowed(tab)) ?? "skills";

  const { activeTab, handleTabChange, isMounted } = usePathTabs({
    basePath: "/personalization",
    tabs: PERSONALIZATION_TABS,
    storageKey: "octop:personalization:tab",
    defaultTab,
    isAllowed,
  });

  const mcpAccess = {
    active: mcpAccessActive,
    onChange: (active: boolean) =>
      navigate({
        pathname: active
          ? "/personalization/memory/mcp"
          : "/personalization/memory",
        search: location.search,
        hash: location.hash,
      }),
  };

  const pathTabs = useMemo(
    () => ({
      value: activeTab,
      onChange: handleTabChange,
      options: PERSONALIZATION_TABS.filter((value) => isAllowed(value)).map(
        (value) => {
          const Icon = TAB_ICONS[value];
          return {
            value,
            label: t(`personalization.tabs.${value}`),
            icon: <Icon size={14} strokeWidth={2} />,
          };
        },
      ),
    }),
    [activeTab, handleTabChange, isAllowed, t],
  );

  const pageTitle = `${t("personalization.title")} / ${t(`personalization.tabs.${activeTab}`)}`;
  const showTeams = activeTab === "memory" || activeTab === "channels";
  const hideManaged = activeTab === "mbti";
  const expertOnlyBlocked = isTeamAgent(activeAgent) && !showTeams;
  const managedAgent = activeAgent?.kind === "managed";
  const teamNeedsExpert = t("agentSelector.teamNeedsExpert", {
    name: activeAgent?.name ?? "",
    defaultValue: "当前是团队「{{name}}」，此页请选择专家",
  });
  const managedNeedsExpert = t("agentSelector.managedNeedsExpert", {
    name: activeAgent?.name ?? "",
    defaultValue: "当前是托管专家「{{name}}」，此页请选择其他专家",
  });
  const expertOnly = (node: ReactNode) =>
    expertOnlyBlocked ? (
      <Empty style={{ marginTop: 24 }} description={teamNeedsExpert} />
    ) : (
      node
    );
  const withoutManaged = (node: ReactNode) =>
    expertOnlyBlocked ? (
      <Empty style={{ marginTop: 24 }} description={teamNeedsExpert} />
    ) : managedAgent ? (
      <Empty style={{ marginTop: 24 }} description={managedNeedsExpert} />
    ) : (
      node
    );

  if (!loading && ownedAgents.length === 0 && activeTab !== "memory") {
    return (
      <PageShell
        title={pageTitle}
        subtitle={t("personalization.description")}
        agentScoped
        pathTabs={pathTabs}
      >
        <Empty
          style={{ marginTop: isMobile ? 48 : 24 }}
          description={
            <>
              <div>{t("chat.noAgentsTitle")}</div>
              <div>{t("chat.noAgentsHint")}</div>
            </>
          }
        >
          <Button type="primary" onClick={() => navigate("/experts")}>
            {t("chat.createExpert")}
          </Button>
        </Empty>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={pageTitle}
      subtitle={t("personalization.description")}
      agentScoped
      showTeams={showTeams}
      hideManaged={hideManaged}
      fill={!isMobile}
      pathTabs={pathTabs}
    >
      {activeAgent?.bridge ? (
        <Alert
          type="info"
          showIcon
          message={t("chat.remoteExpert.editBanner")}
          description={
            activeTab === "skills"
              ? t("chat.remoteExpert.editSkillPackages")
              : activeTab === "tools"
                ? t("chat.remoteExpert.editTools")
                : activeTab === "plugins"
                  ? t("chat.remoteExpert.editPlugins")
                  : activeTab === "channels"
                    ? t("chat.remoteExpert.editChannels")
                    : undefined
          }
          style={{ marginBottom: 12 }}
        />
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {isMounted("skills") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "skills" ? "flex" : "none" }}
            aria-hidden={activeTab !== "skills"}
          >
            {expertOnly(
              <div className={pageShellStyles.fillChild}>
                <SkillsTabs agentId={agentId} />
              </div>,
            )}
          </div>
        )}

        {isMounted("tools") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "tools" ? "flex" : "none" }}
            aria-hidden={activeTab !== "tools"}
          >
            {expertOnly(
              <div className={pageShellStyles.fillChild}>
                <ToolsTabs agentId={agentId} managed={managedAgent} />
              </div>,
            )}
          </div>
        )}

        {isMounted("plugins") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "plugins" ? "flex" : "none" }}
            aria-hidden={activeTab !== "plugins"}
          >
            {expertOnly(
              <div className={pageShellStyles.fillChild}>
                <AgentPluginsPanel agentId={agentId} />
              </div>,
            )}
          </div>
        )}

        {isMounted("subagents") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "subagents" ? "flex" : "none" }}
            aria-hidden={activeTab !== "subagents"}
          >
            {!agentId || expertOnlyBlocked ? (
              <Empty
                style={{ marginTop: isMobile ? 48 : 24 }}
                description={
                  expertOnlyBlocked ? teamNeedsExpert : t("subagents.pickAgent")
                }
              />
            ) : (
              <SubagentManager
                key={agentId}
                agentId={agentId}
                agentState={activeAgent?.state ?? "stopped"}
                fillHeight={isMobile}
              />
            )}
          </div>
        )}

        {isMounted("mbti") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "mbti" ? "flex" : "none" }}
            aria-hidden={activeTab !== "mbti"}
          >
            {!agentId ? (
              <Empty
                style={{ marginTop: 24 }}
                description={t("mbtiPage.pickAgent")}
              />
            ) : (
              withoutManaged(
                <div className={pageShellStyles.fillChild}>
                  <MBTISelector
                    key={agentId}
                    agentId={agentId}
                    showHeader={false}
                    showTestAction
                  />
                </div>,
              )
            )}
          </div>
        )}

        {isMounted("memory") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "memory" ? "flex" : "none" }}
            aria-hidden={activeTab !== "memory"}
          >
            <ManagedMemoryContext.Provider value={managedAgent}>
              {isMobile ? (
                <MemoryPanel
                  agentId={agentId}
                  fill={false}
                  mcpAccess={mcpAccess}
                />
              ) : (
                <div className={pageShellStyles.fillChild}>
                  <MemoryPanel agentId={agentId} fill mcpAccess={mcpAccess} />
                </div>
              )}
            </ManagedMemoryContext.Provider>
          </div>
        )}

        {isMounted("channels") && (
          <div
            className={PANEL_CLASS}
            style={{ display: activeTab === "channels" ? "flex" : "none" }}
            aria-hidden={activeTab !== "channels"}
          >
            <div className={pageShellStyles.fillChild}>
              <ChannelsPanel agentId={agentId} />
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
