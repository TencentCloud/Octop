import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import { authApi } from "@/api/modules/auth";
import { userRolesApi, type UserRole } from "@/api/modules/userRoles";
import { apiErrorMessage } from "@/utils/apiError";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";
import { DEFAULT_EXPERT_TEMPLATE_ID } from "./ExpertTemplatePicker";
import { uploadUserAvatar } from "./ProfileAvatar";
import {
  type BatchAction,
  type BatchResponse,
  type CreateValues,
  type EditValues,
  type PermissionCatalogItem,
  type ResetValues,
  type UserRow,
  policyFieldsFromRole,
  policyPayload,
} from "./userListModel";

export function reportUsersBatchResult(
  body: BatchResponse,
  t: TFunction,
): void {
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
}

export function loadUsersAdminMetadata({
  setCurrentUserId,
  setActorIsAdmin,
  setPermCatalog,
  setUserRoles,
  setLdapEnabled,
  setFsTreeRoots,
  setWorkspaceRootAllowed,
}: {
  setCurrentUserId: (id: number | null) => void;
  setActorIsAdmin: (isAdmin: boolean) => void;
  setPermCatalog: (items: PermissionCatalogItem[]) => void;
  setUserRoles: (roles: UserRole[]) => void;
  setLdapEnabled: (enabled: boolean) => void;
  setFsTreeRoots: (roots: string[]) => void;
  setWorkspaceRootAllowed: (allowed: boolean) => void;
}): void {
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
}

export function buildCreateUserFormDefaults(
  userRoles: UserRole[],
  baselinePermissions: string[],
  workspaceRootAllowed: boolean,
): Partial<CreateValues> {
  const userRole = userRoles.find((role) => role.user_role_id === "user");
  return {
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
  };
}

export function buildEditUserFormValues(
  row: UserRow,
  userRoles: UserRole[],
  workspaceRootAllowed: boolean,
): Partial<EditValues> {
  const matched =
    userRoles.find((role) => role.user_role_id === row.role) ??
    (row.role_name
      ? userRoles.find((role) => role.user_role_name === row.role_name)
      : undefined);
  return {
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
  };
}

export async function runUsersBatchRequest({
  selectedIds,
  action,
  options,
  setBatchSubmitting,
  onSuccess,
  t,
}: {
  selectedIds: number[];
  action: BatchAction;
  options?: {
    token_quota?: number | null;
    token_period?: string | null;
    max_agents?: number | null;
  };
  setBatchSubmitting: (value: boolean) => void;
  onSuccess: () => void;
  t: TFunction;
}): Promise<void> {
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
    reportUsersBatchResult(body, t);
    onSuccess();
  } catch (err) {
    message.error(apiErrorMessage(err, t("adminUsers.batchFailed"), t));
  }
  setBatchSubmitting(false);
}

export async function submitCreateUser({
  values,
  workspaceRootAllowed,
  pendingUserAvatar,
  pendingUserIcon,
  setSubmitting,
  onCreated,
  t,
}: {
  values: CreateValues;
  workspaceRootAllowed: boolean;
  pendingUserAvatar: File | null;
  pendingUserIcon: string | null;
  setSubmitting: (value: boolean) => void;
  onCreated: () => void;
  t: TFunction;
}): Promise<void> {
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
        permissions: values.role === "admin" ? [] : (values.permissions ?? []),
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
        message.error(apiErrorMessage(err, t("experts.avatarUploadFailed"), t));
      }
    } else if (pendingUserIcon) {
      try {
        await request(`/users/${created.id}`, {
          method: "PATCH",
          body: JSON.stringify({ avatar_icon: pendingUserIcon }),
        });
      } catch (err) {
        message.error(apiErrorMessage(err, t("experts.avatarUploadFailed"), t));
      }
    }
    message.success(
      t("adminUsers.createSuccess", { username: values.username }),
    );
    onCreated();
  } catch (err) {
    message.error(apiErrorMessage(err, t("adminUsers.createFailed"), t));
  }
  setSubmitting(false);
}

export async function submitEditUser({
  editTarget,
  values,
  workspaceRootAllowed,
  setEditSubmitting,
  onSaved,
  t,
}: {
  editTarget: UserRow;
  values: EditValues;
  workspaceRootAllowed: boolean;
  setEditSubmitting: (value: boolean) => void;
  onSaved: () => void;
  t: TFunction;
}): Promise<void> {
  setEditSubmitting(true);
  try {
    await request(`/users/${editTarget.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        display_name: values.display_name?.trim() || null,
        email: values.email?.trim() || null,
        role: values.role,
        permissions: values.role === "admin" ? [] : (values.permissions ?? []),
        role_name: values.role_name?.trim() || null,
        ...policyPayload(values, { workspaceRootAllowed }),
      }),
    });
    onSaved();
  } catch (err) {
    message.error(apiErrorMessage(err, t("adminUsers.updateFailed"), t));
  }
  setEditSubmitting(false);
}

export async function submitResetUserPassword({
  resetTarget,
  values,
  setResetSubmitting,
  onDone,
  t,
}: {
  resetTarget: UserRow;
  values: ResetValues;
  setResetSubmitting: (value: boolean) => void;
  onDone: () => void;
  t: TFunction;
}): Promise<void> {
  setResetSubmitting(true);
  try {
    await request(`/users/${resetTarget.id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({ new_password: values.password }),
    });
    message.success(t("adminUsers.resetSuccess"));
    onDone();
  } catch (err) {
    message.error(apiErrorMessage(err, t("adminUsers.resetFailed"), t));
  }
  setResetSubmitting(false);
}
