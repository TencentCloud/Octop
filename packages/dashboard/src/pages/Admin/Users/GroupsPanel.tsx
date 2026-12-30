import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Empty,
  Form,
  Input,
  Popconfirm,
  Segmented,
  Spin,
  Switch,
  Tooltip,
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
import { ProfileAvatar } from "./ProfileAvatar";
import {
  CARD_BODY_ROW_CLASS,
  CARD_BODY_SECTION_CLASS,
  PAGE_TOP_CLASS,
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
  ROLE_CARD_AVATAR_CLASS,
  ROLE_CARD_LOADING_CLASS,
  ROLE_LEGEND_CLASS,
  ROLE_LEGEND_LABEL_CLASS,
  ROLE_LEGEND_TEXT_CLASS,
  ROLE_TOOLBAR_CLASS,
  ROLE_VIEW_MODE_LABEL_CLASS,
  USER_SEARCH_CLASS,
  USER_SEARCH_ROW_CLASS,
} from "./userStyles";

import {
  AccessSummary,
  MemberFaces,
  accessTags,
  accountLabel,
  type Account,
  type GroupFormValues,
} from "./groupAccess";
import { GroupDrawerSheet } from "./GroupDrawerSheet";
import { buildGroupTableColumns } from "./groupTableColumns";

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
  }, [query, rows, usersById]);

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
            columns={buildGroupTableColumns({
              t,
              timeZone,
              usersById,
              onToggleEnabled: (row, checked) => void setEnabled(row, checked),
              onEdit: (row) => void openEdit(row),
              onRemove: (row) => void remove(row),
            })}
          />
        )}
      </div>

      <GroupDrawerSheet
        open={open}
        editing={editing}
        saving={saving}
        pendingAvatar={pendingAvatar}
        pendingIcon={pendingIcon}
        users={users}
        usersById={usersById}
        form={form}
        setOpen={setOpen}
        setEditing={setEditing}
        setPendingAvatar={setPendingAvatar}
        setPendingIcon={setPendingIcon}
        onReload={() => void load()}
        onSave={() => void save()}
      />
    </div>
  );
}
