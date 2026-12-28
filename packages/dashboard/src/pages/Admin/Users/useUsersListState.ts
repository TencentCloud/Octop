import { useEffect, useMemo, useState, useCallback } from "react";
import { Form } from "@octop/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { octopAgentsApi } from "@/api/modules/octopAgents";
import { authApi } from "@/api/modules/auth";
import { type UserRole } from "@/api/modules/userRoles";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useSetCurrentUser } from "@/hooks/useCurrentUser";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { apiErrorMessage } from "@/utils/apiError";
import type { OctopAgent } from "@/context/AgentContext";
import { useExpertTemplates } from "./ExpertTemplatePicker";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";

import {
  CreateValues,
  EditValues,
  PermissionCatalogItem,
  ResetValues,
  UserRow,
  lockRemainingSeconds,
  permFullLabel,
  useNowSeconds,
} from "./userListModel";
import {
  buildCreateUserFormDefaults,
  buildEditUserFormValues,
  loadUsersAdminMetadata,
  submitCreateUser,
  submitEditUser,
  submitResetUserPassword,
} from "./userListActions";
import { useUsersBatchActions } from "./useUsersBatchActions";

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

  const batch = useUsersBatchActions({ filteredRows, refreshUsers, t });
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
    loadUsersAdminMetadata({
      setCurrentUserId,
      setActorIsAdmin,
      setPermCatalog,
      setUserRoles,
      setLdapEnabled,
      setFsTreeRoots,
      setWorkspaceRootAllowed,
    });
  }, [refreshAll]);

  const onCreate = (values: CreateValues) =>
    submitCreateUser({
      values,
      workspaceRootAllowed,
      pendingUserAvatar,
      pendingUserIcon,
      setSubmitting,
      onCreated: () => {
        setPendingUserAvatar(null);
        setPendingUserIcon(null);
        form.resetFields();
        setCreateOpen(false);
        void refreshUsers();
      },
      t,
    });

  const openCreate = () => {
    form.setFieldsValue(
      buildCreateUserFormDefaults(
        userRoles,
        baselinePermissions,
        workspaceRootAllowed,
      ),
    );
    setPendingUserAvatar(null);
    setPendingUserIcon(null);
    setCreateOpen(true);
  };

  const openEdit = (row: UserRow) => {
    setEditTarget(row);
    editForm.setFieldsValue(
      buildEditUserFormValues(row, userRoles, workspaceRootAllowed),
    );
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

  const onEditSubmit = (values: EditValues) => {
    if (!editTarget) return;
    return submitEditUser({
      editTarget,
      values,
      workspaceRootAllowed,
      setEditSubmitting,
      onSaved: () => {
        setEditTarget(null);
        editForm.resetFields();
        void refreshUsers();
      },
      t,
    });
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

  const onResetSubmit = (values: ResetValues) => {
    if (!resetTarget) return;
    return submitResetUserPassword({
      resetTarget,
      values,
      setResetSubmitting,
      onDone: () => {
        setResetTarget(null);
        resetForm.resetFields();
      },
      t,
    });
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
    ...batch,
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
    refreshUsers,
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
