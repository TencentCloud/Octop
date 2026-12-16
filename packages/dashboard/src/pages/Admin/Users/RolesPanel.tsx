import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Empty,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from "@/ui";
import {
  IdCard,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { ResizableTable } from "@/components/ResizableTable";
import { TextAssistBar } from "@/components/TextAssistBar";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { message } from "@/utils/message";
import {
  userRolesApi,
  userRoleDescription,
  userRoleLabel,
  type UserRole,
  type UserRoleWriteBody,
} from "../../../api/modules/userRoles";
import { request } from "../../../api/request";
import { apiErrorMessage } from "../../../utils/apiError";
import { useCardTableView } from "../../../hooks/useCardTableView";
import { fetchFilesystemDefaults } from "../../Experts/components/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";
import {
  CARD_BODY_ROW_CLASS,
  CARD_BODY_SECTION_CLASS,
  CREATE_USER_PERM_ITEM_CLASS,
  GROUP_MEMBER_AVATAR_CLASS,
  GROUP_MEMBER_MORE_CLASS,
  GROUP_MEMBER_STACK_CLASS,
  PAGE_TOP_CLASS,
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
  PERM_ADMIN_HINT_CLASS,
  PERM_SECTION_HINT_CLASS,
  ROLE_CARD_AVATAR_CLASS,
  ROLE_CARD_LOADING_CLASS,
  ROLE_ID_FIELD_CLASS,
  ROLE_ID_META_CLASS,
  ROLE_LEGEND_CLASS,
  ROLE_LEGEND_LABEL_CLASS,
  ROLE_LEGEND_TEXT_CLASS,
  ROLE_TOOLBAR_CLASS,
  ROLE_VIEW_MODE_LABEL_CLASS,
  TEXT_ASSIST_FIELD_CLASS,
  USER_CARD_ICON_BTN_CLASS,
  USER_CARD_ICON_BTN_DANGER_CLASS,
  USER_CELL_CLASS,
  USER_CELL_MUTED_CLASS,
  USER_CELL_NAME_CLASS,
  USER_CELL_TEXT_CLASS,
} from "./userStyles";
import { ProfileAvatar, ProfileAvatarPicker } from "./ProfileAvatar";
import {
  PermissionCheckboxPicker,
  ResourcePolicyFields,
  rolePoliciesFromForm,
  type PermissionCatalogItem,
  type PolicyFormValues,
} from "./UsersListPanel";

interface RoleFormValues extends PolicyFormValues {
  name: string;
  user_role_id?: string;
  description?: string;
  permissions?: string[];
}

interface RoleAccount {
  id: number;
  role: string;
  username: string;
  display_name: string | null;
  avatar_url?: string | null;
  avatar_icon?: string | null;
}

const ROLE_ID_MAX = 64;

function normalizePermissionSet(permissions: string[] | undefined): string[] {
  return Array.from(new Set(permissions ?? [])).sort();
}

function normalizePolicyEntries(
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

function sameStringList(left: string[], right: string[]): boolean {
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

function isValidRoleId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= ROLE_ID_MAX &&
    /^[A-Za-z_]+$/.test(value) &&
    !value.startsWith("_") &&
    !value.endsWith("_")
  );
}

function RoleMemberFaces({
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

export default function RolesPanel() {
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
            ? editor.workspace_root_dir ?? undefined
            : undefined,
          limit_token_quota: editor.token_quota != null,
          token_quota: editor.token_quota ?? undefined,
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

  return (
    <div className={PANEL_SHELL_CLASS}>
      <div className={PAGE_TOP_CLASS}>
        <div className={ROLE_LEGEND_CLASS} role="note">
          <span className={ROLE_LEGEND_LABEL_CLASS}>
            {t("adminUsers.tabRoles")}
          </span>
          <p className={ROLE_LEGEND_TEXT_CLASS}>
            {t("adminUsers.roleTemplateHint")}
          </p>
        </div>
        <div className={ROLE_TOOLBAR_CLASS}>
          <Segmented
            size="small"
            value={viewMode}
            onChange={(value) => setViewMode(value as "table" | "card")}
            options={[
              {
                value: "card",
                label: (
                  <span className={ROLE_VIEW_MODE_LABEL_CLASS}>
                    <LayoutGrid size={14} />
                    {t("adminUsers.viewCard")}
                  </span>
                ),
              },
              {
                value: "table",
                label: (
                  <span className={ROLE_VIEW_MODE_LABEL_CLASS}>
                    <List size={14} />
                    {t("adminUsers.viewTable")}
                  </span>
                ),
              },
            ]}
          />
          <Button icon={<RefreshCw size={14} />} onClick={() => void refresh()}>
            {t("common.refresh")}
          </Button>
          <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
            {t("adminUsers.roleCreate")}
          </Button>
        </div>
      </div>

      <div className={PANEL_BODY_CLASS}>
        {showCardView ? (
          loading && rows.length === 0 ? (
            <div className={ROLE_CARD_LOADING_CLASS}>
              <Spin />
            </div>
          ) : rows.length === 0 ? (
            <Empty description={t("adminUsers.roleEmpty")} />
          ) : (
            <OctopCardGrid>
              {rows.map((row) => {
                const limited =
                  Boolean(row.workspace_root_dir) ||
                  row.token_quota != null ||
                  row.max_agents != null ||
                  (row.allowed_backend_types?.length ?? 0) > 0;
                const memberCount =
                  membersByRole.get(row.user_role_id)?.length ?? 0;
                const footNote = [
                  t("adminUsers.roleMemberCount", { count: memberCount }),
                  row.system_role === "admin"
                    ? t("adminUsers.permAll")
                    : t("adminUsers.permCount", {
                        count: row.permissions.length,
                      }),
                  limited
                    ? t("adminUsers.rolePolicyLimited")
                    : t("adminUsers.rolePolicyUnlimited"),
                ].join(" · ");
                return (
                  <OctopCard key={row.user_role_id}>
                    <OctopCardHeader>
                      <OctopCardIcon>
                        <ProfileAvatar
                          url={row.avatar_url}
                          icon={row.avatar_icon}
                          kind="role"
                          className={ROLE_CARD_AVATAR_CLASS}
                        />
                      </OctopCardIcon>
                      <OctopCardTitleBlock>
                        <OctopCardNameRow>
                          <OctopCardName>{userRoleLabel(row, t)}</OctopCardName>
                          {!row.deletable ? (
                            <OctopCardFlag>
                              {t("adminUsers.roleBuiltin")}
                            </OctopCardFlag>
                          ) : null}
                        </OctopCardNameRow>
                        <OctopCardId
                          value={row.user_role_id}
                          label={t("skills.idLabel")}
                          copyTitle={t("skills.copyId")}
                        />
                      </OctopCardTitleBlock>
                    </OctopCardHeader>
                    <OctopCardDesc compact title={userRoleDescription(row, t)}>
                      {userRoleDescription(row, t)}
                    </OctopCardDesc>
                    <div className={CARD_BODY_SECTION_CLASS}>
                      <div className={CARD_BODY_ROW_CLASS}>
                        <RoleMemberFaces
                          ids={membersByRole.get(row.user_role_id) ?? []}
                          usersById={usersById}
                        />
                      </div>
                    </div>
                    <OctopCardFooter>
                      <OctopCardFooterStart>
                        <OctopCardHint title={footNote}>
                          {footNote}
                        </OctopCardHint>
                      </OctopCardFooterStart>
                      <OctopCardFooterRight>
                        <Tooltip title={t("common.edit")} mouseEnterDelay={0.5}>
                          <OctopCardIconBtn
                            onClick={() => openEdit(row)}
                            aria-label={t("common.edit")}
                          >
                            <Pencil size={14} />
                          </OctopCardIconBtn>
                        </Tooltip>
                        <Popconfirm
                          title={t("adminUsers.roleDeleteConfirm", {
                            name: userRoleLabel(row, t),
                          })}
                          onConfirm={() => void onDelete(row)}
                          disabled={!row.deletable}
                        >
                          <Tooltip
                            title={t("common.delete")}
                            mouseEnterDelay={0.5}
                          >
                            <OctopCardIconBtn
                              danger
                              disabled={!row.deletable}
                              aria-label={t("common.delete")}
                            >
                              <Trash2 size={14} />
                            </OctopCardIconBtn>
                          </Tooltip>
                        </Popconfirm>
                      </OctopCardFooterRight>
                    </OctopCardFooter>
                  </OctopCard>
                );
              })}
            </OctopCardGrid>
          )
        ) : (
          <ResizableTable
            storageKey="admin-user-roles"
            rowKey="user_role_id"
            size="middle"
            scroll={{ x: "max-content" }}
            loading={loading}
            dataSource={rows}
            pagination={false}
            locale={{
              emptyText: <Empty description={t("adminUsers.roleEmpty")} />,
            }}
            columns={[
              {
                title: t("adminUsers.roleColName"),
                dataIndex: "user_role_name",
                width: 260,
                render: (_name: string, row) => (
                  <div className={USER_CELL_CLASS}>
                    <ProfileAvatar
                      url={row.avatar_url}
                      icon={row.avatar_icon}
                      kind="role"
                      className="inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] bg-transparent text-muted-foreground [&_img]:size-full [&_img]:object-cover [&_svg]:size-[22px]"
                    />
                    <span className={USER_CELL_TEXT_CLASS}>
                      <span
                        className={ROLE_ID_META_CLASS}
                        title={row.user_role_id}
                      >
                        {row.user_role_id}
                      </span>
                      <span className={USER_CELL_NAME_CLASS}>
                        {userRoleLabel(row, t)}
                        {!row.deletable ? (
                          <Tag>{t("adminUsers.roleBuiltin")}</Tag>
                        ) : null}
                      </span>
                    </span>
                  </div>
                ),
              },
              {
                title: t("adminUsers.roleDescription"),
                dataIndex: "description",
                ellipsis: true,
                render: (_description: string | null, row) =>
                  userRoleDescription(row, t),
              },
              {
                title: t("adminUsers.roleMembers"),
                width: 200,
                render: (_, row) => {
                  const ids = membersByRole.get(row.user_role_id) ?? [];
                  return (
                    <Space size={8}>
                      <RoleMemberFaces ids={ids} usersById={usersById} />
                      <span className={USER_CELL_MUTED_CLASS}>
                        {t("adminUsers.roleMemberCount", { count: ids.length })}
                      </span>
                    </Space>
                  );
                },
              },
              {
                title: t("adminUsers.colPermissions"),
                width: 160,
                render: (_, row) =>
                  row.system_role === "admin"
                    ? t("adminUsers.permAll")
                    : t("adminUsers.permCount", {
                        count: row.permissions.length,
                      }),
              },
              {
                title: t("adminUsers.roleColPolicy"),
                width: 140,
                render: (_, row) => {
                  const limited =
                    Boolean(row.workspace_root_dir) ||
                    row.token_quota != null ||
                    row.max_agents != null ||
                    (row.allowed_backend_types?.length ?? 0) > 0;
                  return limited
                    ? t("adminUsers.rolePolicyLimited")
                    : t("adminUsers.rolePolicyUnlimited");
                },
              },
              {
                title: t("adminUsers.colActions"),
                width: 100,
                render: (_, row) => (
                  <Space size={4}>
                    <Tooltip title={t("common.edit")}>
                      <button
                        type="button"
                        className={USER_CARD_ICON_BTN_CLASS}
                        onClick={() => openEdit(row)}
                        aria-label={t("common.edit")}
                      >
                        <Pencil size={14} />
                      </button>
                    </Tooltip>
                    <Popconfirm
                      title={t("adminUsers.roleDeleteConfirm", {
                        name: userRoleLabel(row, t),
                      })}
                      onConfirm={() => void onDelete(row)}
                      disabled={!row.deletable}
                    >
                      <Tooltip
                        title={
                          row.deletable
                            ? t("common.delete")
                            : t("adminUsers.roleDeleteBuiltin")
                        }
                      >
                        <button
                          type="button"
                          className={cn(
                            USER_CARD_ICON_BTN_CLASS,
                            USER_CARD_ICON_BTN_DANGER_CLASS,
                          )}
                          disabled={!row.deletable}
                          aria-label={t("common.delete")}
                        >
                          <Trash2 size={14} />
                        </button>
                      </Tooltip>
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </div>

      <Sheet
        open={editor !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeEditor();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{
            width: Math.min(
              520,
              typeof window !== "undefined" ? window.innerWidth - 24 : 520,
            ),
            maxWidth: "100vw",
          }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {editing
                ? t("adminUsers.roleEditTitle", {
                    name: userRoleLabel(editing, t),
                  })
                : t("adminUsers.roleCreateTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form<RoleFormValues>
              form={form}
              initialValues={{
                ...formInitialValues,
                permissions: formInitialValues.permissions
                  ? [...formInitialValues.permissions]
                  : undefined,
              }}
              layout="vertical"
              requiredMark={false}
              onFinish={(values) => void onSubmit(values)}
            >
              <ProfileAvatarPicker
                kind="role"
                avatarUrl={editing?.avatar_url}
                icon={editing ? editing.avatar_icon : pendingIcon}
                onSelectIcon={async (icon) => {
                  if (!editing) {
                    setPendingIcon(icon);
                    setPendingAvatar(null);
                    return;
                  }
                  try {
                    const updated = await userRolesApi.update(
                      editing.user_role_id,
                      {
                        avatar_icon: icon,
                      },
                    );
                    setEditor({
                      ...editing,
                      avatar_url: updated.avatar_url,
                      avatar_icon: updated.avatar_icon,
                    });
                    void refresh();
                  } catch (err) {
                    message.error(
                      apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                    );
                    throw err;
                  }
                }}
                onPick={async (file) => {
                  if (!editing) {
                    setPendingAvatar(file);
                    return;
                  }
                  try {
                    const result = await userRolesApi.uploadAvatar(
                      editing.user_role_id,
                      file,
                    );
                    setEditor({ ...editing, avatar_url: result.avatar_url });
                    void refresh();
                  } catch (err) {
                    message.error(
                      apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                    );
                    throw err;
                  }
                }}
                onRemove={
                  editing
                    ? async () => {
                        try {
                          await userRolesApi.deleteAvatar(editing.user_role_id);
                          setEditor({ ...editing, avatar_url: null });
                          void refresh();
                        } catch (err) {
                          message.error(
                            apiErrorMessage(
                              err,
                              t("experts.avatarRemoveFailed"),
                              t,
                            ),
                          );
                          throw err;
                        }
                      }
                    : () => setPendingAvatar(null)
                }
              />
              {editing ? (
                <Form.Item label={t("adminUsers.roleColId")}>
                  <Typography.Text
                    code
                    copyable={{ text: editing.user_role_id }}
                    className={ROLE_ID_FIELD_CLASS}
                  >
                    {editing.user_role_id}
                  </Typography.Text>
                </Form.Item>
              ) : (
                <Form.Item
                  label={t("adminUsers.roleColId")}
                  name="user_role_id"
                  extra={t("adminUsers.roleIdHint")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("adminUsers.roleIdRequired"),
                    },
                    {
                      validator: (_, value: string | undefined) => {
                        const roleId = value?.trim() ?? "";
                        if (!roleId || isValidRoleId(roleId)) {
                          return Promise.resolve();
                        }
                        return Promise.reject(
                          new Error(t("adminUsers.roleIdInvalid")),
                        );
                      },
                    },
                  ]}
                >
                  <Input
                    maxLength={ROLE_ID_MAX}
                    placeholder={t("adminUsers.roleIdPlaceholder")}
                  />
                </Form.Item>
              )}
              <Form.Item
                label={t("adminUsers.roleColName")}
                name="name"
                rules={[
                  { required: true, message: t("adminUsers.roleNameRequired") },
                ]}
              >
                <Input maxLength={64} autoFocus prefix={<IdCard size={16} />} />
              </Form.Item>
              <Form.Item
                label={t("adminUsers.roleDescription")}
                name="description"
                className={TEXT_ASSIST_FIELD_CLASS}
              >
                <Input.TextArea
                  rows={3}
                  placeholder={t("adminUsers.roleDescriptionPlaceholder")}
                />
              </Form.Item>
              <TextAssistBar
                kind="user_role.description"
                getName={() => String(form.getFieldValue("name") ?? "")}
                getText={() => String(form.getFieldValue("description") ?? "")}
                onApply={(text) =>
                  form.setFieldsValue({ description: text.slice(0, 500) })
                }
              />
              {locked ? (
                <div className={PERM_ADMIN_HINT_CLASS}>
                  <span>{t("adminUsers.roleAdminLocked")}</span>
                </div>
              ) : (
                <>
                  <div
                    className={cn(
                      PERM_ADMIN_HINT_CLASS,
                      PERM_SECTION_HINT_CLASS,
                    )}
                  >
                    <span>{t("adminUsers.roleCustomHint")}</span>
                  </div>
                  <Form.Item
                    label={t("adminUsers.colPermissions")}
                    name="permissions"
                    className={CREATE_USER_PERM_ITEM_CLASS}
                  >
                    <PermissionCheckboxPicker catalog={permCatalog} />
                  </Form.Item>
                  <ResourcePolicyFields
                    fsTreeRoots={fsTreeRoots}
                    workspaceRootAllowed={workspaceRootAllowed}
                  />
                </>
              )}
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeEditor}>{t("common.cancel")}</Button>
            <Button
              type="primary"
              loading={submitting}
              onClick={() => form.submit()}
            >
              {editing ? t("common.save") : t("common.create")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
