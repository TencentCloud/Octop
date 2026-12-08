import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Collapse, Spin, Tag } from "@/ui";
import { cn, Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import { ChevronLeft } from "lucide-react";
import { request } from "../api/request";
import { withFromWorkspace } from "../utils/fromWorkspace";
import type { OctopAgent } from "../context/AgentContext";
import { useAgent } from "../context/AgentContext";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { isAgentChatReady } from "../utils/agentError";
import { isTeamAgent } from "../utils/teamAgent";
import {
  listAgentSubagents,
  type AgentSubagentSummary,
} from "../api/modules/subagents";
import { teamsApi, type TeamMemberSummary } from "../api/modules/teams";
import MbtiPersonaTag from "./MbtiPersonaTag";
import { CopyableResourceId } from "./CopyableResourceId";
import {
  ExpertIcon,
  metaForFile,
} from "../pages/Experts/components/iconForName";
import { ManagedAvatarMark } from "../pages/Experts/components/ManagedAvatarMark";
import { incomingShareProps, SharedAvatarMark } from "./SharedResourceBadge";
import { fetchConfigMdFiles } from "../pages/Experts/components/expertFileGroups";
import { useSkillDisplayName } from "../pages/Agent/Skills/skillDisplayNames";
import { DEFAULT_SKILL_EMOJI } from "../pages/Agent/Skills/skillMarkdown";
import SubagentCatalogDrawer from "../pages/Experts/components/SubagentCatalogDrawer";
import SkillCatalogDrawer from "../pages/Experts/components/SkillCatalogDrawer";
import WorkspaceDrawer from "../pages/Agent/Workspace/components/WorkspaceDrawer";
import {
  resolveSubagentAccent,
  subagentAccentIconStyle,
} from "../utils/expertColor";
import {
  FILE_HINT_CLASS,
  FILE_ICON_CLASS,
  FILE_ICON_IMG_CLASS,
  FILE_ITEM_CLASS,
  FILE_ITEM_MAIN_CLASS,
  FILE_LABEL_CLASS,
  FILE_LIST_CLASS,
  FILE_META_CLASS,
  FILE_PATH_CLASS,
} from "../pages/Experts/expertStyles";

const DRAWER_SECTION_CLASS = "mb-6";
const DRAWER_SECTION_TITLE_CLASS =
  "mb-2.5 text-[11px] font-semibold tracking-[0.6px] uppercase text-muted-foreground";

const VIEW_MORE_LINK_CLASS =
  "shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs leading-none whitespace-nowrap text-primary hover:enabled:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-40";

interface AgentDetail {
  name: string;
  description: string | null;
}

interface SkillSummary {
  slug?: string;
  name: string;
  description?: string;
  enabled?: boolean;
  kind?: "builtin" | "workspace";
  emoji?: string;
  icon_url?: string;
}

function workspaceSkills(skills: SkillSummary[]): SkillSummary[] {
  return skills.filter((s) => s.kind !== "builtin");
}

const SKILL_ICON_ACCENT = "#8B5CF6";

function skillIconStyle(hasImage: boolean): {
  color: string;
  background: string;
} {
  return {
    color: SKILL_ICON_ACCENT,
    background: hasImage ? "transparent" : `${SKILL_ICON_ACCENT}1a`,
  };
}

function ProfileEntityCard({
  icon,
  title,
  trailing,
  description,
}: {
  icon: ReactNode;
  title: ReactNode;
  trailing: ReactNode;
  description?: ReactNode;
}) {
  return (
    <div className={FILE_ITEM_CLASS}>
      <div className="flex w-full min-w-0 flex-col gap-0.5 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2 [&>:last-child]:shrink-0">
          {icon}
          <div className={cn(FILE_LABEL_CLASS, "min-w-0 flex-1 truncate")}>
            {title}
          </div>
          {trailing}
        </div>
        {description ? (
          <div className={FILE_PATH_CLASS}>{description}</div>
        ) : null}
      </div>
    </div>
  );
}

interface AgentProfileDrawerProps {
  open: boolean;
  agent: OctopAgent | null;
  isMobile?: boolean;
  onClose: () => void;
}

export default function AgentProfileDrawer({
  open,
  agent,
  isMobile = false,
  onClose,
}: AgentProfileDrawerProps) {
  const { t } = useTranslation();
  const { agents } = useAgent();
  const viewerId = useCurrentUser()?.id;
  const skillDisplayName = useSkillDisplayName();
  const [loading, setLoading] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [agentSkills, setAgentSkills] = useState<SkillSummary[]>([]);
  const [subagents, setSubagents] = useState<AgentSubagentSummary[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMemberSummary[]>([]);
  const [viewingFile, setViewingFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState("");
  const [fileLoading, setFileLoading] = useState(false);
  const [skillCatalogOpen, setSkillCatalogOpen] = useState(false);
  const [subagentCatalogOpen, setSubagentCatalogOpen] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);

  const installedSlugs = useMemo(
    () => new Set(subagents.map((s) => s.slug)),
    [subagents],
  );
  const visibleTeamMembers = useMemo(
    () =>
      teamMembers.map((member) => {
        const found = agents.find((item) => item.agent_id === member.agent_id);
        if (!found) return member;
        return {
          ...member,
          name: found.name || member.name,
          color: found.color ?? member.color,
          icon_name: found.icon_name ?? member.icon_name,
          icon_url: found.icon_url ?? member.icon_url,
          state: found.state || member.state,
          kind: found.kind || member.kind,
          managed_runner:
            (found.kind === "managed" &&
            typeof found.config?.managed_runner === "string"
              ? found.config.managed_runner
              : null) || member.managed_runner,
        };
      }),
    [teamMembers, agents],
  );

  const reloadSubagents = useCallback(async () => {
    if (!agent) return;
    try {
      const rows = await listAgentSubagents(agent.agent_id);
      setSubagents(rows);
    } catch {
      /* non-critical */
    }
  }, [agent]);

  useEffect(() => {
    if (!open || !agent) return;
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setWorkspaceFiles([]);
    setAgentSkills([]);
    setSubagents([]);
    setTeamMembers([]);
    setViewingFile(null);
    setFileContent("");

    const load = async () => {
      try {
        if (isTeamAgent(agent)) {
          try {
            const team = await teamsApi.get(agent.agent_id);
            if (cancelled) return;
            setDetail({
              name: team.name,
              description: team.description ?? null,
            });
            setTeamMembers(team.members);
          } catch {
            if (cancelled) return;
            setDetail({
              name: agent.name,
              description: agent.description ?? null,
            });
            setTeamMembers(
              (agent.member_ids ?? []).map((id) => ({
                agent_id: id,
                name: id,
              })),
            );
          }
        } else {
          const ag = await request<AgentDetail>(`/agents/${agent.agent_id}`);
          if (cancelled) return;
          setDetail(ag);
        }
        if (cancelled) return;
        setLoading(false);

        if (isAgentChatReady(agent.state)) {
          setFilesLoading(true);
          void fetchConfigMdFiles(agent.agent_id)
            .then((files) => {
              if (!cancelled) setWorkspaceFiles(files);
            })
            .catch(() => {
              if (!cancelled) setWorkspaceFiles([]);
            })
            .finally(() => {
              if (!cancelled) setFilesLoading(false);
            });

          if (!isTeamAgent(agent)) {
            void request<SkillSummary[]>(`/agents/${agent.agent_id}/skills`)
              .then((skills) => {
                if (!cancelled) setAgentSkills(workspaceSkills(skills));
              })
              .catch(() => {
                if (!cancelled) setAgentSkills([]);
              });

            void listAgentSubagents(agent.agent_id)
              .then((rows) => {
                if (!cancelled) setSubagents(rows);
              })
              .catch(() => {
                if (!cancelled) setSubagents([]);
              });
          }
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, agent]);

  useEffect(() => {
    if (!open) {
      setViewingFile(null);
      setFileContent("");
      setSkillCatalogOpen(false);
      setSubagentCatalogOpen(false);
      setWorkspaceDrawerOpen(false);
    }
  }, [open]);

  const openFileView = async (filePath: string) => {
    if (!agent) return;
    const path = filePath.startsWith("/") ? filePath : `/${filePath}`;
    setViewingFile(path);
    setFileLoading(true);
    setFileContent("");
    try {
      const r = await request<{ content: string }>(
        withFromWorkspace(
          `/agents/${agent.agent_id}/workspace/file?path=${encodeURIComponent(
            path,
          )}`,
        ),
      );
      setFileContent(r.content ?? "");
    } catch {
      setFileContent("");
    } finally {
      setFileLoading(false);
    }
  };

  const closeFileView = () => {
    setViewingFile(null);
    setFileContent("");
  };

  const handleDrawerClose = () => {
    if (isMobile && viewingFile) {
      closeFileView();
      return;
    }
    onClose();
  };

  const displayName = (path: string) => path.replace(/^\//, "");

  const renderFileContent = () =>
    fileLoading ? (
      <div style={{ display: "flex", justifyContent: "center", padding: 40 }}>
        <Spin />
      </div>
    ) : (
      <pre className="m-0 font-sans text-[13px] leading-[1.6] break-words whitespace-pre-wrap text-foreground">
        {fileContent || t("workspace.emptyFile")}
      </pre>
    );

  const renderProfileContent = () => {
    if (loading) {
      return (
        <div style={{ display: "flex", justifyContent: "center", padding: 40 }}>
          <Spin />
        </div>
      );
    }

    if (!agent) {
      return null;
    }

    const isTeam = isTeamAgent(agent);

    return (
      <>
        <div className={DRAWER_SECTION_CLASS}>
          <div className={DRAWER_SECTION_TITLE_CLASS}>
            {t("experts.basicInfo")}
          </div>
          <div className="mb-1.5 flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-2">
            <div className="min-w-0 text-[15px] font-semibold break-words">
              {detail?.name ?? agent.name}
            </div>
            <CopyableResourceId
              label={isTeam ? t("experts.teamId") : t("experts.agentId")}
              value={agent.agent_id}
              copyTitle={
                isTeam ? t("experts.copyTeamId") : t("experts.copyAgentId")
              }
              className="min-w-0"
            />
          </div>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              lineHeight: 1.6,
              color: "var(--muted-foreground)",
              wordBreak: "break-word",
            }}
          >
            {detail?.description ||
              agent.description ||
              t("chat.agentNoDescription")}
          </p>
          {isTeam ? (
            <p
              style={{
                margin: "10px 0 0",
                fontSize: 12,
                lineHeight: 1.5,
                color: "var(--muted-foreground)",
              }}
            >
              {t("chat.teamProfile.hostNote")}
            </p>
          ) : (
            <div
              style={{
                marginTop: 10,
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 12, color: "var(--muted-foreground)" }}>
                {t("experts.table.persona")}
              </span>
              <MbtiPersonaTag value={agent.persona_mbti} />
            </div>
          )}
        </div>

        {isTeam ? (
          <div className={DRAWER_SECTION_CLASS}>
            <div className={DRAWER_SECTION_TITLE_CLASS}>
              {t("chat.teamProfile.members")}
              {visibleTeamMembers.length > 0
                ? ` · ${t("chat.teamProfile.memberCount", {
                    count: visibleTeamMembers.length,
                  })}`
                : ""}
            </div>
            <div className={FILE_LIST_CLASS}>
              {visibleTeamMembers.length === 0 ? (
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--muted-foreground)",
                    padding: "8px 0",
                  }}
                >
                  {t("chat.teamProfile.emptyMembers")}
                </div>
              ) : (
                visibleTeamMembers.map((member) => {
                  const accent = member.color || "#0d9488";
                  const stateKey = member.state || "unknown";
                  const memberAgent = agents.find(
                    (item) => item.agent_id === member.agent_id,
                  );
                  const shareSource =
                    memberAgent ??
                    (member.user_id != null && viewerId != null
                      ? {
                          is_shared: member.is_shared,
                          is_owner: Number(member.user_id) === Number(viewerId),
                          user_id: member.user_id,
                        }
                      : null);
                  return (
                    <ProfileEntityCard
                      key={member.agent_id}
                      icon={
                        <SharedAvatarMark {...incomingShareProps(shareSource)}>
                          <ManagedAvatarMark runner={member.managed_runner}>
                            <div
                              className={FILE_ICON_CLASS}
                              style={{
                                color: accent,
                                background: `${accent}1a`,
                              }}
                            >
                              <ExpertIcon
                                iconUrl={member.icon_url}
                                iconName={member.icon_name}
                                size={16}
                              />
                            </div>
                          </ManagedAvatarMark>
                        </SharedAvatarMark>
                      }
                      title={member.name}
                      trailing={
                        <span className={FILE_HINT_CLASS}>
                          {t(`common.agentState.${stateKey}`, {
                            defaultValue: stateKey,
                          })}
                        </span>
                      }
                    />
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        <div className={DRAWER_SECTION_CLASS}>
          <Collapse
            ghost
            className="m-0 w-full"
            defaultActiveKey={["config"]}
            items={[
              {
                key: "config",
                label: (
                  <div className="flex items-center justify-between gap-3">
                    <div className={DRAWER_SECTION_TITLE_CLASS}>
                      {t("experts.configFiles", {
                        count: workspaceFiles.length,
                      })}
                    </div>
                    <button
                      type="button"
                      className={VIEW_MORE_LINK_CLASS}
                      disabled={!isAgentChatReady(agent.state)}
                      title={
                        isAgentChatReady(agent.state)
                          ? undefined
                          : t("workspace.requiresRunning")
                      }
                      onClick={(event) => {
                        event.stopPropagation();
                        if (!isAgentChatReady(agent.state)) return;
                        setWorkspaceDrawerOpen(true);
                      }}
                    >
                      {t("common.viewMore")}
                    </button>
                  </div>
                ),
                children: (
                  <div className={FILE_LIST_CLASS}>
                    {filesLoading ? (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "center",
                          padding: "16px 0",
                        }}
                      >
                        <Spin size="small" />
                      </div>
                    ) : workspaceFiles.length === 0 ? (
                      <div
                        style={{
                          fontSize: 13,
                          color: "var(--muted-foreground)",
                          padding: "8px 0",
                        }}
                      >
                        {t("experts.noWorkspaceFiles")}
                      </div>
                    ) : (
                      workspaceFiles.map((file) => {
                        const basename = displayName(file);
                        const meta = metaForFile(basename, t);
                        return (
                          <div key={file} className={FILE_ITEM_CLASS}>
                            <button
                              type="button"
                              className={FILE_ITEM_MAIN_CLASS}
                              onClick={() => void openFileView(file)}
                            >
                              <div
                                className={FILE_ICON_CLASS}
                                style={{
                                  color: meta.color,
                                  background: `${meta.color}1a`,
                                }}
                              >
                                {meta.icon}
                              </div>
                              <div className={FILE_META_CLASS}>
                                <div className={FILE_LABEL_CLASS}>
                                  {meta.label}
                                </div>
                                <div className={FILE_PATH_CLASS}>
                                  {basename}
                                </div>
                              </div>
                              <span className={FILE_HINT_CLASS}>
                                {t("common.view")}
                              </span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>

        {!isTeam ? (
          <>
            <div className={DRAWER_SECTION_CLASS}>
              <Collapse
                ghost
                className="m-0 w-full"
                defaultActiveKey={["skills"]}
                items={[
                  {
                    key: "skills",
                    label: (
                      <div className="flex items-center justify-between gap-3">
                        <div className={DRAWER_SECTION_TITLE_CLASS}>
                          {t("experts.skillFilesTitle", {
                            count: agentSkills.length,
                          })}
                        </div>
                        <button
                          type="button"
                          className={VIEW_MORE_LINK_CLASS}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSkillCatalogOpen(true);
                          }}
                        >
                          {t("common.viewMore")}
                        </button>
                      </div>
                    ),
                    children: (
                      <>
                        <p
                          style={{
                            fontSize: 12,
                            color: "var(--muted-foreground)",
                            margin: "0 0 8px",
                          }}
                        >
                          {t("experts.skillFilesHint")}
                        </p>
                        <div className={FILE_LIST_CLASS}>
                          {agentSkills.length === 0 ? (
                            <div
                              style={{
                                fontSize: 13,
                                color: "var(--muted-foreground)",
                                padding: "8px 0",
                              }}
                            >
                              {t("experts.noSkillFiles")}
                            </div>
                          ) : (
                            agentSkills.map((skill) => {
                              const iconUrl = skill.icon_url?.trim();
                              const label = skillDisplayName(skill);
                              return (
                                <ProfileEntityCard
                                  key={skill.slug ?? skill.name}
                                  icon={
                                    <div
                                      className={FILE_ICON_CLASS}
                                      style={skillIconStyle(Boolean(iconUrl))}
                                    >
                                      {iconUrl ? (
                                        <img
                                          src={iconUrl}
                                          alt={label}
                                          className={FILE_ICON_IMG_CLASS}
                                        />
                                      ) : (
                                        skill.emoji?.trim() ||
                                        DEFAULT_SKILL_EMOJI
                                      )}
                                    </div>
                                  }
                                  title={label}
                                  trailing={
                                    <span className={FILE_HINT_CLASS}>
                                      {skill.enabled === false
                                        ? t("common.disabled")
                                        : t("common.enabled")}
                                    </span>
                                  }
                                  description={skill.description}
                                />
                              );
                            })
                          )}
                        </div>
                      </>
                    ),
                  },
                ]}
              />
            </div>

            <div className={DRAWER_SECTION_CLASS}>
              <Collapse
                ghost
                className="m-0 w-full"
                defaultActiveKey={["subagents"]}
                items={[
                  {
                    key: "subagents",
                    label: (
                      <div className="flex items-center justify-between gap-3">
                        <div className={DRAWER_SECTION_TITLE_CLASS}>
                          {t("experts.subagentFilesTitle", {
                            count: subagents.length,
                          })}
                        </div>
                        <button
                          type="button"
                          className={VIEW_MORE_LINK_CLASS}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSubagentCatalogOpen(true);
                          }}
                        >
                          {t("common.viewMore")}
                        </button>
                      </div>
                    ),
                    children: (
                      <>
                        <p
                          style={{
                            fontSize: 12,
                            color: "var(--muted-foreground)",
                            margin: "0 0 8px",
                          }}
                        >
                          {t("experts.subagentFilesHint")}
                        </p>
                        <div className={FILE_LIST_CLASS}>
                          {subagents.length === 0 ? (
                            <div
                              style={{
                                fontSize: 13,
                                color: "var(--muted-foreground)",
                                padding: "8px 0",
                              }}
                            >
                              {t("experts.noSubagentFiles")}
                            </div>
                          ) : (
                            subagents.map((sub) => (
                              <ProfileEntityCard
                                key={sub.slug}
                                icon={
                                  <div
                                    className={FILE_ICON_CLASS}
                                    style={subagentAccentIconStyle(
                                      resolveSubagentAccent(sub.color),
                                    )}
                                  >
                                    {sub.emoji ?? "🤖"}
                                  </div>
                                }
                                title={sub.name}
                                trailing={
                                  <Tag
                                    color="blue"
                                    style={{
                                      margin: 0,
                                      fontSize: 11,
                                      lineHeight: "18px",
                                    }}
                                  >
                                    {sub.slug}
                                  </Tag>
                                }
                                description={sub.description}
                              />
                            ))
                          )}
                        </div>
                      </>
                    ),
                  },
                ]}
              />
            </div>
          </>
        ) : null}
      </>
    );
  };

  const profileTitle = isTeamAgent(agent)
    ? t("chat.agentProfile.titleTeam")
    : t("chat.agentProfile.title");

  const mobileTitle =
    viewingFile !== null ? (
      <button
        type="button"
        className="inline-flex max-w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-base font-semibold text-foreground [&_span]:truncate"
        onClick={closeFileView}
      >
        <ChevronLeft size={18} strokeWidth={2} />
        <span>{displayName(viewingFile)}</span>
      </button>
    ) : (
      profileTitle
    );

  if (isMobile) {
    return (
      <>
        <Sheet
          open={open}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) handleDrawerClose();
          }}
        >
          <SheetContent
            side="bottom"
            className="sm:max-w-none"
            style={{ width: "100%", height: "82vh", maxWidth: "100vw" }}
          >
            <SheetHeader className="shrink-0 border-b border-border pr-12">
              <SheetTitle className="min-w-0 truncate text-base leading-none">
                {mobileTitle}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm">
              {viewingFile ? renderFileContent() : renderProfileContent()}
            </div>
          </SheetContent>
        </Sheet>

        {!isTeamAgent(agent) ? (
          <>
            <SkillCatalogDrawer
              agentId={agent?.agent_id ?? ""}
              open={skillCatalogOpen}
              onClose={() => setSkillCatalogOpen(false)}
            />
            <SubagentCatalogDrawer
              agentId={agent?.agent_id ?? ""}
              agentState={agent?.state ?? "stopped"}
              open={subagentCatalogOpen}
              installedSlugs={installedSlugs}
              onClose={() => setSubagentCatalogOpen(false)}
              onInstalled={() => void reloadSubagents()}
            />
          </>
        ) : null}
        <WorkspaceDrawer
          agentId={agent?.agent_id ?? ""}
          open={workspaceDrawerOpen}
          onClose={() => setWorkspaceDrawerOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {profileTitle}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {renderProfileContent()}
          </div>
        </SheetContent>
      </Sheet>

      <Sheet
        open={viewingFile !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeFileView();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {viewingFile ? displayName(viewingFile) : ""}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {renderFileContent()}
          </div>
        </SheetContent>
      </Sheet>

      {!isTeamAgent(agent) ? (
        <>
          <SkillCatalogDrawer
            agentId={agent?.agent_id ?? ""}
            open={skillCatalogOpen}
            onClose={() => setSkillCatalogOpen(false)}
          />
          <SubagentCatalogDrawer
            agentId={agent?.agent_id ?? ""}
            agentState={agent?.state ?? "stopped"}
            open={subagentCatalogOpen}
            installedSlugs={installedSlugs}
            onClose={() => setSubagentCatalogOpen(false)}
            onInstalled={() => void reloadSubagents()}
          />
        </>
      ) : null}
      <WorkspaceDrawer
        agentId={agent?.agent_id ?? ""}
        open={workspaceDrawerOpen}
        onClose={() => setWorkspaceDrawerOpen(false)}
      />
    </>
  );
}
