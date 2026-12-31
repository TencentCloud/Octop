import { Button, Popconfirm, Space, Switch } from "@octop/ui";
import { Pencil, Trash2 } from "lucide-react";
import type { TFunction } from "i18next";
import type { UserGroup } from "@/api/modules/userGroups";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { ProfileAvatar } from "./ProfileAvatar";
import {
  ROLE_ID_META_CLASS,
  USER_CELL_AVATAR_CLASS,
  USER_CELL_CLASS,
  USER_CELL_MUTED_CLASS,
  USER_CELL_NAME_CLASS,
  USER_CELL_TEXT_CLASS,
} from "./userStyles";
import { AccessSummary, MemberFaces, type Account } from "./groupAccess";

export function buildGroupTableColumns({
  t,
  timeZone,
  usersById,
  onToggleEnabled,
  onEdit,
  onRemove,
}: {
  t: TFunction;
  timeZone: string;
  usersById: Map<number, Account>;
  onToggleEnabled: (row: UserGroup, checked: boolean) => void;
  onEdit: (row: UserGroup) => void;
  onRemove: (row: UserGroup) => void;
}) {
  return [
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
            <span className={ROLE_ID_META_CLASS} title={row.user_group_id}>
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
          <MemberFaces ids={row.member_ids ?? []} usersById={usersById} />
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
          onChange={(checked) => onToggleEnabled(row, checked)}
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
            onClick={() => onEdit(row)}
            aria-label={t("common.edit")}
          />
          <Popconfirm
            title={t("adminUsers.groupDeleteConfirm", {
              name: row.name,
            })}
            onConfirm={() => onRemove(row)}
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
  ];
}
