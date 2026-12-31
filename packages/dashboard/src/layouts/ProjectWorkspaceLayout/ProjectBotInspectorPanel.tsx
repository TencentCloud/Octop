import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Tooltip, cn } from "@octop/ui";
import {
  Bot,
  ChevronRight,
  Cpu,
  FileText,
  FolderOpen,
  Info,
  Lightbulb,
  PanelRight,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import type { OctopAgent } from "@/context/AgentContext";
import type { WorkspaceThreadItem } from "@/api/modules/workspaces";
import { ExpertIcon } from "@/components/iconForName";
import MbtiPersonaTag from "@/components/MbtiPersonaTag";
import { CopyableResourceId } from "@/components/CopyableResourceId";
import {
  incomingShareProps,
  SharedAvatarMark,
} from "@/components/SharedResourceBadge";
import {
  ManagedAvatarMark,
  managedRunnerId,
} from "@/pages/Experts/components/ManagedAvatarMark";
import { useSkillDisplayName } from "@/pages/Agent/Skills/skillDisplayNames";
import SkillCatalogDrawer from "@/pages/Experts/components/SkillCatalogDrawer";
import SubagentCatalogDrawer from "@/pages/Experts/components/SubagentCatalogDrawer";
import WorkspaceDrawer from "@/pages/Agent/Workspace/components/WorkspaceDrawer";
import { memoryPaths } from "@/routes/memoryPaths";
import { isTeamAgent } from "@/utils/teamAgent";
import {
  DESKTOP_DRAG_REGION_CLASS,
  DESKTOP_NO_DRAG_CLASS,
  chromeEndPadValue,
} from "@/utils/desktopChrome";
import {
  useProjectBotProfile,
  type BotInspectorTab,
} from "./useProjectBotProfile";
import {
  ConfigTabBody,
  DEFAULT_ACCENT,
  MembersTabBody,
  MemoryTabBody,
  RowSkeletons,
  SkillsTabBody,
  StateBadge,
  SubagentsTabBody,
  tint,
} from "./ProjectBotInspectorTabs";

const EMPTY_THREADS: WorkspaceThreadItem[] = [];

interface ProjectBotInspectorPanelProps {
  agent: OctopAgent;
  threads?: WorkspaceThreadItem[];
  isStreaming?: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenFile?: (path: string) => void;
  onOpenWorkspace?: () => void;
  onNavigate?: (path: string) => void;
}

export function ProjectBotInspectorPanel({
  agent,
  threads = EMPTY_THREADS,
  isStreaming = false,
  isMobile = false,
  onClose,
  onOpenSettings,
  onOpenFile,
  onOpenWorkspace,
  onNavigate,
}: ProjectBotInspectorPanelProps) {
  const { t } = useTranslation();
  const skillDisplayName = useSkillDisplayName();
  const isTeam = isTeamAgent(agent);

  const [tab, setTab] = useState<BotInspectorTab>(
    isTeam ? "members" : "config",
  );
  const validTabs: BotInspectorTab[] = isTeam
    ? ["members", "config", "memory"]
    : ["config", "skills", "subagents", "memory"];
  const effectiveTab: BotInspectorTab = validTabs.includes(tab)
    ? tab
    : isTeam
      ? "members"
      : "config";

  const [expandedDescFor, setExpandedDescFor] = useState<string | null>(null);
  const [skillQueryState, setSkillQueryState] = useState<{
    agentId: string;
    value: string;
  }>({ agentId: agent.agent_id, value: "" });
  const [skillCatalogOpen, setSkillCatalogOpen] = useState(false);
  const [subagentCatalogOpen, setSubagentCatalogOpen] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);

  const profile = useProjectBotProfile(agent, effectiveTab);
  const {
    agentId,
    ready,
    agents,
    viewerId,
    setActiveAgent,
    loading,
    detail,
    visibleTeamMembers,
    workspaceFiles,
    filesLoading,
    agentSkills,
    skillsLoading,
    reloadSkills,
    subagents,
    subagentsLoading,
    installedSlugs,
    reloadSubagents,
    memoryQuery,
    setMemoryQuery,
    atoms,
    memoryLoading,
    memoryCount,
    addingMemory,
    setAddingMemory,
    newMemoryText,
    setNewMemoryText,
    savingMemory,
    memoryError,
    setMemoryError,
    handleSaveMemory,
  } = profile;

  const accent = agent.color || DEFAULT_ACCENT;
  const displayName = detail?.name ?? agent.name;
  const description =
    detail?.description || agent.description || t("chat.agentNoDescription");
  const isLongDesc = description.length > 90 || description.includes("\n");
  const descExpanded = expandedDescFor === agentId;
  const defaultModel = agent.default_model?.trim();
  const isBusy = isStreaming || threads.some((th) => th.turn_active);

  const skillQuery =
    skillQueryState.agentId === agentId ? skillQueryState.value : "";

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return agentSkills;
    return agentSkills.filter((skill) => {
      const label = skillDisplayName(skill).toLowerCase();
      const slug = (skill.slug ?? "").toLowerCase();
      const desc = (skill.description ?? "").toLowerCase();
      return label.includes(q) || slug.includes(q) || desc.includes(q);
    });
  }, [agentSkills, skillDisplayName, skillQuery]);

  const enabledSkillCount = useMemo(
    () => agentSkills.filter((skill) => skill.enabled !== false).length,
    [agentSkills],
  );

  const tabs: Array<{
    key: BotInspectorTab;
    label: string;
    icon: typeof FileText;
    count: number | null;
  }> = isTeam
    ? [
        {
          key: "members",
          label: t("project.bot.tabMembers", "成员"),
          icon: Users,
          count: visibleTeamMembers.length,
        },
        {
          key: "config",
          label: t("project.bot.tabConfig", "配置"),
          icon: FileText,
          count: filesLoading ? null : workspaceFiles.length,
        },
        {
          key: "memory",
          label: t("project.bot.tabMemory", "记忆"),
          icon: Lightbulb,
          count: memoryCount,
        },
      ]
    : [
        {
          key: "config",
          label: t("project.bot.tabConfig", "配置"),
          icon: FileText,
          count: filesLoading ? null : workspaceFiles.length,
        },
        {
          key: "skills",
          label: t("project.bot.tabSkills", "技能"),
          icon: Sparkles,
          count: skillsLoading ? null : agentSkills.length,
        },
        {
          key: "subagents",
          label: t("project.bot.tabSubagents", "子智能体"),
          icon: Bot,
          count: subagentsLoading ? null : subagents.length,
        },
        {
          key: "memory",
          label: t("project.bot.tabMemory", "记忆"),
          icon: Lightbulb,
          count: memoryCount,
        },
      ];

  const handleOpenWorkspace = () => {
    if (!ready) return;
    if (onOpenWorkspace) onOpenWorkspace();
    else setWorkspaceDrawerOpen(true);
  };

  const handleOpenConfigFile = (filePath: string) => {
    if (onOpenFile) onOpenFile(filePath);
    else setWorkspaceDrawerOpen(true);
  };

  const handleOpenMemoryLibrary = () => {
    setActiveAgent(agentId);
    onNavigate?.(memoryPaths.library);
  };

  return (
    <div
      data-testid="project-bot-inspector"
      className="flex h-full min-h-0 w-full flex-col bg-transparent"
    >
      <div
        className={cn(
          "flex h-11 shrink-0 items-center justify-end gap-0.5 px-1",
          !isMobile && DESKTOP_DRAG_REGION_CLASS,
        )}
        style={
          !isMobile ? { paddingInlineEnd: chromeEndPadValue(4) } : undefined
        }
      >
        <div
          className={cn(
            "flex shrink-0 items-center gap-0.5",
            !isMobile && DESKTOP_NO_DRAG_CLASS,
          )}
        >
          {onOpenSettings ? (
            <Tooltip title={t("project.bot.settings", "设置")}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onOpenSettings}
                aria-label={t("project.bot.settings", "设置")}
                className="size-7 rounded-md text-muted-foreground hover:text-foreground"
              >
                <Settings className="size-3.75" />
              </Button>
            </Tooltip>
          ) : null}
          <Tooltip title={t("chat.closeSidePanel", "收起侧栏")}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label={t("chat.closeSidePanel", "收起侧栏")}
              className="size-7 rounded-md text-muted-foreground hover:text-foreground"
            >
              <PanelRight className="size-3.75" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45 bg-background dark:border-white/6">
        {loading && !detail ? (
          <div
            role="status"
            aria-busy="true"
            className="flex flex-1 animate-pulse flex-col"
          >
            <div className="px-4 pt-4 pb-3.5">
              <div className="flex items-center gap-3">
                <div className="size-12 shrink-0 rounded-xl bg-muted" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="h-4 w-2/5 rounded bg-muted" />
                  <div className="h-3 w-3/5 rounded bg-muted" />
                </div>
              </div>
              <div className="mt-3 h-3 w-full rounded bg-muted" />
              <div className="mt-1.5 h-3 w-4/5 rounded bg-muted" />
            </div>
            <div className="flex gap-4 border-y border-border/45 px-4 py-2.5 dark:border-white/6">
              <div className="h-3.5 w-12 rounded bg-muted" />
              <div className="h-3.5 w-12 rounded bg-muted" />
              <div className="h-3.5 w-14 rounded bg-muted" />
            </div>
            <div className="px-3 py-3">
              <RowSkeletons count={3} />
            </div>
          </div>
        ) : (
          <>
            <div
              data-slot="inspector-hero"
              className="shrink-0 px-4 pt-4 pb-3"
              style={{
                background: `linear-gradient(180deg, ${tint(accent, 13)} 0%, transparent 100%)`,
              }}
            >
              <div className="flex items-center gap-3">
                <SharedAvatarMark {...incomingShareProps(agent)}>
                  <ManagedAvatarMark runner={managedRunnerId(agent)}>
                    <div
                      className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-black/5 dark:ring-white/10"
                      style={{ color: accent, background: tint(accent, 14) }}
                    >
                      <ExpertIcon
                        iconUrl={agent.icon_url}
                        iconName={agent.icon_name}
                        size={26}
                      />
                    </div>
                  </ManagedAvatarMark>
                </SharedAvatarMark>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] leading-snug font-semibold text-foreground">
                      {displayName}
                    </h2>
                    <StateBadge state={agent.state} busy={isBusy} t={t} />
                  </div>
                  <div className="mt-0.5 min-w-0">
                    <CopyableResourceId
                      label={
                        isTeam ? t("experts.teamId") : t("experts.agentId")
                      }
                      value={agentId}
                      copyTitle={
                        isTeam
                          ? t("experts.copyTeamId")
                          : t("experts.copyAgentId")
                      }
                      className="min-w-0"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3">
                <p
                  className={cn(
                    "m-0 text-xs leading-[1.6] wrap-break-word whitespace-pre-wrap text-muted-foreground",
                    !descExpanded && "line-clamp-2",
                  )}
                >
                  {description}
                </p>
                {isLongDesc ? (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedDescFor(descExpanded ? null : agentId)
                    }
                    className="mt-1 cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-primary hover:underline"
                  >
                    {descExpanded
                      ? t("project.bot.collapseDesc", "收起")
                      : t("project.bot.expandDesc", "展开")}
                  </button>
                ) : null}
              </div>

              {isTeam ? (
                <div className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-muted/50 px-2.5 py-1.5 text-[11px] leading-normal text-muted-foreground dark:bg-white/4">
                  <Info className="mt-px size-3.5 shrink-0" aria-hidden />
                  <span>{t("chat.teamProfile.hostNote")}</span>
                </div>
              ) : (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <MbtiPersonaTag value={agent.persona_mbti} />
                  {defaultModel ? (
                    <span
                      title={defaultModel}
                      className="inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md bg-muted/70 px-1.5 font-mono text-[11px] leading-none text-muted-foreground dark:bg-white/6"
                    >
                      <Cpu className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">{defaultModel}</span>
                    </span>
                  ) : null}
                </div>
              )}
            </div>

            <div
              role="tablist"
              aria-label={displayName}
              className="@container flex shrink-0 items-center gap-1 border-b border-border/45 px-3 dark:border-white/6"
            >
              {tabs.map(({ key, label, icon: Icon, count }) => {
                const active = effectiveTab === key;
                const titleText = count != null ? `${label} (${count})` : label;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={titleText}
                    title={titleText}
                    onClick={() => setTab(key)}
                    className={cn(
                      "relative flex h-9 min-w-0 flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 border-0 border-b-2 bg-transparent px-2 text-xs whitespace-nowrap transition-colors @[360px]:flex-none @[360px]:justify-start",
                      active
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden />
                    <span className="hidden @[360px]:inline">{label}</span>
                    {count != null ? (
                      <span className="hidden rounded-full bg-muted/80 px-1.5 py-px text-[10px] leading-tight text-muted-foreground tabular-nums @[460px]:inline dark:bg-white/8">
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {effectiveTab === "members" && isTeam ? (
                <MembersTabBody
                  members={visibleTeamMembers}
                  agents={agents}
                  viewerId={viewerId}
                  t={t}
                />
              ) : null}
              {effectiveTab === "config" ? (
                <ConfigTabBody
                  files={workspaceFiles}
                  loading={filesLoading}
                  ready={ready}
                  onOpenFile={handleOpenConfigFile}
                  t={t}
                />
              ) : null}
              {effectiveTab === "skills" && !isTeam ? (
                <SkillsTabBody
                  skills={agentSkills}
                  filteredSkills={filteredSkills}
                  loading={skillsLoading}
                  skillQuery={skillQuery}
                  onSkillQueryChange={(value) =>
                    setSkillQueryState({ agentId, value })
                  }
                  skillDisplayName={skillDisplayName}
                  onOpenCatalog={() => setSkillCatalogOpen(true)}
                  t={t}
                />
              ) : null}
              {effectiveTab === "subagents" && !isTeam ? (
                <SubagentsTabBody
                  subagents={subagents}
                  loading={subagentsLoading}
                  onOpenCatalog={() => setSubagentCatalogOpen(true)}
                  t={t}
                />
              ) : null}
              {effectiveTab === "memory" ? (
                <MemoryTabBody
                  displayName={displayName}
                  memoryQuery={memoryQuery}
                  onMemoryQueryChange={setMemoryQuery}
                  atoms={atoms}
                  loading={memoryLoading}
                  addingMemory={addingMemory}
                  onSetAddingMemory={setAddingMemory}
                  newMemoryText={newMemoryText}
                  onNewMemoryTextChange={setNewMemoryText}
                  savingMemory={savingMemory}
                  memoryError={memoryError}
                  onClearMemoryError={() => setMemoryError(null)}
                  onSaveMemory={handleSaveMemory}
                  t={t}
                />
              ) : null}
            </div>

            <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-border/35 px-3.5 text-[11px] text-muted-foreground dark:border-white/5">
              {effectiveTab === "members" ? (
                <>
                  <span className="truncate tabular-nums">
                    {t("chat.teamProfile.memberCount", {
                      count: visibleTeamMembers.length,
                    })}
                  </span>
                  {onOpenSettings ? (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <span>{t("common.edit", "编辑")}</span>
                      <ChevronRight className="size-3" aria-hidden />
                    </button>
                  ) : null}
                </>
              ) : null}

              {effectiveTab === "config" ? (
                <>
                  <span className="truncate tabular-nums">
                    {t(
                      "project.bot.configFooterCount",
                      "{{count}} 个配置文件",
                      { count: workspaceFiles.length },
                    )}
                  </span>
                  <Tooltip
                    title={ready ? undefined : t("workspace.requiresRunning")}
                  >
                    <span className="inline-flex shrink-0">
                      <button
                        type="button"
                        disabled={!ready}
                        onClick={handleOpenWorkspace}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <FolderOpen className="size-3" aria-hidden />
                        <span>
                          {t("project.bot.openWorkspace", "打开工作区")}
                        </span>
                      </button>
                    </span>
                  </Tooltip>
                </>
              ) : null}

              {effectiveTab === "skills" ? (
                <>
                  <span className="truncate tabular-nums">
                    {agentSkills.length > 0
                      ? t(
                          "project.bot.skillsFooterEnabled",
                          "{{enabled}} / {{total}} 已启用",
                          {
                            enabled: enabledSkillCount,
                            total: agentSkills.length,
                          },
                        )
                      : t("project.bot.skillsFooterEmpty", "0 个技能")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSkillCatalogOpen(true)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{t("chat.agentProfile.viewAll")}</span>
                    <ChevronRight className="size-3" aria-hidden />
                  </button>
                </>
              ) : null}

              {effectiveTab === "subagents" ? (
                <>
                  <span className="truncate tabular-nums">
                    {t(
                      "project.bot.subagentsFooterCount",
                      "{{count}} 个子智能体",
                      { count: subagents.length },
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubagentCatalogOpen(true)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{t("chat.agentProfile.viewAll")}</span>
                    <ChevronRight className="size-3" aria-hidden />
                  </button>
                </>
              ) : null}

              {effectiveTab === "memory" ? (
                <>
                  <span className="truncate">
                    {t("project.bot.memoryShared", "本专家下对话共用")}
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenMemoryLibrary}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>{t("project.bot.memoryManage", "记忆管理")}</span>
                    <ChevronRight className="size-3" aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
          </>
        )}
      </div>

      {!isTeam ? (
        <>
          <SkillCatalogDrawer
            agentId={agentId}
            open={skillCatalogOpen}
            onClose={() => {
              setSkillCatalogOpen(false);
              void reloadSkills();
            }}
          />
          <SubagentCatalogDrawer
            agentId={agentId}
            agentState={agent.state}
            open={subagentCatalogOpen}
            installedSlugs={installedSlugs}
            onClose={() => setSubagentCatalogOpen(false)}
            onInstalled={() => void reloadSubagents()}
          />
        </>
      ) : null}
      <WorkspaceDrawer
        agentId={agentId}
        open={workspaceDrawerOpen}
        onClose={() => setWorkspaceDrawerOpen(false)}
      />
    </div>
  );
}
