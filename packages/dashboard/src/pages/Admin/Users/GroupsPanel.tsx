import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Empty,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tooltip,
  Typography,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import {
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { ResizableTable } from "@/components/ResizableTable";
import { TextAssistBar } from "@/components/TextAssistBar";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import { userGroupsApi, type UserGroup } from "@/api/modules/userGroups";
import { useCardTableView } from "@/hooks/useCardTableView";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { apiErrorMessage } from "@/utils/apiError";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { ProfileAvatar, ProfileAvatarPicker } from "./ProfileAvatar";
import {
  CARD_BODY_ROW_CLASS,
  CARD_BODY_SECTION_CLASS,
  PAGE_TOP_CLASS,
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
  ROLE_CARD_AVATAR_CLASS,
  ROLE_CARD_LOADING_CLASS,
  ROLE_ID_FIELD_CLASS,
  ROLE_ID_META_CLASS,
  ROLE_LEGEND_CLASS,
  ROLE_LEGEND_LABEL_CLASS,
  ROLE_LEGEND_TEXT_CLASS,
  ROLE_SELECT_ICON_CLASS,
  ROLE_SELECT_NAME_CLASS,
  ROLE_SELECT_OPTION_CLASS,
  ROLE_TOOLBAR_CLASS,
  ROLE_VIEW_MODE_LABEL_CLASS,
  TEXT_ASSIST_FIELD_CLASS,
  USER_CELL_AVATAR_CLASS,
  USER_CELL_CLASS,
  USER_CELL_MUTED_CLASS,
  USER_CELL_NAME_CLASS,
  USER_CELL_TEXT_CLASS,
  USER_SEARCH_CLASS,
  USER_SEARCH_ROW_CLASS,
} from "./userStyles";

import {
  AccessDetail,
  AccessSummary,
  GROUP_ID_RE,
  MemberFaces,
  accessTags,
  accountLabel,
  type Account,
  type GroupFormValues,
} from "./groupAccess";

export default function GroupsPanel() {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const { viewMode, setViewMode, showCardView } = useCardTableView("table");
  const [rows, setRows] = useState<UserGroup[]>([]);
  const [users, setUsers] = useState<Account[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<UserGroup | null>(null);
  const [pendingIcon, setPendingIcon] = useState<string | null>(null);
  const [pendingAvatar, setPendingAvatar] = useState<File | null>(null);
  const [form] = Form.useForm<GroupFormValues>();

  const usersById = useMemo(
    () => new Map(users.map((user) => [user.id, user])),
    [users],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [groups, accounts] = await Promise.all([
        userGroupsApi.list(),
        request<Account[]>("/users"),
      ]);
      setRows(groups);
      setUsers(accounts);
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminUsers.groupLoadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => {
      const memberText = (row.member_ids ?? [])
        .map((id) => {
          const user = usersById.get(id);
          return user ? accountLabel(user) : "";
        })
        .join(" ");
      const accessText = accessTags(row.access)
        .map((item) => item.label)
        .join(" ");
      return [
        row.user_group_id,
        row.name,
        row.description ?? "",
        memberText,
        accessText,
      ]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [query, rows, t, usersById]);

  const openCreate = () => {
    setEditing(null);
    setPendingIcon(null);
    setPendingAvatar(null);
    form.setFieldsValue({
      name: "",
      user_group_id: "",
      description: "",
      enabled: true,
      user_ids: [],
    });
    setOpen(true);
  };

  const openEdit = async (row: UserGroup) => {
    setEditing(row);
    setPendingIcon(null);
    setPendingAvatar(null);
    form.setFieldsValue({
      name: row.name,
      user_group_id: row.user_group_id,
      description: row.description ?? "",
      enabled: row.enabled !== false,
      user_ids: row.member_ids ?? [],
    });
    setOpen(true);
    try {
      const members = await userGroupsApi.members(row.user_group_id);
      form.setFieldValue("user_ids", members.user_ids);
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminUsers.groupLoadFailed"), t));
    }
  };

  const setEnabled = async (row: UserGroup, enabled: boolean) => {
    try {
      await userGroupsApi.update(row.user_group_id, { enabled });
      setRows((current) =>
        current.map((item) =>
          item.user_group_id === row.user_group_id
            ? { ...item, enabled }
            : item,
        ),
      );
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminUsers.groupSaveFailed"), t));
    }
  };

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const description = values.description?.trim() || "";
      const body = {
        name: values.name.trim(),
        description: description ? description.slice(0, 500) : null,
        enabled: values.enabled !== false,
      };
      const customId = values.user_group_id?.trim() || undefined;
      const saved = editing
        ? await userGroupsApi.update(editing.user_group_id, body)
        : await userGroupsApi.create({
            ...body,
            user_group_id: customId,
            avatar_icon: pendingAvatar ? null : pendingIcon,
          });
      if (!editing && pendingAvatar) {
        await userGroupsApi.uploadAvatar(saved.user_group_id, pendingAvatar);
      }
      await userGroupsApi.replaceMembers(
        saved.user_group_id,
        values.user_ids ?? [],
      );
      setOpen(false);
      message.success(
        t(editing ? "adminUsers.groupUpdated" : "adminUsers.groupCreated"),
      );
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminUsers.groupSaveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row: UserGroup) => {
    try {
      await userGroupsApi.remove(row.user_group_id);
      message.success(t("adminUsers.groupDeleted"));
      await load();
    } catch (error) {
      message.error(apiErrorMessage(error, t("adminUsers.groupSaveFailed"), t));
    }
  };

  const emptyText = query.trim()
    ? t("adminUsers.groupNoMatch")
    : t("adminUsers.groupEmpty");

  return (
    <div className={PANEL_SHELL_CLASS}>
      <div className={PAGE_TOP_CLASS}>
        <div className={ROLE_LEGEND_CLASS} role="note">
          <span className={ROLE_LEGEND_LABEL_CLASS}>
            {t("adminUsers.tabGroups")}
          </span>
          <div className="col-start-2 flex min-w-0 flex-col gap-0.5 max-[560px]:col-start-1">
            <p className={ROLE_LEGEND_TEXT_CLASS}>
              {t("adminUsers.groupHint")}
            </p>
          </div>
        </div>
        <div className={ROLE_TOOLBAR_CLASS}>
          <div className={USER_SEARCH_ROW_CLASS}>
            <Input
              allowClear
              prefix={<Search size={14} />}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("adminUsers.groupSearchPlaceholder")}
              className={USER_SEARCH_CLASS}
            />
          </div>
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
          <Button icon={<RefreshCw size={14} />} onClick={() => void load()}>
            {t("common.refresh")}
          </Button>
          <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
            {t("adminUsers.groupCreate")}
          </Button>
        </div>
      </div>

      <div className={PANEL_BODY_CLASS}>
        {showCardView ? (
          loading && rows.length === 0 ? (
            <div className={ROLE_CARD_LOADING_CLASS}>
              <Spin />
            </div>
          ) : filtered.length === 0 ? (
            <Empty description={emptyText} />
          ) : (
            <OctopCardGrid>
              {filtered.map((row) => {
                const enabled = row.enabled !== false;
                const footNote = [
                  t("adminUsers.groupMemberCount", {
                    count: row.member_count,
                  }),
                  formatServerDateTime(row.created_at, timeZone),
                ].join(" · ");
                return (
                  <OctopCard
                    key={row.user_group_id}
                    className={
                      row.enabled === false ? "opacity-[0.72]" : undefined
                    }
                  >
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
                          <OctopCardName>{row.name}</OctopCardName>
                          <OctopCardState
                            tone={enabled ? "success" : "neutral"}
                          >
                            {enabled
                              ? t("adminUsers.statusEnabled")
                              : t("adminUsers.statusDisabled")}
                          </OctopCardState>
                        </OctopCardNameRow>
                        <OctopCardId
                          value={row.user_group_id}
                          label={t("skills.idLabel")}
                          copyTitle={t("skills.copyId")}
                        />
                      </OctopCardTitleBlock>
                      <OctopCardHeaderActions>
                        <Switch
                          size="small"
                          checked={enabled}
                          onChange={(checked) => void setEnabled(row, checked)}
                        />
                      </OctopCardHeaderActions>
                    </OctopCardHeader>
                    <OctopCardDesc
                      compact
                      title={row.description?.trim() || undefined}
                    >
                      {row.description?.trim() || "—"}
                    </OctopCardDesc>
                    <div className={CARD_BODY_SECTION_CLASS}>
                      <AccessSummary access={row.access} />
                      <div className={CARD_BODY_ROW_CLASS}>
                        <MemberFaces
                          ids={row.member_ids ?? []}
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
                            onClick={() => void openEdit(row)}
                            aria-label={t("common.edit")}
                          >
                            <Pencil size={14} />
                          </OctopCardIconBtn>
                        </Tooltip>
                        <Popconfirm
                          title={t("adminUsers.groupDeleteConfirm", {
                            name: row.name,
                          })}
                          onConfirm={() => void remove(row)}
                        >
                          <Tooltip
                            title={t("common.delete")}
                            mouseEnterDelay={0.5}
                          >
                            <OctopCardIconBtn
                              danger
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
            storageKey="admin-user-groups"
            rowKey="user_group_id"
            size="middle"
            scroll={{ x: "max-content" }}
            loading={loading}
            dataSource={filtered}
            pagination={false}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={emptyText}
                />
              ),
            }}
            columns={[
              {
                title: t("adminUsers.groupName"),
                dataIndex: "name",
                width: 240,
                render: (_name: string, row: UserGroup) => (
                  <div className={USER_CELL_CLASS}>
                    <ProfileAvatar
                      url={row.avatar_url}
                      icon={row.avatar_icon}
                      kind="role"
                      className={USER_CELL_AVATAR_CLASS}
                    />
                    <span className={USER_CELL_TEXT_CLASS}>
                      <span
                        className={ROLE_ID_META_CLASS}
                        title={row.user_group_id}
                      >
                        {row.user_group_id}
                      </span>
                      <span className={USER_CELL_NAME_CLASS}>{row.name}</span>
                    </span>
                  </div>
                ),
              },
              {
                title: t("adminUsers.groupDescription"),
                dataIndex: "description",
                ellipsis: true,
                render: (value: string | null) => (
                  <span
                    className={USER_CELL_MUTED_CLASS}
                    title={value?.trim() || undefined}
                  >
                    {value?.trim() || "—"}
                  </span>
                ),
              },
              {
                title: t("adminUsers.groupAccessTitle"),
                width: 260,
                render: (_value: unknown, row: UserGroup) => (
                  <AccessSummary access={row.access} />
                ),
              },
              {
                title: t("adminUsers.groupMembers"),
                width: 220,
                render: (_value: unknown, row: UserGroup) => (
                  <Space size={8}>
                    <MemberFaces
                      ids={row.member_ids ?? []}
                      usersById={usersById}
                    />
                    <span className={USER_CELL_MUTED_CLASS}>
                      {t("adminUsers.groupMemberCount", {
                        count: row.member_count,
                      })}
                    </span>
                  </Space>
                ),
              },
              {
                title: t("adminUsers.groupEnabled"),
                width: 110,
                render: (_value: unknown, row: UserGroup) => (
                  <Switch
                    checked={row.enabled !== false}
                    onChange={(checked) => void setEnabled(row, checked)}
                  />
                ),
              },
              {
                title: t("adminUsers.groupColCreated"),
                width: 180,
                render: (_value: unknown, row: UserGroup) => (
                  <span className={USER_CELL_MUTED_CLASS}>
                    {formatServerDateTime(row.created_at, timeZone)}
                  </span>
                ),
              },
              {
                title: "",
                width: 96,
                render: (_value: unknown, row: UserGroup) => (
                  <Space>
                    <Button
                      type="text"
                      icon={<Pencil size={16} />}
                      onClick={() => void openEdit(row)}
                      aria-label={t("common.edit")}
                    />
                    <Popconfirm
                      title={t("adminUsers.groupDeleteConfirm", {
                        name: row.name,
                      })}
                      onConfirm={() => void remove(row)}
                    >
                      <Button
                        type="text"
                        danger
                        icon={<Trash2 size={16} />}
                        aria-label={t("common.delete")}
                      />
                    </Popconfirm>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </div>

      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {editing
                ? t("adminUsers.groupEditTitle", { name: editing.name })
                : t("adminUsers.groupCreateTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <ProfileAvatarPicker
              kind="role"
              avatarUrl={pendingAvatar ? undefined : editing?.avatar_url}
              icon={editing ? editing.avatar_icon : pendingIcon}
              onSelectIcon={async (icon) => {
                if (!editing) {
                  setPendingIcon(icon);
                  setPendingAvatar(null);
                  return;
                }
                const updated = await userGroupsApi.update(
                  editing.user_group_id,
                  {
                    avatar_icon: icon,
                  },
                );
                if (editing.avatar_url) {
                  await userGroupsApi.deleteAvatar(editing.user_group_id);
                }
                setEditing({ ...editing, ...updated, avatar_url: null });
                void load();
              }}
              onPick={async (file) => {
                if (!editing) {
                  setPendingAvatar(file);
                  setPendingIcon(null);
                  return;
                }
                const uploaded = await userGroupsApi.uploadAvatar(
                  editing.user_group_id,
                  file,
                );
                setEditing({ ...editing, avatar_url: uploaded.avatar_url });
                void load();
              }}
              onRemove={
                editing
                  ? async () => {
                      await userGroupsApi.deleteAvatar(editing.user_group_id);
                      setEditing({ ...editing, avatar_url: null });
                      void load();
                    }
                  : pendingAvatar
                    ? () => setPendingAvatar(null)
                    : undefined
              }
            />
            <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
              {editing ? (
                <Form.Item label={t("adminUsers.groupColId")}>
                  <Typography.Text
                    code
                    copyable={{ text: editing.user_group_id }}
                    className={ROLE_ID_FIELD_CLASS}
                  >
                    {editing.user_group_id}
                  </Typography.Text>
                </Form.Item>
              ) : (
                <Form.Item
                  name="user_group_id"
                  label={t("adminUsers.groupColId")}
                  extra={t("adminUsers.groupIdHint")}
                  rules={[
                    {
                      validator: (_: unknown, value: string | undefined) => {
                        const id = value?.trim() ?? "";
                        if (!id) return Promise.resolve();
                        if (!GROUP_ID_RE.test(id)) {
                          return Promise.reject(
                            new Error(t("adminUsers.groupIdInvalid")),
                          );
                        }
                        return Promise.resolve();
                      },
                    },
                  ]}
                >
                  <Input
                    maxLength={64}
                    allowClear
                    placeholder={t("adminUsers.groupIdPlaceholder")}
                  />
                </Form.Item>
              )}
              <Form.Item
                name="name"
                label={t("adminUsers.groupName")}
                rules={[{ required: true, whitespace: true }]}
              >
                <Input maxLength={64} autoFocus />
              </Form.Item>
              <Form.Item
                name="description"
                label={t("adminUsers.groupDescription")}
                className={TEXT_ASSIST_FIELD_CLASS}
              >
                <Input.TextArea rows={3} />
              </Form.Item>
              <TextAssistBar
                kind="user_group.description"
                getName={() => String(form.getFieldValue("name") ?? "")}
                getText={() => String(form.getFieldValue("description") ?? "")}
                onApply={(text) =>
                  form.setFieldsValue({ description: text.slice(0, 500) })
                }
              />
              <Form.Item name="user_ids" label={t("adminUsers.groupMembers")}>
                <Select
                  mode="multiple"
                  optionFilterProp="label"
                  options={users.map((user) => ({
                    value: user.id,
                    label: accountLabel(user),
                    disabled: user.disabled,
                  }))}
                  optionRender={(option) => {
                    const user = usersById.get(Number(option.value));
                    if (!user) return option.label;
                    return (
                      <span className={ROLE_SELECT_OPTION_CLASS}>
                        <ProfileAvatar
                          url={user.avatar_url}
                          icon={user.avatar_icon}
                          kind="user"
                          className={ROLE_SELECT_ICON_CLASS}
                        />
                        <span className={ROLE_SELECT_NAME_CLASS}>
                          {accountLabel(user)}
                        </span>
                      </span>
                    );
                  }}
                  labelRender={(option) => {
                    const user = usersById.get(Number(option.value));
                    if (!user) return option.label;
                    return (
                      <span className={ROLE_SELECT_OPTION_CLASS}>
                        <ProfileAvatar
                          url={user.avatar_url}
                          icon={user.avatar_icon}
                          kind="user"
                          className={ROLE_SELECT_ICON_CLASS}
                        />
                        <span className={ROLE_SELECT_NAME_CLASS}>
                          {accountLabel(user)}
                        </span>
                      </span>
                    );
                  }}
                />
              </Form.Item>
              <Form.Item
                name="enabled"
                label={t("adminUsers.groupEnabled")}
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Form>
            {editing ? <AccessDetail access={editing.access} /> : null}
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
            <Button type="primary" loading={saving} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
