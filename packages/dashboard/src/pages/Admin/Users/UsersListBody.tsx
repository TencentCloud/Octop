import {
  Button,
  Input,
  Space,
  Popconfirm,
  Switch,
  Tooltip,
  Empty,
  Spin,
  Segmented,
  Checkbox,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { ResizableTable } from "@/components/ResizableTable";

import {
  Bot,
  Coins,
  KeyRound,
  LayoutGrid,
  Link2,
  List,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { AgentCard } from "../../Experts/components/AgentCard";
import EditAgentDrawer from "../../Experts/components/EditAgentDrawer";
import InviteDrawer from "./InviteDrawer";
import {
  CARD_GRID_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../../Experts/expertStyles";
import {
  PAGE_TOP_CLASS,
  PANEL_BODY_CLASS,
  PANEL_SHELL_CLASS,
  USER_CARD_ICON_BTN_CLASS,
  USER_CARD_ICON_BTN_DANGER_CLASS,
  USER_CELL_AVATAR_CLASS,
  USER_CELL_CLASS,
  USER_CELL_MUTED_CLASS,
  USER_CELL_NAME_CLASS,
  USER_CELL_TEXT_CLASS,
  USER_SEARCH_CLASS,
  USER_SEARCH_ROW_CLASS,
} from "./userStyles";

import { ProfileAvatar } from "./ProfileAvatar";
import { useUsersListContext } from "./usersListContext";
import { RoleNameMark } from "./UserRoleField";
import { PermissionSummary, RoleLegend } from "./UserPermissionFields";
import { formatRelativeLogin, formatUserTs } from "./userListModel";
import { UserCardGrid, UserLoginLock } from "./UserCardGrid";

export function UsersListBody() {
  const {
    showCardView,
    filteredRows,
    selectedVisibleCount,
    setSelectAllVisible,
    t,
    searchQuery,
    setSearchQuery,
    viewMode,
    setViewMode,
    refreshAll,
    setInviteOpen,
    openCreate,
    selectedIds,
    loading,
    batchSubmitting,
    confirmBatchAction,
    openBatchToken,
    openBatchMaxAgents,
    clearSelection,
    agentsByUserId,
    agentsLoading,
    currentUserId,
    permLabelByKey,
    toggleSelectOne,
    togglePatch,
    openEdit,
    setAgentDrawerUser,
    setResetTarget,
    resetForm,
    onResetMfa,
    onDelete,
    onUnlockLogin,
    nowSec,
    userRoles,
    setSelectedIds,
    isMobile,
    timeZone,
    agentDrawerUser,
    drawerAgents,
    setEditAgent,
    handleDrawerDeleted,
    handleDrawerStateChange,
    refreshAgents,
    editAgent,
    handleEditSaved,
    inviteOpen,
  } = useUsersListContext();

  return (
    <div className={PANEL_SHELL_CLASS}>
      <div className={PAGE_TOP_CLASS}>
        <RoleLegend />
        <div className={GRID_TOOLBAR_CLASS}>
          <div className={USER_SEARCH_ROW_CLASS}>
            {showCardView ? (
              <Checkbox
                checked={
                  filteredRows.length > 0 &&
                  selectedVisibleCount === filteredRows.length
                }
                indeterminate={
                  selectedVisibleCount > 0 &&
                  selectedVisibleCount < filteredRows.length
                }
                disabled={filteredRows.length === 0}
                onChange={(e) => setSelectAllVisible(e.target.checked)}
              >
                {t("adminUsers.batchSelectAll")}
              </Checkbox>
            ) : null}
            <Input
              allowClear
              prefix={<Search size={14} />}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("adminUsers.searchPlaceholder")}
              className={USER_SEARCH_CLASS}
            />
          </div>
          <div className={GRID_TOOLBAR_RIGHT_CLASS}>
            <Segmented
              size="small"
              value={viewMode}
              onChange={(v) => setViewMode(v as "table" | "card")}
              options={[
                {
                  value: "card",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <LayoutGrid size={14} />
                      {t("adminUsers.viewCard", "卡片")}
                    </span>
                  ),
                },
                {
                  value: "table",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <List size={14} />
                      {t("adminUsers.viewTable", "表格")}
                    </span>
                  ),
                },
              ]}
            />
            <Button
              icon={<RefreshCw size={14} />}
              onClick={() => void refreshAll()}
            >
              {t("common.refresh")}
            </Button>
            <Button
              icon={<Link2 size={14} />}
              onClick={() => setInviteOpen(true)}
            >
              {t("adminUsers.inviteUsers")}
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              onClick={openCreate}
            >
              {t("adminUsers.newUser")}
            </Button>
          </div>
        </div>
      </div>

      {selectedIds.length > 0 ? (
        <div
          className="-mt-1 mb-3.5 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-md border border-border bg-[color-mix(in_srgb,var(--primary)_6%,var(--background))] px-3 py-2.5"
          role="toolbar"
        >
          <span className="text-[13px] font-semibold text-foreground">
            {t("adminUsers.batchSelected", { count: selectedIds.length })}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              icon={<Power size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("enable")}
            >
              {t("adminUsers.batchEnable")}
            </Button>
            <Button
              size="small"
              icon={<PowerOff size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("disable")}
            >
              {t("adminUsers.batchDisable")}
            </Button>
            <Button
              size="small"
              icon={<Coins size={14} />}
              loading={batchSubmitting}
              onClick={openBatchToken}
            >
              {t("adminUsers.batchSetToken")}
            </Button>
            <Button
              size="small"
              icon={<Bot size={14} />}
              loading={batchSubmitting}
              onClick={openBatchMaxAgents}
            >
              {t("adminUsers.batchSetMaxAgents")}
            </Button>
            <Button
              size="small"
              danger
              icon={<Trash2 size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("delete")}
            >
              {t("common.delete")}
            </Button>
            <Button
              size="small"
              type="text"
              icon={<X size={14} />}
              onClick={clearSelection}
              aria-label={t("adminUsers.batchClear")}
            >
              {t("adminUsers.batchClear")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className={PANEL_BODY_CLASS}>
        {showCardView ? (
          <UserCardGrid
            rows={filteredRows}
            loading={loading}
            agentsByUserId={agentsByUserId}
            agentsLoading={agentsLoading}
            currentUserId={currentUserId}
            permLabelByKey={permLabelByKey}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelectOne}
            onTogglePatch={togglePatch}
            onEdit={openEdit}
            onShowAgents={setAgentDrawerUser}
            onResetPassword={(row) => {
              setResetTarget(row);
              resetForm.resetFields();
            }}
            onResetMfa={onResetMfa}
            onDelete={onDelete}
            onUnlockLogin={onUnlockLogin}
            nowSec={nowSec}
            userRoles={userRoles}
          />
        ) : (
          <ResizableTable
            storageKey="admin-users"
            rowKey="id"
            size="middle"
            loading={loading}
            dataSource={filteredRows}
            pagination={false}
            scroll={{ x: 1540 }}
            rowSelection={{
              selectedRowKeys: selectedIds,
              onChange: (keys) =>
                setSelectedIds(keys.map((key) => Number(key))),
              preserveSelectedRowKeys: true,
            }}
            rowClassName={(row) =>
              cn(
                row.disabled && "opacity-[0.72]",
                row.login_locked && "[&_td]:bg-[rgba(255,77,79,0.03)]",
              )
            }
            columns={[
              {
                title: t("adminUsers.colUsername"),
                width: 190,
                fixed: isMobile ? undefined : "left",
                render: (_, row) => {
                  const displayName = row.display_name?.trim() || row.username;
                  return (
                    <div className={USER_CELL_CLASS}>
                      <ProfileAvatar
                        url={row.avatar_url}
                        icon={row.avatar_icon}
                        kind="user"
                        className={USER_CELL_AVATAR_CLASS}
                      />
                      <span className={USER_CELL_TEXT_CLASS}>
                        <span className={USER_CELL_NAME_CLASS}>
                          {displayName}
                          {row.id === currentUserId && (
                            <span className="rounded-[4px] bg-primary/10 px-1.25 py-0 text-[10px] leading-4 font-semibold text-primary">
                              {t("adminUsers.you")}
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          @{row.username}
                        </span>
                      </span>
                    </div>
                  );
                },
              },
              {
                title: t("adminUsers.colEmail"),
                width: 108,
                ellipsis: true,
                render: (_, row) => (
                  <span className={USER_CELL_MUTED_CLASS}>
                    {row.email?.trim() || "—"}
                  </span>
                ),
              },
              {
                title: t("adminUsers.colAuth"),
                width: 110,
                render: (_, row) => {
                  const parts = [
                    row.directory
                      ? t("adminUsers.directoryBadge")
                      : row.sso_linked
                        ? t("adminUsers.ssoBadge")
                        : null,
                    row.has_password ? t("adminUsers.passwordBadge") : null,
                    row.mfa_active ? t("adminUsers.mfaBadge") : null,
                  ].filter(Boolean);
                  return (
                    <span className={USER_CELL_MUTED_CLASS}>
                      {parts.length ? parts.join(" · ") : "—"}
                    </span>
                  );
                },
              },
              {
                title: t("adminUsers.colAgents"),
                width: 72,
                render: (_, row) => {
                  const count = agentsByUserId.get(row.id)?.length ?? 0;
                  return (
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[13px] text-muted-foreground tabular-nums hover:text-foreground"
                      onClick={() => setAgentDrawerUser(row)}
                    >
                      <Bot size={13} />
                      {agentsLoading ? "…" : count}
                    </button>
                  );
                },
              },
              {
                title: t("adminUsers.colRoleName"),
                width: 120,
                render: (_, row) => (
                  <RoleNameMark
                    row={row}
                    roles={userRoles}
                    className={USER_CELL_MUTED_CLASS}
                  />
                ),
              },
              {
                title: t("adminUsers.colPermissions"),
                width: 120,
                render: (_, row) => (
                  <PermissionSummary
                    row={row}
                    permLabelByKey={permLabelByKey}
                  />
                ),
              },
              {
                title: t("common.enabled"),
                width: 78,
                render: (_, row) => (
                  <Switch
                    size="small"
                    checked={!row.disabled}
                    onChange={(checked) =>
                      togglePatch(row, { disabled: !checked })
                    }
                  />
                ),
              },
              {
                title: t("adminUsers.colCreatedAt"),
                dataIndex: "created_at",
                width: 205,
                render: (ts: number | undefined) => (
                  <span
                    className={cn(
                      USER_CELL_MUTED_CLASS,
                      "whitespace-nowrap tabular-nums",
                    )}
                  >
                    {formatUserTs(ts, timeZone)}
                  </span>
                ),
              },
              {
                title: t("adminUsers.colLastLogin"),
                dataIndex: "last_login_at",
                width: 106,
                render: (ts: number | null | undefined) => (
                  <Tooltip title={ts ? formatUserTs(ts, timeZone) : undefined}>
                    <span className={USER_CELL_MUTED_CLASS}>
                      {ts ? formatRelativeLogin(ts, timeZone, t) : "—"}
                    </span>
                  </Tooltip>
                ),
              },
              {
                title: t("adminUsers.colLoginLock"),
                width: 104,
                render: (_, row) => (
                  <UserLoginLock
                    row={row}
                    nowSec={nowSec}
                    onUnlock={() => void onUnlockLogin(row)}
                  />
                ),
              },
              {
                title: t("adminUsers.colActions"),
                width: 164,
                fixed: isMobile ? undefined : "right",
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
                    <Tooltip title={t("adminUsers.resetPassword")}>
                      <button
                        type="button"
                        className={USER_CARD_ICON_BTN_CLASS}
                        onClick={() => {
                          setResetTarget(row);
                          resetForm.resetFields();
                        }}
                        aria-label={t("adminUsers.resetPassword")}
                      >
                        <KeyRound size={14} />
                      </button>
                    </Tooltip>
                    <Popconfirm
                      title={t("adminUsers.mfaResetConfirm", {
                        username: row.username,
                      })}
                      onConfirm={() => void onResetMfa(row)}
                    >
                      <Tooltip title={t("adminUsers.mfaReset")}>
                        <button
                          type="button"
                          className={USER_CARD_ICON_BTN_CLASS}
                          aria-label={t("adminUsers.mfaReset")}
                        >
                          <ShieldCheck size={14} />
                        </button>
                      </Tooltip>
                    </Popconfirm>
                    <Popconfirm
                      title={t("adminUsers.deleteConfirm", {
                        username: row.username,
                      })}
                      onConfirm={() => onDelete(row)}
                      disabled={row.id === currentUserId}
                    >
                      <Tooltip
                        title={
                          row.id === currentUserId
                            ? t("adminUsers.deleteSelf")
                            : t("common.delete")
                        }
                      >
                        <button
                          type="button"
                          className={cn(
                            USER_CARD_ICON_BTN_CLASS,
                            USER_CARD_ICON_BTN_DANGER_CLASS,
                          )}
                          disabled={row.id === currentUserId}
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
        open={agentDrawerUser !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAgentDrawerUser(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {agentDrawerUser
                ? t("adminUsers.agentsDrawerTitle", {
                    username: agentDrawerUser.username,
                  })
                : ""}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            <Spin spinning={agentsLoading}>
              {drawerAgents.length === 0 ? (
                <Empty description={t("adminUsers.noAgents")} />
              ) : (
                <div
                  className={CARD_GRID_CLASS}
                  style={{
                    gridTemplateColumns: "1fr",
                    padding: "8px 0 24px",
                  }}
                >
                  {drawerAgents.map((agent) => (
                    <AgentCard
                      key={agent.agent_id}
                      agent={agent}
                      iconName={agent.icon_name}
                      iconUrl={agent.icon_url}
                      accentColor={agent.color}
                      onEdit={(id) =>
                        setEditAgent(
                          drawerAgents.find((a) => a.agent_id === id) ?? null,
                        )
                      }
                      onDeleted={handleDrawerDeleted}
                      onStateChange={handleDrawerStateChange}
                      onPollSettled={() => void refreshAgents()}
                    />
                  ))}
                </div>
              )}
            </Spin>
          </div>
        </SheetContent>
      </Sheet>

      <EditAgentDrawer
        open={editAgent !== null}
        agent={editAgent}
        onClose={() => setEditAgent(null)}
        onSaved={handleEditSaved}
      />

      <InviteDrawer open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </div>
  );
}
