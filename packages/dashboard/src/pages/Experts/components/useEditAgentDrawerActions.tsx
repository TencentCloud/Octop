import { message, Modal } from "@octop/ui";
import { useCallback, useEffect } from "react";
import { permissionForSessionMode } from "@/api/modules/acp";
import { request } from "@/api/request";
import { workspaceApi } from "@/api/modules/workspace";
import { skillPackagesApi } from "@/api/modules/skillPackages";
import { apiErrorMessage } from "@/utils/apiError";
import { isAgentChatReady } from "@/utils/agentError";
import { defaultModelFromForm } from "@/utils/modelOptions";
import { expertPaletteColor } from "@/utils/expertColor";
import { isCuratedPalette } from "@/styles/themePalettes";
import {
  buildAgentRuntimeRequest,
  omitAgentRuntimeConfig,
} from "@/utils/agentRuntimeConfig";
import { shouldWriteWelcomeManifest } from "./welcomeManifest";
import { fetchConfigMdFiles } from "./expertFileGroups";
import {
  backendSpecForAgentSave,
  DEFAULT_BACKEND,
  ensureBubblewrapAfterProbe,
  ensureBwrapMessage,
  ensureBwrapToastKind,
  probeRootDir,
  rootDirProbeMessage,
  shouldProbeRootDir,
  validatePathMappings,
  type PathMapping,
} from "@/utils/agentBackendForm";
import { ResourceVisibilityFormItem } from "@/components/ResourceVisibilityFields";
import { hasRuntimeSettingsErrors } from "./expertDrawer/runtimeSettingsFields";
import {
  SkillSummary,
  SubagentSummary,
  workspaceSkills,
  subagentFilePath,
  EditFormValues,
  persistWelcomeManifest,
} from "./editAgentDrawerShared";
import type { EditAgentDrawerState } from "./useEditAgentDrawerState";

export function useEditAgentDrawerActions(kbPage: EditAgentDrawerState) {
  const {
    agent,
    agentConfig,
    colorPalette,
    expertGroupIds,
    expertVisibility,
    form,
    iconUrl,
    listRenameKind,
    listRenamePath,
    listRenameValue,
    onClose,
    onSaveReady,
    onSaved,
    onSavingChange,
    pathMappings,
    remote,
    saving,
    sessionModes,
    setAgentSkills,
    setAgentSubagents,
    setEditingFile,
    setExpertGroupIds,
    setExpertVisibility,
    setFileModalOpen,
    setFilesLoading,
    setListRenameKind,
    setListRenameOpen,
    setListRenamePath,
    setListRenameSaving,
    setListRenameValue,
    setPathMappings,
    setRuntimeOpen,
    setSaving,
    setWorkspaceFiles,
    sharingAvailable,
    skillPackagesSupported,
    t,
    welcomeConfigRef,
  } = kbPage;
  const handleSave = useCallback(async () => {
    const values = await form.validateFields().catch(() => {
      if (hasRuntimeSettingsErrors(form)) setRuntimeOpen(true);
      return undefined;
    });
    if (!values) return;
    if (values.backend_choice === "composite") {
      const pathError = validatePathMappings(pathMappings, t);
      if (pathError) {
        message.error(pathError);
        return;
      }
    }
    if (!remote && shouldProbeRootDir(values.backend_choice, values.root_dir)) {
      const probe = await probeRootDir(values.root_dir ?? "/");
      if (!probe.ok) {
        message.error(
          `${rootDirProbeMessage(probe, t)}\n${t("experts.rootDirProbe.guidance")}`,
        );
        return;
      }
    }
    setSaving(true);
    let bwrapToast: { kind: "success" | "warning"; text: string } | null = null;
    try {
      if (
        !remote &&
        shouldProbeRootDir(values.backend_choice, values.root_dir)
      ) {
        const bwrap = await ensureBubblewrapAfterProbe();
        const kind = ensureBwrapToastKind(bwrap.status);
        if (kind !== "none") {
          bwrapToast = { kind, text: ensureBwrapMessage(bwrap, t) };
        }
      }

      const backendSpec = backendSpecForAgentSave(
        agent.kind,
        agentConfig.backend,
        values.backend_choice,
        values.composite_default ?? DEFAULT_BACKEND,
        pathMappings,
        values.root_dir,
      );

      const nextColor = isCuratedPalette(colorPalette)
        ? expertPaletteColor(colorPalette)
        : colorPalette;
      const configPatch: Record<string, unknown> =
        agent.kind === "managed"
          ? {}
          : { conversation_mode: values.conversation_mode };
      const managedRunner = values.runner?.trim();
      if (agent.kind === "managed" && managedRunner) {
        configPatch.managed_runner = managedRunner;
        const sessionMode = values.session_mode?.trim() ?? "";
        configPatch.managed_session_mode = sessionMode;
        configPatch.managed_permission_mode = permissionForSessionMode(
          sessionModes,
          sessionMode,
          values.permission_mode === true,
        );
      }
      const nextConfig = omitAgentRuntimeConfig({
        ...agentConfig,
        backend: backendSpec,
        enable_trajectory: values.enable_trajectory === true,
        ...configPatch,
      });
      if (agent.kind === "managed") {
        delete nextConfig.conversation_mode;
      }
      delete nextConfig.color;
      delete nextConfig.icon_name;
      delete nextConfig.icon_url;
      delete nextConfig.expert_id;
      delete nextConfig.skill_package_ids;
      delete nextConfig.published_expert_id;
      delete nextConfig.welcome_message;
      delete nextConfig.knowledge_base_ids;
      delete nextConfig.mcp_servers;

      // Persist page config before PATCH. Workspace I/O survives the
      // background harness reload; skip when the editor is still loading
      // or the user never touched 页面配置, so a name/model save cannot
      // clobber bilingual copy or extra manifest keys.
      const welcomeSnap = welcomeConfigRef.current?.getSnapshot();
      if (
        welcomeSnap &&
        isAgentChatReady(agent.state) &&
        shouldWriteWelcomeManifest(welcomeSnap.status, welcomeSnap.dirty)
      ) {
        try {
          const result = await persistWelcomeManifest(
            agent.agent_id,
            welcomeSnap.data,
            agentConfig.system_files_path,
          );
          if (result === "invalid-json") {
            message.warning(t("experts.manifestInvalidJson"));
          }
        } catch (manifestErr) {
          message.warning(
            apiErrorMessage(manifestErr, t("experts.manifestWriteFailed"), t),
          );
        }
      }

      const stored = form.getFieldsValue(true) as EditFormValues;
      await request(`/agents/${agent.agent_id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: values.name,
          description: values.description || null,
          is_shared: expertVisibility !== "owner",
          visibility: expertVisibility,
          group_ids: expertVisibility === "groups" ? expertGroupIds : [],
          ...(agent.kind === "managed"
            ? {
                knowledge_base_ids: stored.knowledge_base_ids ?? [],
                mcp_servers: stored.mcp_servers ?? [],
                skill_package_ids: stored.skill_package_ids ?? [],
              }
            : {
                default_model: defaultModelFromForm(values.default_model),
                knowledge_base_ids: stored.knowledge_base_ids ?? [],
                mcp_servers: stored.mcp_servers ?? [],
                ...(skillPackagesSupported
                  ? { skill_package_ids: stored.skill_package_ids ?? [] }
                  : {}),
                ...buildAgentRuntimeRequest(values, { clearMissing: true }),
              }),
          color: nextColor,
          config: nextConfig,
          welcome_message: stored.welcome_message ?? "",
        }),
      });

      if (!remote && agent.kind !== "managed" && !skillPackagesSupported) {
        try {
          await skillPackagesApi.replaceMounted(agent.agent_id, []);
        } catch (pkgErr) {
          message.warning(
            apiErrorMessage(pkgErr, t("experts.skillPackagesClearFailed"), t),
          );
        }
      }

      message.success(t("common.saveSuccess"));
      if (bwrapToast?.kind === "success") {
        message.success(bwrapToast.text);
      } else if (bwrapToast?.kind === "warning") {
        message.warning(bwrapToast.text);
      }
      const defaultModel = defaultModelFromForm(values.default_model);
      onSaved({
        agent_id: agent.agent_id,
        name: values.name,
        description: values.description || null,
        default_model: defaultModel,
        is_shared: expertVisibility !== "owner",
        color: nextColor,
        icon_url: iconUrl,
      });
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, t("experts.patchFailed"), t));
    } finally {
      setSaving(false);
    }
  }, [
    agent.agent_id,
    agent.kind,
    agent.state,
    agentConfig,
    remote,
    colorPalette,
    expertGroupIds,
    expertVisibility,
    form,
    iconUrl,
    onClose,
    onSaved,
    pathMappings,
    sessionModes,
    setRuntimeOpen,
    setSaving,
    skillPackagesSupported,
    t,
    welcomeConfigRef,
  ]);

  useEffect(() => {
    onSaveReady(handleSave);
  }, [handleSave, onSaveReady]);

  useEffect(() => {
    onSavingChange(saving);
  }, [onSavingChange, saving]);

  const openFileEditor = (filePath: string) => {
    setEditingFile(filePath.startsWith("/") ? filePath : `/${filePath}`);
    setFileModalOpen(true);
  };

  const displayName = (path: string) => path.replace(/^\//, "");

  const reloadConfigFiles = useCallback(async () => {
    setFilesLoading(true);
    try {
      const files = await fetchConfigMdFiles(agent.agent_id);
      setWorkspaceFiles(files);
    } catch {
      setWorkspaceFiles([]);
    } finally {
      setFilesLoading(false);
    }
  }, [agent.agent_id, setFilesLoading, setWorkspaceFiles]);

  const reloadSkills = useCallback(async () => {
    try {
      const skills = await request<SkillSummary[]>(
        `/agents/${agent.agent_id}/skills`,
      );
      setAgentSkills(workspaceSkills(skills));
    } catch {
      setAgentSkills([]);
    }
  }, [agent.agent_id, setAgentSkills]);

  const reloadSubagents = useCallback(async () => {
    try {
      const subagents = await request<SubagentSummary[]>(
        `/agents/${agent.agent_id}/subagents`,
      );
      setAgentSubagents(subagents);
    } catch {
      setAgentSubagents([]);
    }
  }, [agent.agent_id, setAgentSubagents]);

  const joinWorkspacePath = (dir: string, name: string) => {
    const base = dir.endsWith("/") ? dir.slice(0, -1) : dir;
    if (!base || base === "/") return `/${name}`;
    return `${base}/${name}`;
  };

  const parentWorkspacePath = (path: string) => {
    const parts = path.split("/").filter(Boolean);
    parts.pop();
    return parts.length ? `/${parts.join("/")}` : "/";
  };

  const confirmDeleteConfigFile = (path: string) => {
    Modal.confirm({
      title: t("workspace.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await workspaceApi.deleteWorkspaceFile(agent.agent_id, path);
        message.success(t("workspace.deleteSuccess"));
        await reloadConfigFiles();
      },
    });
  };

  const confirmDeleteSkill = (skill: SkillSummary) => {
    const slug = skill.slug ?? skill.name;
    Modal.confirm({
      title: t("skills.deleteConfirmContent", { slug }),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await request(`/agents/${agent.agent_id}/skills/${slug}`, {
          method: "DELETE",
        });
        message.success(t("skills.deleteSuccess"));
        await reloadSkills();
      },
    });
  };

  const confirmDeleteSubagent = (subagent: SubagentSummary) => {
    Modal.confirm({
      title: t("workspace.deleteConfirm"),
      okText: t("common.delete"),
      cancelText: t("common.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await workspaceApi.deleteWorkspaceFile(
          agent.agent_id,
          subagentFilePath(subagent.path),
        );
        message.success(t("workspace.deleteSuccess"));
        await reloadSubagents();
      },
    });
  };

  const openListRename = (path: string, kind: "config" | "subagent") => {
    setListRenamePath(path);
    setListRenameValue(path.split("/").filter(Boolean).pop() ?? "");
    setListRenameKind(kind);
    setListRenameOpen(true);
  };

  const confirmListRename = async () => {
    if (!listRenamePath || !listRenameValue.trim()) return;
    const dest = joinWorkspacePath(
      parentWorkspacePath(listRenamePath),
      listRenameValue.trim(),
    );
    if (dest === listRenamePath) {
      setListRenameOpen(false);
      return;
    }
    setListRenameSaving(true);
    try {
      await workspaceApi.moveWorkspaceFile(
        agent.agent_id,
        listRenamePath,
        dest,
      );
      if (listRenameKind === "subagent") {
        await request(`/agents/${agent.agent_id}/reload`, { method: "POST" });
      }
      message.success(t("workspace.renameSuccess"));
      setListRenameOpen(false);
      if (listRenameKind === "config") {
        await reloadConfigFiles();
      } else {
        await reloadSubagents();
      }
    } catch (err: unknown) {
      message.error(apiErrorMessage(err, t("workspace.renameFailed"), t));
    } finally {
      setListRenameSaving(false);
    }
  };

  const addPathMapping = () =>
    setPathMappings((prev) => [...prev, { path: "", backend: "" }]);
  const removePathMapping = (index: number) =>
    setPathMappings((prev) => prev.filter((_, i) => i !== index));
  const updatePathMapping = (
    index: number,
    field: keyof PathMapping,
    value: string,
  ) =>
    setPathMappings((prev) =>
      prev.map((m, i) => (i === index ? { ...m, [field]: value } : m)),
    );

  const chatReady = isAgentChatReady(agent.state);
  const expertVisibilityField = sharingAvailable ? (
    <ResourceVisibilityFormItem
      allowOwner
      visibility={expertVisibility}
      groupIds={expertGroupIds}
      tooltip={t("experts.visibilityHint")}
      onChange={(next) => {
        setExpertVisibility(next.visibility);
        setExpertGroupIds(next.visibility === "groups" ? next.groupIds : []);
      }}
    />
  ) : null;
  return {
    handleSave,
    openFileEditor,
    displayName,
    reloadConfigFiles,
    reloadSkills,
    reloadSubagents,
    joinWorkspacePath,
    parentWorkspacePath,
    confirmDeleteConfigFile,
    confirmDeleteSkill,
    confirmDeleteSubagent,
    openListRename,
    confirmListRename,
    addPathMapping,
    removePathMapping,
    updatePathMapping,
    chatReady,
    expertVisibilityField,
  };
}

export type EditAgentDrawerActions = ReturnType<
  typeof useEditAgentDrawerActions
>;
