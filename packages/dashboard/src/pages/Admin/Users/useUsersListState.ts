import { useEffect, useMemo, useState, useCallback } from "react";
import { Form } from "@octop/ui";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";

import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import { authApi } from "@/api/modules/auth";
import { userRolesApi, type UserRole } from "@/api/modules/userRoles";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useSetCurrentUser } from "@/hooks/useCurrentUser";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { apiErrorMessage } from "@/utils/apiError";
import type { OctopAgent } from "@/context/AgentContext";
import {
  DEFAULT_EXPERT_TEMPLATE_ID,
  useExpertTemplates,
} from "./ExpertTemplatePicker";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";

import { uploadUserAvatar } from "./ProfileAvatar";
import {
  BatchAction,
  BatchMaxAgentsFormValues,
  BatchResponse,
  BatchTokenFormValues,
  CreateValues,
  EditValues,
  PermissionCatalogItem,
  ResetValues,
  UserRow,
  lockRemainingSeconds,
  permFullLabel,
  policyFieldsFromRole,
  policyPayload,
  useNowSeconds,
} from "./userListModel";

export function useUsersListState() {
  const { t } = useTranslation();
  const setCurrentUser = useSetCurrentUser();
  const timeZone = useServerTimezone();
  const isMobile = useIsMobile();
  const [agents, setAgents] = useState<OctopAgent[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingUserAvatar, setPendingUserAvatar] = useState<File | null>(null);
  const [pendingUserIcon, setPendingUserIcon] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ldapEnabled, setLdapEnabled] = useState(false);
  const [form] = Form.useForm<CreateValues>();
  const { options: expertTemplates, loading: expertTemplatesLoading } =
    useExpertTemplates(createOpen, form);
  const directoryAccount = Form.useWatch("directory", form) === true;
  const [editTarget, setEditTarget] = useState<UserRow | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editForm] = Form.useForm<EditValues>();
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetForm] = Form.useForm<ResetValues>();
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [actorIsAdmin, setActorIsAdmin] = useState(true);
  const [agentDrawerUser, setAgentDrawerUser] = useState<UserRow | null>(null);
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchTokenOpen, setBatchTokenOpen] = useState(false);
  const [batchTokenForm] = Form.useForm<BatchTokenFormValues>();
  const [batchMaxAgentsOpen, setBatchMaxAgentsOpen] = useState(false);
  const [batchMaxAgentsForm] = Form.useForm<BatchMaxAgentsFormValues>();
  const { viewMode, setViewMode, showCardView } = useCardTableView("table");
  const [permCatalog, setPermCatalog] = useState<PermissionCatalogItem[]>([]);
  const [userRoles, setUserRoles] = useState<UserRole[]>([]);
  const [fsTreeRoots, setFsTreeRoots] = useState<string[]>([HOST_FS_ROOT]);
  const [workspaceRootAllowed, setWorkspaceRootAllowed] = useState(true);

  const permLabelByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of permCatalog) {
      map.set(item.key, permFullLabel(item));
    }
    return map;
  }, [permCatalog]);

  const baselinePermissions = useMemo(
    () =>
      permCatalog
        .filter((p) => p.category === "settings" || p.category === "nav")
        .map((p) => p.key),
    [permCatalog],
  );

  const syncSelfAvatar = useCallback(
    (
      userId: number,
      avatar: { avatar_url?: string | null; avatar_icon?: string | null },
    ) => {
      setCurrentUser((prev) => {
        if (!prev || prev.id !== userId) return prev;
        return {
          ...prev,
          avatar_url: avatar.avatar_url ?? null,
          avatar_icon:
            avatar.avatar_icon === undefined
              ? prev.avatar_icon
              : avatar.avatar_icon,
        };
      });
    },
    [setCurrentUser],
  );

  const isSelfAdmin = useCallback(
    (row: UserRow) => row.id === currentUserId && row.role === "admin",
    [currentUserId],
  );

  const hasLockedUser = useMemo(
    () => rows.some((row) => row.login_locked),
    [rows],
  );
  const nowSec = useNowSeconds(hasLockedUser);

  const agentsByUserId = useMemo(() => {
    const map = new Map<number, OctopAgent[]>();
    for (const agent of agents) {
      if (agent.user_id == null) continue;
      const list = map.get(agent.user_id) ?? [];
      list.push(agent);
      map.set(agent.user_id, list);
    }
    return map;
  }, [agents]);

  const drawerAgents = agentDrawerUser
    ? (agentsByUserId.get(agentDrawerUser.id) ?? [])
    : [];

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const username = row.username.toLowerCase();
      const displayName = (row.display_name ?? "").trim().toLowerCase();
      const email = (row.email ?? "").trim().toLowerCase();
      const roleName = (row.role_name ?? "").trim().toLowerCase();
      return (
        username.includes(query) ||
        displayName.includes(query) ||
        email.includes(query) ||
        roleName.includes(query)
      );
    });
  }, [rows, searchQuery]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedVisibleCount = useMemo(
    () => filteredRows.filter((row) => selectedIdSet.has(row.id)).length,
    [filteredRows, selectedIdSet],
  );

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const toggleSelectOne = useCallback((id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) {
        return prev.includes(id) ? prev : [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
  }, []);

  const setSelectAllVisible = useCallback(
    (checked: boolean) => {
      const visibleIds = filteredRows.map((row) => row.id);
      setSelectedIds((prev) => {
        if (checked) {
          const next = new Set(prev);
          for (const id of visibleIds) next.add(id);
          return Array.from(next);
        }
        const drop = new Set(visibleIds);
        return prev.filter((id) => !drop.has(id));
      });
    },
    [filteredRows],
  );

  const refreshUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request<UserRow[]>("/users");
      setRows(data);
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const reportBatchResult = useCallback(
    (body: BatchResponse) => {
      if (body.failed === 0) {
        message.success(
          t("adminUsers.batchSuccess", {
            count: body.succeeded,
            action: t(`adminUsers.batchAction.${body.action}`),
          }),
        );
        return;
      }
      if (body.succeeded === 0) {
        message.error(
          t("adminUsers.batchAllFailed", {
            failed: body.failed,
            action: t(`adminUsers.batchAction.${body.action}`),
          }),
        );
        return;
      }
      message.warning(
        t("adminUsers.batchPartial", {
          succeeded: body.succeeded,
          failed: body.failed,
          action: t(`adminUsers.batchAction.${body.action}`),
        }),
      );
    },
    [t],
  );

  const runBatch = useCallback(
    async (
      action: BatchAction,
      options?: {
        token_quota?: number | null;
        token_period?: string | null;
        max_agents?: number | null;
      },
    ) => {
      if (selectedIds.length === 0) return;
      setBatchSubmitting(true);
      try {
        const body = await request<BatchResponse>("/users/batch", {
          method: "POST",
          body: JSON.stringify({
            user_ids: selectedIds,
            action,
            ...(action === "set_token_quota"
              ? {
                  token_quota: options?.token_quota ?? null,
                  token_period: options?.token_period ?? null,
                }
              : {}),
            ...(action === "set_max_agents"
              ? { max_agents: options?.max_agents ?? null }
              : {}),
          }),
        });
        reportBatchResult(body);
        clearSelection();
        setBatchTokenOpen(false);
        batchTokenForm.resetFields();
        setBatchMaxAgentsOpen(false);
        batchMaxAgentsForm.resetFields();
        void refreshUsers();
      } catch (err) {
        message.error(apiErrorMessage(err, t("adminUsers.batchFailed"), t));
      } finally {
        setBatchSubmitting(false);
      }
    },
    [
      selectedIds,
      reportBatchResult,
      clearSelection,
      batchTokenForm,
      batchMaxAgentsForm,
      refreshUsers,
      t,
    ],
  );

  const confirmBatchAction = (
    action: Extract<BatchAction, "enable" | "disable" | "delete">,
  ) => {
    if (selectedIds.length === 0) return;
    const titles = {
      enable: "adminUsers.batchEnableConfirm",
      disable: "adminUsers.batchDisableConfirm",
      delete: "adminUsers.batchDeleteConfirm",
    } as const;
    const hints = {
      enable: "adminUsers.batchEnableHint",
      disable: "adminUsers.batchDisableHint",
      delete: "adminUsers.batchDeleteHint",
    } as const;
    const okLabels = {
      enable: t("adminUsers.batchEnable"),
      disable: t("adminUsers.batchDisable"),
      delete: t("common.delete"),
    } as const;
    showConfirmModal({
      title: t(titles[action], { count: selectedIds.length }),
      content: t(hints[action]),
      okType: action === "delete" ? "danger" : "primary",
      okText: okLabels[action],
      cancelText: t("common.cancel"),
      onOk: () => runBatch(action),
    });
  };

  const openBatchToken = () => {
    batchTokenForm.setFieldsValue({
      limit_token_quota: true,
      token_quota: 10_000_000,
      token_period: "lifetime",
    });
    setBatchTokenOpen(true);
  };

  const submitBatchToken = async (values: BatchTokenFormValues) => {
    await runBatch("set_token_quota", {
      token_quota: values.limit_token_quota
        ? (values.token_quota ?? null)
        : null,
      token_period: values.limit_token_quota
        ? values.token_period === "daily" || values.token_period === "monthly"
          ? values.token_period
          : null
        : null,
    });
  };

  const openBatchMaxAgents = () => {
    batchMaxAgentsForm.setFieldsValue({
      limit_max_agents: true,
      max_agents: 5,
    });
    setBatchMaxAgentsOpen(true);
  };

  const submitBatchMaxAgents = async (values: BatchMaxAgentsFormValues) => {
    await runBatch("set_max_agents", {
      max_agents: values.limit_max_agents ? (values.max_agents ?? null) : null,
    });
  };
  useEffect(() => {
    if (!hasLockedUser) return;
    const anyExpired = rows.some(
      (row) => row.login_locked && lockRemainingSeconds(row, nowSec) === 0,
    );
    if (anyExpired) void refreshUsers();
  }, [hasLockedUser, nowSec, rows, refreshUsers]);

  const refreshAgents = useCallback(async () => {
    setAgentsLoading(true);
    try {
      const data = await octopAgentsApi.list("all");
      setAgents(data);
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.loadFailed"), t));
      setAgents([]);
    } finally {
      setAgentsLoading(false);
    }
  }, [t]);

  const patchAgent = useCallback(
    (agentId: string, patch: Partial<OctopAgent>) => {
      setAgents((prev) =>
        prev.map((a) => (a.agent_id === agentId ? { ...a, ...patch } : a)),
      );
    },
    [],
  );

  const handleDrawerStateChange = useCallback(
    (agentId: string, newState: string) => {
      patchAgent(agentId, { state: newState });
    },
    [patchAgent],
  );

  const handleDrawerDeleted = useCallback(
    (agentId: string) => {
      setAgents((prev) => prev.filter((a) => a.agent_id !== agentId));
      void refreshAgents();
    },
    [refreshAgents],
  );

  const handleEditSaved = useCallback(
    (
      updated: Pick<
        OctopAgent,
        "agent_id" | "name" | "description" | "default_model"
      >,
    ) => {
      setEditAgent(null);
      patchAgent(updated.agent_id, {
        name: updated.name,
        description: updated.description,
        default_model: updated.default_model,
      });
      void refreshAgents();
    },
    [patchAgent, refreshAgents],
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshUsers(), refreshAgents()]);
  }, [refreshUsers, refreshAgents]);

  useEffect(() => {
    void refreshAll();
    authApi
      .me()
      .then((u) => {
        setCurrentUserId(u.id);
        setActorIsAdmin(u.role === "admin");
      })
      .catch(() => {
        setCurrentUserId(null);
        setActorIsAdmin(false);
      });
    request<PermissionCatalogItem[]>("/users/permissions")
      .then(setPermCatalog)
      .catch(() => setPermCatalog([]));
    userRolesApi
      .list()
      .then(setUserRoles)
      .catch(() => setUserRoles([]));
    authApi
      .getLdapStatus()
      .then((status) => setLdapEnabled(status.enabled))
      .catch(() => setLdapEnabled(false));
    fetchFilesystemDefaults()
      .then((defaults) => {
        setFsTreeRoots(
          defaults.browse_roots?.length
            ? defaults.browse_roots
            : [defaults.tree_root],
        );
        setWorkspaceRootAllowed(!defaults.in_container);
      })
      .catch(() => {
        setFsTreeRoots([HOST_FS_ROOT]);
        setWorkspaceRootAllowed(true);
      });
  }, [refreshAll]);

  const onCreate = async (values: CreateValues) => {
    setSubmitting(true);
    try {
      const created = await request<UserRow>("/users", {
        method: "POST",
        body: JSON.stringify({
          username: values.username,
          display_name: values.display_name?.trim() || null,
          email: values.email?.trim() || null,
          ...(values.directory
            ? { directory: true }
            : { password: values.password }),
          role: values.role,
          permissions:
            values.role === "admin" ? [] : (values.permissions ?? []),
          role_name: values.role_name?.trim() || null,
          ...policyPayload(values, { workspaceRootAllowed }),
          create_default_expert: Boolean(values.create_default_expert),
          expert_template_id: values.create_default_expert
            ? values.expert_template_id || DEFAULT_EXPERT_TEMPLATE_ID
            : null,
        }),
      });
      if (pendingUserAvatar) {
        try {
          await uploadUserAvatar(created.id, pendingUserAvatar);
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
          );
        }
      } else if (pendingUserIcon) {
        try {
          await request(`/users/${created.id}`, {
            method: "PATCH",
            body: JSON.stringify({ avatar_icon: pendingUserIcon }),
          });
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
          );
        }
      }
      setPendingUserAvatar(null);
      setPendingUserIcon(null);
      message.success(
        t("adminUsers.createSuccess", { username: values.username }),
      );
      form.resetFields();
      setCreateOpen(false);
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.createFailed"), t));
    } finally {
      setSubmitting(false);
    }
  };

  const openCreate = () => {
    const userRole = userRoles.find((role) => role.user_role_id === "user");
    form.setFieldsValue({
      role: userRole?.user_role_id ?? "user",
      permissions: userRole
        ? [...userRole.permissions]
        : [...baselinePermissions],
      role_name: userRole?.user_role_name,
      username: undefined,
      display_name: undefined,
      email: undefined,
      directory: false,
      password: undefined,
      confirm: undefined,
      limit_workspace_root: false,
      workspace_root_dir: undefined,
      limit_token_quota: false,
      token_quota: undefined,
      token_period: "lifetime",
      limit_max_agents: false,
      max_agents: undefined,
      limit_allowed_backend_types: false,
      allowed_backend_types: undefined,
      default_backend_type: undefined,
      create_default_expert: true,
      expert_template_id: DEFAULT_EXPERT_TEMPLATE_ID,
      ...(userRole ? policyFieldsFromRole(userRole, workspaceRootAllowed) : {}),
    });
    setPendingUserAvatar(null);
    setPendingUserIcon(null);
    setCreateOpen(true);
  };

  const openEdit = (row: UserRow) => {
    setEditTarget(row);
    const matched =
      userRoles.find((role) => role.user_role_id === row.role) ??
      (row.role_name
        ? userRoles.find((role) => role.user_role_name === row.role_name)
        : undefined);
    editForm.setFieldsValue({
      display_name: row.display_name ?? "",
      email: row.email ?? "",
      role: matched?.user_role_id ?? row.role,
      permissions: [...(row.permissions ?? [])],
      role_name: row.role_name ?? matched?.user_role_name ?? undefined,
      limit_workspace_root: workspaceRootAllowed
        ? Boolean(row.workspace_root_dir)
        : false,
      workspace_root_dir: workspaceRootAllowed
        ? (row.workspace_root_dir ?? undefined)
        : undefined,
      limit_token_quota: row.token_quota != null,
      token_quota: row.token_quota ?? undefined,
      token_period:
        row.token_period === "daily" || row.token_period === "monthly"
          ? row.token_period
          : "lifetime",
      limit_max_agents: row.max_agents != null,
      max_agents: row.max_agents ?? undefined,
      limit_allowed_backend_types: (row.allowed_backend_types?.length ?? 0) > 0,
      allowed_backend_types: row.allowed_backend_types?.length
        ? [...row.allowed_backend_types]
        : undefined,
      default_backend_type: row.default_backend_type ?? undefined,
    });
  };

  const togglePatch = async (
    row: UserRow,
    patch: Partial<Pick<UserRow, "role" | "disabled" | "permissions">>,
  ): Promise<boolean> => {
    if (
      patch.role === "user" &&
      row.id === currentUserId &&
      row.role === "admin"
    ) {
      message.warning(t("adminUsers.demoteSelf"));
      return false;
    }
    try {
      await request(`/users/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      void refreshUsers();
      return true;
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.updateFailed"), t));
      return false;
    }
  };

  const onEditSubmit = async (values: EditValues) => {
    if (!editTarget) return;
    setEditSubmitting(true);
    try {
      await request(`/users/${editTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          display_name: values.display_name?.trim() || null,
          email: values.email?.trim() || null,
          role: values.role,
          permissions:
            values.role === "admin" ? [] : (values.permissions ?? []),
          role_name: values.role_name?.trim() || null,
          ...policyPayload(values, { workspaceRootAllowed }),
        }),
      });
      setEditTarget(null);
      editForm.resetFields();
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.updateFailed"), t));
    } finally {
      setEditSubmitting(false);
    }
  };

  const onDelete = async (row: UserRow) => {
    try {
      await request(`/users/${row.id}`, { method: "DELETE" });
      message.success(t("adminUsers.deleteSuccess"));
      void refreshAll();
    } catch (err) {
      message.error(apiErrorMessage(err, t("common.deleteFailed"), t));
    }
  };

  const onResetSubmit = async (values: ResetValues) => {
    if (!resetTarget) return;
    setResetSubmitting(true);
    try {
      await request(`/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_password: values.password }),
      });
      message.success(t("adminUsers.resetSuccess"));
      setResetTarget(null);
      resetForm.resetFields();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.resetFailed"), t));
    } finally {
      setResetSubmitting(false);
    }
  };

  const onResetMfa = async (row: UserRow) => {
    try {
      await authApi.adminResetMfa(row.id);
      message.success(t("adminUsers.mfaResetSuccess"));
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.mfaResetFailed"), t));
    }
  };

  const onUnlockLogin = async (row: UserRow) => {
    try {
      await request(`/users/${row.id}/unlock-login`, { method: "POST" });
      message.success(t("adminUsers.unlockLoginSuccess"));
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.unlockLoginFailed"), t));
    }
  };

  return {
    t,
    setCurrentUser,
    timeZone,
    isMobile,
    agents,
    setAgents,
    agentsLoading,
    setAgentsLoading,
    rows,
    setRows,
    loading,
    setLoading,
    createOpen,
    setCreateOpen,
    pendingUserAvatar,
    setPendingUserAvatar,
    pendingUserIcon,
    setPendingUserIcon,
    inviteOpen,
    setInviteOpen,
    submitting,
    setSubmitting,
    ldapEnabled,
    setLdapEnabled,
    form,
    expertTemplates,
    expertTemplatesLoading,
    directoryAccount,
    editTarget,
    setEditTarget,
    editSubmitting,
    setEditSubmitting,
    editForm,
    resetTarget,
    setResetTarget,
    resetSubmitting,
    setResetSubmitting,
    resetForm,
    currentUserId,
    setCurrentUserId,
    actorIsAdmin,
    setActorIsAdmin,
    agentDrawerUser,
    setAgentDrawerUser,
    editAgent,
    setEditAgent,
    searchQuery,
    setSearchQuery,
    selectedIds,
    setSelectedIds,
    batchSubmitting,
    setBatchSubmitting,
    batchTokenOpen,
    setBatchTokenOpen,
    batchTokenForm,
    batchMaxAgentsOpen,
    setBatchMaxAgentsOpen,
    batchMaxAgentsForm,
    viewMode,
    setViewMode,
    showCardView,
    permCatalog,
    setPermCatalog,
    userRoles,
    setUserRoles,
    fsTreeRoots,
    setFsTreeRoots,
    workspaceRootAllowed,
    setWorkspaceRootAllowed,
    permLabelByKey,
    baselinePermissions,
    syncSelfAvatar,
    isSelfAdmin,
    hasLockedUser,
    nowSec,
    agentsByUserId,
    drawerAgents,
    filteredRows,
    selectedIdSet,
    selectedVisibleCount,
    clearSelection,
    toggleSelectOne,
    setSelectAllVisible,
    refreshUsers,
    reportBatchResult,
    runBatch,
    confirmBatchAction,
    openBatchToken,
    submitBatchToken,
    openBatchMaxAgents,
    submitBatchMaxAgents,
    refreshAgents,
    patchAgent,
    handleDrawerStateChange,
    handleDrawerDeleted,
    handleEditSaved,
    refreshAll,
    onCreate,
    openCreate,
    openEdit,
    togglePatch,
    onEditSubmit,
    onDelete,
    onResetSubmit,
    onResetMfa,
    onUnlockLogin,
  };
}

export type UsersListState = ReturnType<typeof useUsersListState>;
