import { useMemo } from "react";
import {
  Button,
  Popconfirm,
  Switch,
  Tooltip,
  Empty,
  Spin,
  Tag,
  Checkbox,
  Typography,
} from "@/ui";

import { Bot, KeyRound, Lock, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { type UserRole } from "../../../api/modules/userRoles";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import type { OctopAgent } from "../../../context/AgentContext";
import {
  OctopCard,
  OctopCardChip,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import { CARD_BODY_ROW_CLASS, CARD_BODY_SECTION_CLASS } from "./userStyles";
import { ProfileAvatar } from "./ProfileAvatar";
import { RoleNameMark } from "./UserRoleField";
import { PermissionSummary } from "./UserPermissionFields";
import {
  UserRow,
  formatRelativeLogin,
  lockRemainingSeconds,
} from "./userListModel";

export interface UserCardGridProps {
  rows: UserRow[];
  loading: boolean;
  agentsByUserId: Map<number, OctopAgent[]>;
  agentsLoading: boolean;
  currentUserId: number | null;
  permLabelByKey: Map<string, string>;
  selectedIds: number[];
  onToggleSelect: (id: number, checked: boolean) => void;
  onTogglePatch: (
    row: UserRow,
    patch: Partial<Pick<UserRow, "role" | "disabled" | "permissions">>,
  ) => Promise<boolean>;
  onEdit: (row: UserRow) => void;
  onShowAgents: (row: UserRow) => void;
  onResetPassword: (row: UserRow) => void;
  onResetMfa: (row: UserRow) => Promise<void>;
  onDelete: (row: UserRow) => Promise<void>;
  onUnlockLogin: (row: UserRow) => Promise<void>;
  nowSec: number;
  userRoles: UserRole[];
}

export function UserCardGrid({
  rows,
  loading,
  agentsByUserId,
  agentsLoading,
  currentUserId,
  permLabelByKey,
  selectedIds,
  onToggleSelect,
  onTogglePatch,
  onEdit,
  onShowAgents,
  onResetPassword,
  onResetMfa,
  onDelete,
  onUnlockLogin,
  nowSec,
  userRoles,
}: UserCardGridProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  if (loading && rows.length === 0) {
    return (
      <div className="flex items-center justify-center p-15">
        <Spin />
      </div>
    );
  }
  if (rows.length === 0) {
    return <Empty description={t("adminUsers.noUsers")} />;
  }
  return (
    <OctopCardGrid>
      {rows.map((row) => {
        const agentCount = agentsByUserId.get(row.id)?.length ?? 0;
        const isSelf = row.id === currentUserId;
        const selected = selectedSet.has(row.id);
        const displayName = row.display_name?.trim() || row.username;
        const remaining = lockRemainingSeconds(row, nowSec);
        const isLocked = remaining > 0;
        const failedCount = row.login_failed_count ?? 0;
        const facts = [
          `@${row.username}`,
          row.email?.trim() || t("adminUsers.noEmail"),
          row.last_login_at
            ? t("adminUsers.lastLoginAt", {
                time: formatRelativeLogin(row.last_login_at, timeZone, t),
              })
            : t("adminUsers.lastLoginNever"),
          isLocked
            ? t("adminUsers.loginLockActive", {
                minutes: Math.max(1, Math.ceil(remaining / 60)),
              })
            : failedCount > 0
              ? t("adminUsers.loginFailedCount", { count: failedCount })
              : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <OctopCard
            key={row.id}
            className={cn(
              selected &&
                "border-primary shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)]",
              isLocked && "border-[rgba(255,77,79,0.3)]",
              row.disabled && "opacity-[0.82]",
            )}
          >
            <OctopCardHeader>
              <OctopCardIcon>
                <ProfileAvatar
                  url={row.avatar_url}
                  icon={row.avatar_icon}
                  kind="user"
                  className={cn(
                    "flex size-full shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-transparent [&_img]:size-full [&_img]:object-cover [&_svg]:size-6.5",
                    row.disabled && "grayscale-[0.35]",
                  )}
                />
              </OctopCardIcon>
              <OctopCardTitleBlock>
                <OctopCardNameRow>
                  <OctopCardName>{displayName}</OctopCardName>
                  {isSelf ? (
                    <OctopCardFlag>{t("adminUsers.you")}</OctopCardFlag>
                  ) : null}
                  <OctopCardState
                    style={
                      row.disabled
                        ? undefined
                        : {
                            color: "#52c41a",
                            background: "rgba(82, 196, 26, 0.12)",
                          }
                    }
                  >
                    {row.disabled ? t("common.disabled") : t("common.enabled")}
                  </OctopCardState>
                </OctopCardNameRow>
                <OctopCardId
                  value={String(row.id)}
                  label={t("skills.idLabel")}
                  copyTitle={t("skills.copyId")}
                />
              </OctopCardTitleBlock>
              <OctopCardHeaderActions>
                <Checkbox
                  checked={selected}
                  onChange={(e) => onToggleSelect(row.id, e.target.checked)}
                  className="m-0 inline-flex items-center leading-none"
                  aria-label={t("adminUsers.batchSelectUser", {
                    username: row.username,
                  })}
                />
                <Switch
                  size="small"
                  checked={!row.disabled}
                  onChange={(checked) =>
                    void onTogglePatch(row, { disabled: !checked })
                  }
                  aria-label={t("common.enabled")}
                />
              </OctopCardHeaderActions>
            </OctopCardHeader>

            {facts ? (
              <OctopCardDesc compact title={facts}>
                {facts}
              </OctopCardDesc>
            ) : null}

            <div className={CARD_BODY_SECTION_CLASS}>
              <div className={CARD_BODY_ROW_CLASS}>
                <RoleNameMark row={row} roles={userRoles} />
                <PermissionSummary row={row} permLabelByKey={permLabelByKey} />
                {row.directory ? (
                  <OctopCardFlag>
                    {t("adminUsers.directoryBadge")}
                  </OctopCardFlag>
                ) : row.sso_linked ? (
                  <OctopCardFlag>{t("adminUsers.ssoBadge")}</OctopCardFlag>
                ) : null}
                {row.has_password ? (
                  <OctopCardFlag>{t("adminUsers.passwordBadge")}</OctopCardFlag>
                ) : null}
                {row.mfa_active ? (
                  <OctopCardFlag>{t("adminUsers.mfaBadge")}</OctopCardFlag>
                ) : null}
              </div>
            </div>

            <OctopCardFooter>
              <OctopCardFooterStart>
                <OctopCardChip onClick={() => onShowAgents(row)}>
                  <Bot size={12} />
                  {t("adminUsers.colAgents")} {agentsLoading ? "…" : agentCount}
                </OctopCardChip>
                {isLocked ? (
                  <OctopCardChip onClick={() => void onUnlockLogin(row)}>
                    <Lock size={12} />
                    {t("adminUsers.unlockLogin")}
                  </OctopCardChip>
                ) : null}
              </OctopCardFooterStart>
              <OctopCardFooterRight>
                <Tooltip title={t("common.edit")} mouseEnterDelay={0.5}>
                  <OctopCardIconBtn
                    onClick={() => onEdit(row)}
                    aria-label={t("common.edit")}
                  >
                    <Pencil size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
                <Tooltip
                  title={t("adminUsers.resetPassword")}
                  mouseEnterDelay={0.5}
                >
                  <OctopCardIconBtn
                    onClick={() => onResetPassword(row)}
                    aria-label={t("adminUsers.resetPassword")}
                  >
                    <KeyRound size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
                <Popconfirm
                  title={t("adminUsers.mfaResetConfirm", {
                    username: row.username,
                  })}
                  onConfirm={() => void onResetMfa(row)}
                >
                  <Tooltip
                    title={t("adminUsers.mfaReset")}
                    mouseEnterDelay={0.5}
                  >
                    <OctopCardIconBtn aria-label={t("adminUsers.mfaReset")}>
                      <ShieldCheck size={14} />
                    </OctopCardIconBtn>
                  </Tooltip>
                </Popconfirm>
                <Popconfirm
                  title={t("adminUsers.deleteConfirm", {
                    username: row.username,
                  })}
                  onConfirm={() => void onDelete(row)}
                  disabled={isSelf}
                >
                  <Tooltip
                    title={
                      isSelf ? t("adminUsers.deleteSelf") : t("common.delete")
                    }
                    mouseEnterDelay={0.5}
                  >
                    <OctopCardIconBtn
                      danger
                      disabled={isSelf}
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
  );
}

/**
 * Compact login-lock status indicator. Used by both the card view
 * (inline in a `userCard2Row`) and the table view (table cell).
 */
const { Text } = Typography;

export function UserLoginLock({
  row,
  nowSec,
  onUnlock,
}: {
  row: UserRow;
  nowSec: number;
  onUnlock: () => void;
}) {
  const { t } = useTranslation();
  const failedCount = row.login_failed_count ?? 0;
  if (!row.login_locked) {
    if (failedCount > 0) {
      return (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("adminUsers.loginFailedCount", { count: failedCount })}
        </Text>
      );
    }
    return (
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t("adminUsers.loginLockNone")}
      </Text>
    );
  }
  const remaining = lockRemainingSeconds(row, nowSec);
  const minutes = Math.max(1, Math.ceil(remaining / 60));
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        flexWrap: "wrap",
        justifyContent: "flex-end",
      }}
    >
      <Tag
        color="error"
        style={{ margin: 0, fontSize: 12, lineHeight: "18px" }}
      >
        {t("adminUsers.loginLockActive", { minutes })}
      </Tag>
      <Button
        size="small"
        type="link"
        onClick={onUnlock}
        style={{ padding: 0, fontSize: 12, height: "auto" }}
      >
        {t("adminUsers.unlockLogin")}
      </Button>
    </span>
  );
}
