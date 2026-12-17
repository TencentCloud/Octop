import "../experts.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { App, Form } from "@/ui";
import { acpApi, isUnattendedSessionMode } from "../../../api/modules/acp";
import { useAcpSessionModes } from "../../../hooks/useAcpSessionModes";
import { request } from "../../../api/request";
import { skillPackagesApi } from "../../../api/modules/skillPackages";
import { apiErrorMessage } from "../../../utils/apiError";
import { isAgentChatReady } from "../../../utils/agentError";
import { useAgentFormResources } from "../../../hooks/useAgentFormResources";
import { useAgent } from "../../../context/AgentContext";
import { parseConversationMode } from "../../Chat/utils/conversationMode";
import { defaultModelToForm } from "../../../utils/modelOptions";
import { parseStoredColor } from "../../../utils/expertColor";
import { DEFAULT_PALETTE } from "../../../styles/themePalettes";
import { readAgentRuntimeFormValues } from "../../../utils/agentRuntimeConfig";
import { isBridgeAgentId } from "../../../utils/remoteExpert";
import { useSkillDisplayName } from "../../Agent/Skills/skillDisplayNames";
import { type WelcomeConfigRef } from "./WelcomeConfig";
import { fetchConfigMdFiles } from "./expertFileGroups";
import {
  DEFAULT_BACKEND,
  parseBackendSpec,
  supportsHostSkillPackages,
  type PathMapping,
} from "./agentBackendForm";
import { useResourceVisibilityAvailable } from "../../../components/ResourceVisibilityFields";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";
import {
  AgentDetail,
  SkillSummary,
  SubagentSummary,
  workspaceSkills,
  EditFormValues,
  EditAgentDrawerBodyProps,
} from "./editAgentDrawerShared";

export function useEditAgentDrawerState({
  agent,
  onClose,
  onSaved,
  onSaveReady,
  onSavingChange,
}: EditAgentDrawerBodyProps) {
  const [runtimeOpen, setRuntimeOpen] = useState(false);
  const { t, i18n } = useTranslation();
  const { modal, message } = App.useApp();
  const { refresh } = useAgent();
  const skillDisplayName = useSkillDisplayName();
  const [workspaceSettingsOpen, setWorkspaceSettingsOpen] = useState(false);
  const [workspaceDrawerOpen, setWorkspaceDrawerOpen] = useState(false);
  const [form] = Form.useForm<EditFormValues>();
  const watchedRunner = Form.useWatch("runner", form);
  const sessionModes = useAcpSessionModes(
    agent.kind === "managed" ? watchedRunner : "",
  );

  useEffect(() => {
    if (agent.kind !== "managed" || sessionModes.length === 0) return;
    const current = String(form.getFieldValue("session_mode") ?? "");
    if (sessionModes.some((mode) => mode.id === current)) return;
    const yolo = form.getFieldValue("permission_mode") === true;
    const preferred = yolo
      ? sessionModes.find((mode) => isUnattendedSessionMode(mode.id))
      : undefined;
    form.setFieldValue("session_mode", (preferred ?? sessionModes[0]).id);
  }, [agent.kind, form, sessionModes]);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [agentSkills, setAgentSkills] = useState<SkillSummary[]>([]);
  const [agentSubagents, setAgentSubagents] = useState<SubagentSummary[]>([]);
  const remote = Boolean(agent.bridge) || isBridgeAgentId(agent.agent_id);
  const { models, modelsLoading, backends, backendsLoading } =
    useAgentFormResources(true, agent.agent_id);
  const [pathMappings, setPathMappings] = useState<PathMapping[]>([]);
  const [agentConfig, setAgentConfig] = useState<Record<string, unknown>>({});
  const [runners, setRunners] = useState<string[]>([]);
  const [runnersReady, setRunnersReady] = useState(false);
  const [skillPackages, setSkillPackages] = useState<
    { id: string; name: string }[]
  >([]);
  const [skillPackagesLoading, setSkillPackagesLoading] = useState(false);
  const [colorPalette, setColorPalette] = useState<string>(
    () => parseStoredColor(agent.color) ?? DEFAULT_PALETTE,
  );
  const [iconUrl, setIconUrl] = useState<string | null>(agent.icon_url);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expertVisibility, setExpertVisibility] =
    useState<ResourceVisibilityMode>(agent.is_shared ? "all" : "owner");
  const [expertGroupIds, setExpertGroupIds] = useState<string[]>([]);
  const sharingAvailable = useResourceVisibilityAvailable({
    allowOwner: true,
    visibility: expertVisibility,
  });
  const [fileModalOpen, setFileModalOpen] = useState(false);
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [listRenameOpen, setListRenameOpen] = useState(false);
  const [listRenamePath, setListRenamePath] = useState<string | null>(null);
  const [listRenameValue, setListRenameValue] = useState("");
  const [listRenameKind, setListRenameKind] = useState<"config" | "subagent">(
    "config",
  );
  const [listRenameSaving, setListRenameSaving] = useState(false);
  const [subagentCatalogOpen, setSubagentCatalogOpen] = useState(false);
  const [skillCatalogOpen, setSkillCatalogOpen] = useState(false);
  const welcomeConfigRef = useRef<WelcomeConfigRef>(null);

  const installedSubagentSlugs = useMemo(
    () => new Set(agentSubagents.map((s) => s.slug)),
    [agentSubagents],
  );

  const backendChoice =
    Form.useWatch("backend_choice", form) ?? DEFAULT_BACKEND;
  const watchedRootDir = Form.useWatch("root_dir", form);
  const workspaceDirFromConfig =
    typeof agentConfig.workspace_dir === "string"
      ? agentConfig.workspace_dir
      : null;
  const skillPackagesSupported = supportsHostSkillPackages({
    backendChoice,
    rootDir: watchedRootDir,
    workspaceDir: workspaceDirFromConfig,
  });
  const runnerChoices = useMemo(() => {
    const current =
      typeof agentConfig.managed_runner === "string"
        ? agentConfig.managed_runner.trim()
        : "";
    if (current && !runners.includes(current)) return [current, ...runners];
    return runners;
  }, [agentConfig.managed_runner, runners]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPathMappings([]);
    setAgentConfig({});

    const load = async () => {
      try {
        const ag = await request<AgentDetail>(`/agents/${agent.agent_id}`);
        if (cancelled) return;

        const cfg = ag.config ?? {};
        setAgentConfig(cfg);
        const colorFromRow =
          typeof ag.color === "string"
            ? ag.color
            : typeof cfg.color === "string"
              ? cfg.color
              : (agent.color ?? null);
        setColorPalette(parseStoredColor(colorFromRow) ?? DEFAULT_PALETTE);
        setIconUrl(
          typeof ag.icon_url === "string" && ag.icon_url.trim()
            ? ag.icon_url
            : null,
        );
        const parsedBackend = parseBackendSpec(cfg.backend);
        setPathMappings(parsedBackend.pathMappings);

        form.setFieldsValue({
          name: ag.name,
          description: ag.description ?? "",
          welcome_message:
            typeof ag.welcome_message === "string" ? ag.welcome_message : "",
          default_model: defaultModelToForm(ag.default_model),
          conversation_mode: parseConversationMode(cfg.conversation_mode),
          backend_choice: parsedBackend.backendChoice,
          composite_default: parsedBackend.compositeDefault,
          root_dir: parsedBackend.rootDir,
          workspace_dir:
            typeof cfg.workspace_dir === "string" ? cfg.workspace_dir : "",
          ...readAgentRuntimeFormValues(ag),
          enable_trajectory: cfg.enable_trajectory !== false,
          runner:
            typeof cfg.managed_runner === "string" ? cfg.managed_runner : "",
          permission_mode: cfg.managed_permission_mode === "yolo",
          session_mode:
            typeof cfg.managed_session_mode === "string" &&
            cfg.managed_session_mode.trim()
              ? cfg.managed_session_mode.trim()
              : String(form.getFieldValue("session_mode") ?? ""),
          knowledge_base_ids: Array.isArray(ag.knowledge_base_ids)
            ? ag.knowledge_base_ids
            : [],
          mcp_servers: Array.isArray(ag.mcp_servers) ? ag.mcp_servers : [],
          skill_package_ids: Array.isArray(ag.skill_package_ids)
            ? ag.skill_package_ids
            : [],
        });
        const nextVisibility: ResourceVisibilityMode =
          ag.visibility === "groups" ||
          ag.visibility === "all" ||
          ag.visibility === "owner"
            ? ag.visibility
            : ag.is_shared
              ? "all"
              : "owner";
        setExpertVisibility(nextVisibility);
        setExpertGroupIds(
          nextVisibility === "groups" ? (ag.group_ids ?? []) : [],
        );
        setLoading(false);

        if (isAgentChatReady(agent.state)) {
          setFilesLoading(true);
          void fetchConfigMdFiles(agent.agent_id)
            .then((files) => {
              if (!cancelled) setWorkspaceFiles(files);
            })
            .catch((err: unknown) => {
              if (!cancelled) {
                setWorkspaceFiles([]);
                message.warning(
                  err instanceof Error
                    ? err.message
                    : t("experts.workspaceFilesFailed"),
                );
              }
            })
            .finally(() => {
              if (!cancelled) setFilesLoading(false);
            });

          void request<SkillSummary[]>(`/agents/${agent.agent_id}/skills`)
            .then((skills) => {
              if (cancelled) return;
              const list = skills || [];
              const corrupt = list.filter((skill) => skill.corrupt);
              if (corrupt.length > 0) {
                message.warning(
                  t("skills.corruptSkipped", {
                    slugs: corrupt
                      .map((skill) => skill.slug ?? skill.name)
                      .join(", "),
                  }),
                );
              }
              setAgentSkills(
                workspaceSkills(list.filter((skill) => !skill.corrupt)),
              );
            })
            .catch(() => {
              if (!cancelled) setAgentSkills([]);
            });

          void request<SubagentSummary[]>(`/agents/${agent.agent_id}/subagents`)
            .then((subagents) => {
              if (!cancelled) setAgentSubagents(subagents);
            })
            .catch(() => {
              if (!cancelled) setAgentSubagents([]);
            });
        }
      } catch {
        message.error(t("experts.loadDetailFailed"));
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [agent.agent_id, agent.state, form, message, t]);

  useEffect(() => {
    if (agent.kind !== "managed") return;
    let cancelled = false;
    setRunnersReady(false);
    acpApi
      .getGlobalRunners()
      .then((data) => {
        if (cancelled) return;
        setRunners(
          Object.entries(data.runners)
            .filter(([, spec]) => spec.enabled)
            .map(([name]) => name),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRunners([]);
          message.error(
            apiErrorMessage(err, t("experts.managed.loadFailed"), t),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRunnersReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [agent.agent_id, agent.kind, message, t]);

  useEffect(() => {
    let cancelled = false;
    setSkillPackagesLoading(true);
    skillPackagesApi
      .list()
      .then((packages) => {
        if (!cancelled) setSkillPackages(packages);
      })
      .catch(() => {
        if (!cancelled) setSkillPackages([]);
      })
      .finally(() => {
        if (!cancelled) setSkillPackagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agent.agent_id]);
  return {
    agent,
    onClose,
    onSaved,
    onSaveReady,
    onSavingChange,
    runtimeOpen,
    setRuntimeOpen,
    t,
    i18n,
    modal,
    message,
    refresh,
    skillDisplayName,
    workspaceSettingsOpen,
    setWorkspaceSettingsOpen,
    workspaceDrawerOpen,
    setWorkspaceDrawerOpen,
    form,
    watchedRunner,
    sessionModes,
    workspaceFiles,
    setWorkspaceFiles,
    agentSkills,
    setAgentSkills,
    agentSubagents,
    setAgentSubagents,
    remote,
    models,
    modelsLoading,
    backends,
    backendsLoading,
    pathMappings,
    setPathMappings,
    agentConfig,
    setAgentConfig,
    runners,
    setRunners,
    runnersReady,
    setRunnersReady,
    skillPackages,
    setSkillPackages,
    skillPackagesLoading,
    setSkillPackagesLoading,
    colorPalette,
    setColorPalette,
    iconUrl,
    setIconUrl,
    avatarBusy,
    setAvatarBusy,
    loading,
    setLoading,
    filesLoading,
    setFilesLoading,
    saving,
    setSaving,
    expertVisibility,
    setExpertVisibility,
    expertGroupIds,
    setExpertGroupIds,
    sharingAvailable,
    fileModalOpen,
    setFileModalOpen,
    editingFile,
    setEditingFile,
    listRenameOpen,
    setListRenameOpen,
    listRenamePath,
    setListRenamePath,
    listRenameValue,
    setListRenameValue,
    listRenameKind,
    setListRenameKind,
    listRenameSaving,
    setListRenameSaving,
    subagentCatalogOpen,
    setSubagentCatalogOpen,
    skillCatalogOpen,
    setSkillCatalogOpen,
    welcomeConfigRef,
    installedSubagentSlugs,
    backendChoice,
    watchedRootDir,
    workspaceDirFromConfig,
    skillPackagesSupported,
    runnerChoices,
  };
}

export type EditAgentDrawerState = ReturnType<typeof useEditAgentDrawerState>;
