import { useCallback, useMemo } from "react";
import { Button, Segmented, Spin, Table, Tag, Tooltip } from "@/ui";
import type { ColumnsType } from "@/ui";
import {
  LayoutGrid,
  List,
  Plus,
  Pencil,
  RefreshCw,
  Share2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { OctopEmptyMascot } from "../../../components/EmptyState";
import { ResourceAudienceFilter } from "../../../components/ResourceAudienceFilter";
import { SharedResourceBadge } from "../../../components/SharedResourceBadge";
import {
  matchesResourceAudience,
  type ResourceAudience,
} from "../../../utils/resourceAudience";
import StreamSetupGuide from "../../../components/StreamSetupGuide/StreamSetupGuide";
import { ExpertIcon } from "../../Experts/components/iconForName";
import { type BridgeConnection } from "../../../api/modules/bridge";
import { OctopCardGrid } from "../../../components/OctopCard";
import TabBar from "../../../components/TabLabel/TabBar";
import PageShell from "../../../layouts/PageShell";
import { TabPanelHeader } from "./TabPanelHeader";
import type { Dispatch, SetStateAction } from "react";
import type { CardTableViewMode } from "../../../hooks/useCardTableView";
import {
  BRIDGE_SCOPE_TABS,
  DEFAULT_BRIDGE_ICON,
  MAX_BRIDGE_CONNECTIONS,
  RemoteAgentsBlock,
  VIEW_MODE_LABEL_CLASS,
  bridgeOwnerLabel,
  connectionStatusText,
  isInboundConnection,
  isOwnedConnection,
  matchesBridgeScope,
  statusColor,
  type BridgeScope,
} from "./bridgeWidgets";
import {
  AutoReconnectControl,
  BridgeConnectionCard,
  BridgeDeleteButton,
  BridgeDisconnectButton,
  type ConnectionActions,
} from "./bridgeConnectionCard";

export function BridgeConnectionList({
  asPage,
  createOnly,
  actions,
  agentsByConn,
  audience,
  setAudience,
  loading,
  refreshing,
  setRefreshing,
  reload,
  rows,
  scope,
  setScope,
  setCreateOpen,
  viewMode,
  setViewMode,
  showCardView,
}: {
  asPage: boolean;
  createOnly: boolean;
  actions: ConnectionActions;
  agentsByConn: Record<
    string,
    import("../../../api/modules/bridge").BridgeRemoteAgent[]
  >;
  audience: ResourceAudience;
  setAudience: Dispatch<SetStateAction<ResourceAudience>>;
  loading: boolean;
  refreshing: boolean;
  setRefreshing: Dispatch<SetStateAction<boolean>>;
  reload: (opts?: { silent?: boolean }) => Promise<void>;
  rows: import("../../../api/modules/bridge").BridgeConnection[];
  scope: BridgeScope;
  setScope: Dispatch<SetStateAction<BridgeScope>>;
  setCreateOpen: Dispatch<SetStateAction<boolean>>;
  viewMode: CardTableViewMode;
  setViewMode: Dispatch<SetStateAction<CardTableViewMode>>;
  showCardView: boolean;
}) {
  const { t } = useTranslation();
  const columns = useMemo<ColumnsType<BridgeConnection>>(
    () => [
      {
        title: t("advancedSettings.bridge.displayName"),
        dataIndex: "display_name",
        key: "display_name",
        ellipsis: true,
        render: (name: string, row) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary">
              <ExpertIcon
                iconUrl={row.icon_url}
                iconName={row.icon_name || DEFAULT_BRIDGE_ICON}
                size={14}
              />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5 [&_strong]:truncate">
                <strong>{name}</strong>
                {isInboundConnection(row) ? (
                  <Tag style={{ marginInlineEnd: 0 }}>
                    {t("advancedSettings.bridge.inboundTag")}
                  </Tag>
                ) : null}
                <SharedResourceBadge
                  shared={row.shared}
                  owned={isOwnedConnection(row)}
                  ownerName={bridgeOwnerLabel(row)}
                />
              </span>
              {row.notes ? (
                <span className="truncate text-xs text-muted-foreground">
                  {row.notes}
                </span>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        title: t("advancedSettings.bridge.colStatus"),
        dataIndex: "status",
        key: "status",
        width: 110,
        render: (_status: string, row) => (
          <Tag color={statusColor(row.status)}>
            {connectionStatusText(row, t)}
          </Tag>
        ),
      },
      {
        title: t("advancedSettings.bridge.autoReconnect"),
        dataIndex: "auto_reconnect",
        key: "auto_reconnect",
        width: 110,
        render: (_value: boolean | undefined, row) =>
          !isOwnedConnection(row) || isInboundConnection(row) ? (
            "—"
          ) : (
            <AutoReconnectControl
              row={row}
              busy={actions.busyId === row.connection_id}
              onToggle={actions.onToggleAutoReconnect}
            />
          ),
      },
      {
        title: t("advancedSettings.bridge.colAgents"),
        key: "agents",
        width: 90,
        render: (_: unknown, row) => {
          const n = (agentsByConn[row.connection_id] || []).length;
          return row.status === "connected" ? n : "—";
        },
      },
      {
        title: t("common.actions"),
        key: "actions",
        width: 240,
        render: (_: unknown, row) => {
          const canManage = isOwnedConnection(row);
          if (!canManage) return "—";
          return (
            <div className="flex flex-wrap items-center gap-0">
              <Button
                size="small"
                type="link"
                icon={<Pencil size={14} />}
                onClick={() => actions.onEdit(row)}
              >
                {t("common.edit")}
              </Button>
              <BridgeDisconnectButton
                row={row}
                connected={row.status === "connected"}
                link
                busy={actions.busyId === row.connection_id}
                onDisconnect={actions.onDisconnect}
                onConnect={actions.onConnect}
              />
              <BridgeDeleteButton
                row={row}
                connected={row.status === "connected"}
                link
                busy={actions.busyId === row.connection_id}
                onDelete={actions.onDelete}
              />
            </div>
          );
        },
      },
    ],
    [actions, agentsByConn, t],
  );

  const viewToggle = (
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
              {t("advancedSettings.bridge.viewCard")}
            </span>
          ),
        },
        {
          value: "table",
          label: (
            <span className={VIEW_MODE_LABEL_CLASS}>
              <List size={14} />
              {t("advancedSettings.bridge.viewTable")}
            </span>
          ),
        },
      ]}
    />
  );

  const scopedRows = useMemo(
    () => rows.filter((row) => matchesBridgeScope(row, scope)),
    [rows, scope],
  );
  const visibleRows = useMemo(
    () =>
      scopedRows.filter((row) =>
        matchesResourceAudience(audience, {
          owned: isOwnedConnection(row),
          shared: row.shared,
        }),
      ),
    [audience, scopedRows],
  );
  const audienceFilter =
    scopedRows.length > 0 ? (
      <ResourceAudienceFilter
        value={audience}
        onChange={(value) => setAudience(value as ResourceAudience)}
      />
    ) : null;

  const atConnectionLimit = rows.length >= MAX_BRIDGE_CONNECTIONS;
  const showAddButton = scope !== "inbound";

  const handleToolbarRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await reload({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, reload]);

  const listToolbar = (
    <div className="flex flex-wrap items-center justify-between gap-3 p-0">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className="text-[13px] text-muted-foreground">
          {t("advancedSettings.bridge.totalConnections", {
            count: visibleRows.length,
          })}
        </span>
        {audienceFilter}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {viewToggle}
        <Tooltip title={t("common.refresh")}>
          <button
            type="button"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-[9px] border border-input bg-card p-0 text-muted-foreground shadow-(--shadow-surface) transition-[color,background-color,border-color] duration-150 hover:enabled:border-(--border-strong) hover:enabled:bg-(--chip) hover:enabled:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            disabled={refreshing}
            onClick={() => void handleToolbarRefresh()}
          >
            <RefreshCw
              size={14}
              className={
                refreshing ? "animate-[spin_0.9s_linear_infinite]" : undefined
              }
            />
          </button>
        </Tooltip>
        {showAddButton ? (
          <Tooltip
            title={
              atConnectionLimit
                ? t("advancedSettings.bridge.addDisabled", {
                    limit: MAX_BRIDGE_CONNECTIONS,
                  })
                : undefined
            }
          >
            <span>
              <button
                type="button"
                className="octop-btn-primary box-border inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border-0 px-3 text-[13px] leading-none font-medium shadow-none transition-[background-color,box-shadow,transform,opacity] duration-150 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={atConnectionLimit}
                onClick={() => setCreateOpen(true)}
              >
                <Plus size={14} />
                {t("advancedSettings.bridge.add")}
              </button>
            </span>
          </Tooltip>
        ) : null}
      </div>
    </div>
  );

  const listBody = loading ? (
    <div className="flex justify-center py-12">
      <Spin />
    </div>
  ) : rows.length === 0 ? (
    <StreamSetupGuide
      className="pt-6 pb-2"
      wide
      plain
      icon={<OctopEmptyMascot />}
      title={t("advancedSettings.bridge.emptyTitle")}
      description={t("advancedSettings.bridge.emptyDesc")}
      steps={[
        {
          label: t("advancedSettings.bridge.emptyGuideStepWhat"),
          detail: t("advancedSettings.bridge.emptyGuideStepWhatDetail"),
        },
        {
          label: t("advancedSettings.bridge.emptyGuideStepHow"),
          detail: t("advancedSettings.bridge.emptyGuideStepHowDetail"),
        },
        {
          label: t("advancedSettings.bridge.emptyGuideStepChat"),
          detail: t("advancedSettings.bridge.emptyGuideStepChatDetail"),
        },
      ]}
      primaryAction={{
        label: t("advancedSettings.bridge.add"),
        onClick: () => setCreateOpen(true),
        icon: <Plus size={14} />,
        disabled: atConnectionLimit,
        title: atConnectionLimit
          ? t("advancedSettings.bridge.addDisabled", {
              limit: MAX_BRIDGE_CONNECTIONS,
            })
          : undefined,
      }}
    />
  ) : (
    <>
      {listToolbar}
      {scopedRows.length === 0 ? (
        <div className="px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground">
          {scope === "inbound"
            ? t("advancedSettings.bridge.emptyInboundTitle")
            : scope === "outbound"
              ? t("advancedSettings.bridge.emptyOutboundTitle")
              : t("resourceAudience.empty")}
          {scope === "inbound" || scope === "outbound" ? (
            <div className="mt-2 text-[13px] text-muted-foreground">
              {scope === "inbound"
                ? t("advancedSettings.bridge.emptyInboundDesc")
                : t("advancedSettings.bridge.emptyOutboundDesc")}
            </div>
          ) : null}
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="px-3 pt-7 pb-3 text-center text-[13px] text-muted-foreground">
          {t("resourceAudience.empty")}
        </div>
      ) : showCardView ? (
        <OctopCardGrid className="grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] items-start gap-x-3 gap-y-4 pt-4 pb-6 *:w-full *:min-w-0 max-md:grid-cols-[minmax(0,1fr)] max-md:gap-3">
          {visibleRows.map((row) => (
            <BridgeConnectionCard
              key={row.connection_id}
              row={row}
              agents={agentsByConn[row.connection_id] || []}
              actions={actions}
            />
          ))}
        </OctopCardGrid>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <Table<BridgeConnection>
            rowKey="connection_id"
            size="middle"
            pagination={false}
            columns={columns}
            dataSource={visibleRows}
            scroll={{ x: 900 }}
            expandable={{
              expandedRowRender: (row) => (
                <RemoteAgentsBlock
                  row={row}
                  agents={agentsByConn[row.connection_id] || []}
                  onOpen={actions.onOpenAgent}
                />
              ),
              rowExpandable: (row) =>
                row.status === "connected" ||
                (agentsByConn[row.connection_id] || []).length > 0,
            }}
          />
        </div>
      )}
    </>
  );

  const panelBody = !createOnly ? (
    asPage ? (
      <PageShell.Tabbed
        title={t("pageShell.bridge.title")}
        subtitle={t("pageShell.bridge.subtitle")}
        tabBar={
          <TabBar
            plain
            tabs={BRIDGE_SCOPE_TABS}
            activeKey={scope}
            onChange={setScope}
          />
        }
      >
        {listBody}
      </PageShell.Tabbed>
    ) : (
      <>
        <TabPanelHeader
          icon={<Share2 size={18} strokeWidth={1.8} />}
          title={t("advancedSettings.bridge.title")}
          description={t("advancedSettings.bridge.description")}
        />
        {listBody}
      </>
    )
  ) : null;
  return panelBody;
}
