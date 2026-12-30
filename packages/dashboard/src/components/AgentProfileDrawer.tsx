import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Spin,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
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
import { fetchConfigMdFiles } from "../pages/Experts/components/expertFileGroups";
import { useSkillDisplayName } from "../pages/Agent/Skills/skillDisplayNames";
import SubagentCatalogDrawer from "../pages/Experts/components/SubagentCatalogDrawer";
import SkillCatalogDrawer from "../pages/Experts/components/SkillCatalogDrawer";
import WorkspaceDrawer from "../pages/Agent/Workspace/components/WorkspaceDrawer";
import { AgentProfileStateProvider } from "./agentProfileContext";
import { AgentProfileBody } from "./AgentProfileBody";
import { expertDrawerWidth } from "../pages/Experts/components/expertDrawer/expertDrawerWidth";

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
  const { agents } = useAgent((state) => ({ agents: state.agents }));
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
          `/agents/${agent.agent_id}/workspace/file?path=${encodeURIComponent(path)}`,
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
      <pre className="m-0 font-sans text-[13px] leading-[1.6] wrap-break-word whitespace-pre-wrap text-foreground">
        {fileContent || t("workspace.emptyFile")}
      </pre>
    );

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

  const agentProfileState = {
    loading,
    agent,
    t,
    detail,
    visibleTeamMembers,
    agents,
    viewerId,
    workspaceFiles,
    setWorkspaceDrawerOpen,
    filesLoading,
    displayName,
    openFileView,
    agentSkills,
    setSkillCatalogOpen,
    skillDisplayName,
    subagents,
    setSubagentCatalogOpen,
  };

  if (isMobile) {
    return (
      <AgentProfileStateProvider value={agentProfileState}>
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
                <SheetTitle className="min-w-0 truncate text-base leading-6">
                  {mobileTitle}
                </SheetTitle>
              </SheetHeader>
              <div
                className={cn(
                  "min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] text-sm",
                  !viewingFile && "bg-muted/40",
                )}
              >
                {viewingFile ? renderFileContent() : <AgentProfileBody />}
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
      </AgentProfileStateProvider>
    );
  }

  return (
    <AgentProfileStateProvider value={agentProfileState}>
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
            style={{ width: expertDrawerWidth, maxWidth: "100vw" }}
          >
            <SheetHeader className="shrink-0 border-b border-border pr-12">
              <SheetTitle className="min-w-0 truncate text-base leading-6">
                {profileTitle}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto bg-muted/40 p-4 text-sm">
              <AgentProfileBody />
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
            style={{ width: expertDrawerWidth, maxWidth: "100vw" }}
          >
            <SheetHeader className="shrink-0 border-b border-border pr-12">
              <SheetTitle className="min-w-0 truncate text-base leading-6">
                {viewingFile ? displayName(viewingFile) : ""}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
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
    </AgentProfileStateProvider>
  );
}
