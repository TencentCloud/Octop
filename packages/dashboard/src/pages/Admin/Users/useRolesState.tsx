import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Form } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  userRolesApi,
  userRoleDescription,
  type UserRole,
  type UserRoleWriteBody,
} from "@/api/modules/userRoles";
import { request } from "@/api/request";
import { apiErrorMessage } from "@/utils/apiError";
import { useCardTableView } from "@/hooks/useCardTableView";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";
import {
  GROUP_MEMBER_AVATAR_CLASS,
  GROUP_MEMBER_MORE_CLASS,
  GROUP_MEMBER_STACK_CLASS,
  USER_CELL_MUTED_CLASS,
} from "./userStyles";
import { ProfileAvatar } from "./ProfileAvatar";
import {
  rolePoliciesFromForm,
  type PermissionCatalogItem,
  type PolicyFormValues,
} from "./UsersListPanel";

export interface RoleFormValues extends PolicyFormValues {
  name: string;
  user_role_id?: string;
  description?: string;
  permissions?: string[];
}

export interface RoleAccount {
  id: number;
  role: string;
  username: string;
  display_name: string | null;
  avatar_url?: string | null;
  avatar_icon?: string | null;
}

export const ROLE_ID_MAX = 64;

export function normalizePermissionSet(
  permissions: string[] | undefined,
): string[] {
  return Array.from(new Set(permissions ?? [])).sort();
}

export function normalizePolicyEntries(
  policies: { name: string; value: string }[],
): string[] {
  return policies
    .map((item) => {
      const value =
        item.name === "allowed_backend_types"
          ? item.value
              .split(",")
              .map((part) => part.trim())
              .filter(Boolean)
              .sort()
              .join(",")
          : item.value.trim();
      return `${item.name}=${value}`;
    })
    .sort();
}

export function sameStringList(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
}

export function buildRolePatchPayload(
  values: RoleFormValues,
  initialValues: RoleFormValues,
  options: { workspaceRootAllowed: boolean },
): Partial<UserRoleWriteBody> {
  const descriptionRaw = values.description?.trim() || "";
  const description = descriptionRaw ? descriptionRaw.slice(0, 500) : null;
  const patch: Partial<UserRoleWriteBody> = {
    user_role_name: values.name.trim(),
    description,
  };
  const nextPermissions = values.permissions ?? [];
  if (
    !sameStringList(
      normalizePermissionSet(initialValues.permissions),
      normalizePermissionSet(nextPermissions),
    )
  ) {
    patch.permissions = nextPermissions;
  }
  const initialPolicies = rolePoliciesFromForm(initialValues, options);
  const nextPolicies = rolePoliciesFromForm(values, options);
  if (
    !sameStringList(
      normalizePolicyEntries(initialPolicies),
      normalizePolicyEntries(nextPolicies),
    )
  ) {
    patch.policies = nextPolicies;
  }
  return patch;
}

export function isValidRoleId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= ROLE_ID_MAX &&
    /^[A-Za-z_]+$/.test(value) &&
    !value.startsWith("_") &&
    !value.endsWith("_")
  );
}

export function RoleMemberFaces({
  ids,
  usersById,
}: {
  ids: number[];
  usersById: Map<number, RoleAccount>;
}) {
  const { t } = useTranslation();
  const shown = ids.slice(0, 4);
  const extra = ids.length - shown.length;
  if (shown.length === 0) {
    return <span className={USER_CELL_MUTED_CLASS}>—</span>;
  }
  return (
    <span className={GROUP_MEMBER_STACK_CLASS}>
      {shown.map((id) => {
        const user = usersById.get(id);
        return (
          <ProfileAvatar
            key={id}
            url={user?.avatar_url}
            icon={user?.avatar_icon}
            kind="user"
            className={GROUP_MEMBER_AVATAR_CLASS}
          />
        );
      })}
      {extra > 0 ? (
        <span className={GROUP_MEMBER_MORE_CLASS}>
          {t("adminUsers.roleMemberMore", { count: extra })}
        </span>
      ) : null}
    </span>
  );
}

export function useRolesState() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<UserRole[]>([]);
  const [users, setUsers] = useState<RoleAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [permCatalog, setPermCatalog] = useState<PermissionCatalogItem[]>([]);
  const [fsTreeRoots, setFsTreeRoots] = useState<string[]>([HOST_FS_ROOT]);
  const [workspaceRootAllowed, setWorkspaceRootAllowed] = useState(true);
  const [editor, setEditor] = useState<UserRole | "new" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<RoleFormValues>();
  const [pendingAvatar, setPendingAvatar] = useState<File | null>(null);
  const [pendingIcon, setPendingIcon] = useState<string | null>(null);
  const { viewMode, setViewMode, showCardView } = useCardTableView("table");

  const baselinePermissions = useMemo(
    () =>
      permCatalog
        .filter(
          (item) => item.category === "settings" || item.category === "nav",
        )
        .map((item) => item.key),
    [permCatalog],
  );

  const usersById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );

  const membersByRole = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const user of users) {
      const roleId = user.role?.trim();
      if (!roleId) continue;
      const list = map.get(roleId);
      if (list) list.push(user.id);
      else map.set(roleId, [user.id]);
    }
    return map;
  }, [users]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [roles, accounts] = await Promise.all([
        userRolesApi.list(),
        request<RoleAccount[]>("/users"),
      ]);
      setRows(roles);
      setUsers(accounts);
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.roleLoadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refresh();
    request<PermissionCatalogItem[]>("/users/permissions")
      .then(setPermCatalog)
      .catch(() => setPermCatalog([]));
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
  }, [refresh]);

  const descriptionForForm = useCallback(
    (row: UserRole) => {
      const stored = row.description?.trim();
      if (stored) return stored;
      if (row.user_role_id === "admin" || row.user_role_id === "user") {
        return userRoleDescription(row, t);
      }
      return "";
    },
    [t],
  );

  const openCreate = () => {
    setPendingAvatar(null);
    setPendingIcon(null);
    setEditor("new");
  };

  const openEdit = (row: UserRole) => {
    setPendingAvatar(null);
    setPendingIcon(null);
    setEditor(row);
  };

  const formInitialValues: RoleFormValues =
    !editor || editor === "new"
      ? {
          name: "",
          user_role_id: "",
          description: "",
          permissions: [...baselinePermissions],
          limit_workspace_root: false,
          limit_token_quota: false,
          token_period: "lifetime",
          limit_max_agents: false,
          limit_allowed_backend_types: false,
          default_backend_type: undefined,
        }
      : {
          name: editor.user_role_name,
          description: descriptionForForm(editor),
          permissions:
            editor.system_role === "admin" ? [] : [...editor.permissions],
          limit_workspace_root: workspaceRootAllowed
            ? Boolean(editor.workspace_root_dir)
            : false,
          workspace_root_dir: workspaceRootAllowed
            ? (editor.workspace_root_dir ?? undefined)
            : undefined,
          limit_token_quota: editor.token_quota != null,
          token_quota: editor.token_quota ?? undefined,
          token_period:
            editor.token_period === "daily" || editor.token_period === "monthly"
              ? editor.token_period
              : "lifetime",
          limit_max_agents: editor.max_agents != null,
          max_agents: editor.max_agents ?? undefined,
          limit_allowed_backend_types:
            (editor.allowed_backend_types?.length ?? 0) > 0,
          allowed_backend_types: editor.allowed_backend_types?.length
            ? [...editor.allowed_backend_types]
            : undefined,
          default_backend_type: editor.default_backend_type ?? undefined,
        };
  const formKey =
    editor === "new" ? "new" : editor ? editor.user_role_id : "closed";
  const editorRef = useRef(editor);
  const formValuesRef = useRef(formInitialValues);
  editorRef.current = editor;
  formValuesRef.current = formInitialValues;

  useLayoutEffect(() => {
    const current = editorRef.current;
    if (!current) return;
    form.setFieldsValue(formValuesRef.current);
  }, [form, formKey]);

  const closeEditor = () => {
    setEditor(null);
    form.resetFields();
  };

  const onSubmit = async (values: RoleFormValues) => {
    const editing = editor !== "new" ? editor : null;
    setSubmitting(true);
    try {
      const descriptionRaw = values.description?.trim() || "";
      const description = descriptionRaw ? descriptionRaw.slice(0, 500) : null;
      if (editing?.immutable) {
        await userRolesApi.update(editing.user_role_id, {
          user_role_name: values.name.trim(),
          description,
        });
        message.success(t("adminUsers.roleUpdateSuccess"));
      } else if (editing) {
        await userRolesApi.update(
          editing.user_role_id,
          buildRolePatchPayload(values, formInitialValues, {
            workspaceRootAllowed,
          }),
        );
        message.success(t("adminUsers.roleUpdateSuccess"));
      } else {
        const created = await userRolesApi.create({
          user_role_id: values.user_role_id?.trim(),
          user_role_name: values.name.trim(),
          description,
          permissions: values.permissions ?? [],
          policies: rolePoliciesFromForm(values, { workspaceRootAllowed }),
        });
        if (pendingAvatar) {
          await userRolesApi.uploadAvatar(created.user_role_id, pendingAvatar);
        } else if (pendingIcon) {
          await userRolesApi.update(created.user_role_id, {
            avatar_icon: pendingIcon,
          });
        }
        message.success(
          t("adminUsers.roleCreateSuccess", { name: values.name.trim() }),
        );
      }
      setPendingAvatar(null);
      setPendingIcon(null);
      closeEditor();
      void refresh();
    } catch (err) {
      message.error(
        apiErrorMessage(
          err,
          editing
            ? t("adminUsers.roleUpdateFailed")
            : t("adminUsers.roleCreateFailed"),
          t,
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const onDelete = async (row: UserRole) => {
    try {
      await userRolesApi.remove(row.user_role_id);
      message.success(t("adminUsers.roleDeleteSuccess"));
      void refresh();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.roleDeleteFailed"), t));
    }
  };

  const editing = editor !== "new" ? editor : null;
  const locked = Boolean(editing?.immutable);

  return {
    t,
    rows,
    setRows,
    users,
    setUsers,
    loading,
    setLoading,
    permCatalog,
    setPermCatalog,
    fsTreeRoots,
    setFsTreeRoots,
    workspaceRootAllowed,
    setWorkspaceRootAllowed,
    editor,
    setEditor,
    submitting,
    setSubmitting,
    form,
    pendingAvatar,
    setPendingAvatar,
    pendingIcon,
    setPendingIcon,
    viewMode,
    setViewMode,
    showCardView,
    baselinePermissions,
    usersById,
    membersByRole,
    refresh,
    descriptionForForm,
    openCreate,
    openEdit,
    formInitialValues,
    formKey,
    editorRef,
    formValuesRef,
    closeEditor,
    onSubmit,
    onDelete,
    editing,
    locked,
  };
}

export type RolesState = ReturnType<typeof useRolesState>;
