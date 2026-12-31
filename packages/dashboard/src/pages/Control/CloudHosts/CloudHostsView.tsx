import {
  Button,
  Input,
  Popconfirm,
  Segmented,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
} from "@octop/ui";
import {
  Info,
  KeyRound,
  LogIn,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { CloudAuthModal } from "./CloudAuthModal";
import { OctopEmptyMascot } from "@/components/EmptyState";
import RailEdgeControl from "@/components/RailEdgeControl";
import StreamSetupGuide from "@/components/StreamSetupGuide/StreamSetupGuide";
import CloudAiPanel from "./components/CloudAiPanel";
import ClusterDashboard from "./components/ClusterDashboard";
import NodeDetailView from "./components/NodeDetailView";
import NodeGrid, { NodeStatusSummary } from "./components/NodeOverview";
import CloudOverviewBoard, {
  type BoardInstance,
} from "./components/CloudOverviewBoard";
import RegionPicker from "./components/RegionPicker";
import { useCloudHostsContext } from "./cloudHostsContext";
import {
  CredentialBadge,
  Instance,
  MONO_CLASS,
  MetricRange,
  MiniBar,
  NODE_ITEM_ACTIVE_CLASS,
  NODE_ITEM_CLASS,
  NODE_META_CLASS,
  NODE_NAME_CLASS,
  NODE_TEXT_CLASS,
  PAGE_CLASS,
  SIDEBAR_HEALTH_LABEL,
  STATE_COLOR,
  sidebarHealth,
} from "./cloudHostsShared";

export function CloudHostsView() {
  const {
    status,
    busy,
    handleExpire,
    refreshCredential,
    regions,
    regionCounts,
    selectedRegions,
    setSelectedRegions,
    authorized,
    revalidating,
    t,
    loading,
    loadInstances,
    selected,
    loadMetrics,
    range,
    aiOpen,
    setAiOpen,
    setAuthOpen,
    sidebarOpen,
    filteredInstances,
    keyword,
    setKeyword,
    setSelected,
    setActiveTab,
    runningCount,
    stoppedCount,
    clusterMetrics,
    metricsSampledAt,
    instances,
    toggleSidebar,
    activeTab,
    scopeFiltered,
    nodeRows,
    nodeView,
    switchNodeView,
    runAction,
    boardMetric,
    setBoardMetric,
    clusterTrend,
    trendLoading,
    metrics,
    metricsLoading,
    metricsRefreshing,
    setRange,
    clusterLoading,
    clusterNodes,
    hotNodes,
    opsAgentId,
    opsEnsuring,
    opsExpertError,
    isVisible,
  } = useCloudHostsContext();

  return (
    <div className={PAGE_CLASS}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Space wrap>
          {status?.authorized ? (
            <CredentialBadge
              status={status}
              busy={busy}
              onExpire={handleExpire}
              onRenew={() => void refreshCredential()}
            />
          ) : null}
          <RegionPicker
            regions={regions}
            counts={regionCounts}
            value={selectedRegions}
            onChange={setSelectedRegions}
            disabled={!authorized}
          />
          {revalidating ? (
            <span className="inline-flex flex-none items-center gap-1 text-xs text-muted-foreground">
              <Spin size="small" /> {t("cloud.syncing", "同步中")}
            </span>
          ) : null}
          <Button
            icon={<RefreshCw size={14} />}
            loading={loading}
            disabled={!authorized}
            onClick={() => {
              void loadInstances(undefined, { force: true });
              if (selected) void loadMetrics(selected, range, { force: true });
            }}
          >
            {t("cloud.refresh")}
          </Button>
        </Space>
        <Space>
          <Button
            icon={<Sparkles size={14} />}
            type={aiOpen ? "primary" : "default"}
            onClick={() => setAiOpen((value) => !value)}
          >
            {t("cloud.aiAssistant")}
          </Button>
          {authorized ? (
            <Button
              icon={<KeyRound size={14} />}
              onClick={() => setAuthOpen(true)}
            >
              {t("cloud.manageAuth")}
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<LogIn size={14} />}
              onClick={() => setAuthOpen(true)}
            >
              {t("cloud.authorize")}
            </Button>
          )}
        </Space>
      </div>

      {!authorized ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          <StreamSetupGuide
            className="flex-1"
            wide
            plain
            icon={<OctopEmptyMascot />}
            title={t("cloud.emptyGuideTitle")}
            description={t("cloud.emptyGuideDesc")}
            steps={[
              {
                label: t("cloud.emptyGuideStepLogin"),
                detail: t("cloud.emptyGuideStepLoginDetail"),
              },
              {
                label: t("cloud.emptyGuideStepCode"),
                detail: t("cloud.emptyGuideStepCodeDetail"),
              },
              {
                label: t("cloud.emptyGuideStepImport"),
                detail: t("cloud.emptyGuideStepImportDetail"),
              },
            ]}
            notice={
              <p className="m-0 inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--info)_28%,transparent)] bg-[color-mix(in_srgb,var(--info)_10%,transparent)] px-3 py-1.5 text-xs leading-normal text-info">
                <Info size={14} strokeWidth={2} />
                <span>{t("cloud.tencentOnlyHint")}</span>
              </p>
            }
            primaryAction={{
              label: t("cloud.authorize"),
              onClick: () => setAuthOpen(true),
              icon: <LogIn size={14} />,
            }}
          />
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-row gap-3.5">
            {sidebarOpen ? (
              <aside className="relative flex min-h-0 flex-[0_0_196px] flex-col gap-2.5 border-r border-border pr-3">
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-xs text-muted-foreground">
                    {t("cloud.nodeRange")}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filteredInstances.length}
                  </span>
                </div>
                <Input
                  size="small"
                  allowClear
                  value={keyword}
                  prefix={<Search size={13} />}
                  placeholder={t("cloud.searchNode")}
                  onChange={(event) => setKeyword(event.target.value)}
                />
                <div className="cloud-hosts-scroll-sm flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                  <button
                    type="button"
                    className={
                      selected ? NODE_ITEM_CLASS : NODE_ITEM_ACTIVE_CLASS
                    }
                    aria-current={selected ? undefined : "true"}
                    onClick={() => {
                      setSelected(null);
                      setActiveTab("nodes");
                    }}
                  >
                    <span className="inline-flex h-4 w-4 flex-none items-center justify-center text-xs opacity-50">
                      ▦
                    </span>
                    <span className={NODE_TEXT_CLASS}>
                      <span className={NODE_NAME_CLASS}>
                        {t("cloud.allNodes")}
                      </span>
                      <span className={NODE_META_CLASS}>
                        {t("cloud.kpiRunning")} {runningCount} ·{" "}
                        {t("cloud.kpiStopped")} {stoppedCount}
                      </span>
                    </span>
                  </button>
                  {filteredInstances.length ? (
                    filteredInstances.map((row) => {
                      const active =
                        selected?.instance_id === row.instance_id &&
                        selected?.region === row.region;
                      const health = sidebarHealth(
                        row.state,
                        clusterMetrics[row.instance_id],
                        metricsSampledAt > 0,
                      );
                      return (
                        <button
                          key={`${row.region}:${row.instance_id}`}
                          type="button"
                          className={
                            active ? NODE_ITEM_ACTIVE_CLASS : NODE_ITEM_CLASS
                          }
                          onClick={() => {
                            setSelected(row);
                            setActiveTab("nodes");
                          }}
                        >
                          <span
                            className="h-1.5 w-1.5 flex-none rounded-full bg-(--muted-foreground) data-[health=abnormal]:bg-[#e6862a] data-[health=abnormal]:shadow-[0_0_0_3px_rgba(230,134,42,0.18)] data-[health=alert]:bg-[#df5665] data-[health=alert]:shadow-[0_0_0_3px_rgba(223,86,101,0.16)] data-[health=healthy]:bg-[#10b981] data-[health=healthy]:shadow-[0_0_0_3px_rgba(16,185,129,0.15)]"
                            data-health={health}
                            title={SIDEBAR_HEALTH_LABEL[health]}
                          />
                          <span className={NODE_TEXT_CLASS}>
                            <span className={NODE_NAME_CLASS}>{row.name}</span>
                            <span className={NODE_META_CLASS}>
                              {row.private_ips[0] ||
                                row.public_ips[0] ||
                                row.instance_id}
                            </span>
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <span className="px-1 py-4 text-center text-xs text-muted-foreground">
                      {instances.length
                        ? t("cloud.searchEmpty")
                        : t("cloud.emptyNoInstance")}
                    </span>
                  )}
                </div>
                <RailEdgeControl
                  expanded
                  side="end"
                  onToggle={toggleSidebar}
                  label={t("cloud.collapseSidebar")}
                />
              </aside>
            ) : null}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-row items-stretch">
              {sidebarOpen ? null : (
                <RailEdgeControl
                  expanded={false}
                  side="start"
                  showLine={false}
                  className="right-auto! left-1! [&>button]:pointer-events-auto [&>button]:opacity-100"
                  onToggle={toggleSidebar}
                  label={t("cloud.expandSidebar")}
                />
              )}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 **:data-[slot=tabs-header]:mb-0">
                <div className="flex flex-none items-center gap-1.5 **:data-[slot=tabs]:min-w-0 **:data-[slot=tabs]:flex-1">
                  <Tabs
                    size="small"
                    activeKey={activeTab}
                    onChange={(key) =>
                      setActiveTab(key as "overview" | "nodes")
                    }
                    items={[
                      { key: "overview", label: t("cloud.tabOverview") },
                      { key: "nodes", label: t("cloud.tabNodes") },
                    ]}
                  />
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-hidden">
                  {scopeFiltered ? (
                    <div className="flex flex-none items-center gap-1.5 rounded-(--sc-radius) bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
                      <Search size={13} />
                      <span>
                        {t("cloud.scopeFiltered", {
                          keyword: keyword.trim(),
                          shown: filteredInstances.length,
                          total: instances.length,
                        })}
                      </span>
                    </div>
                  ) : null}
                  <div
                    className={
                      activeTab === "nodes" && !selected
                        ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
                        : "hidden!"
                    }
                  >
                    <NodeStatusSummary
                      rows={nodeRows}
                      right={
                        <Segmented
                          size="small"
                          value={nodeView}
                          onChange={(value) =>
                            switchNodeView(value as "card" | "table")
                          }
                          options={[
                            { label: t("cloud.viewCard"), value: "card" },
                            { label: t("cloud.viewTable"), value: "table" },
                          ]}
                        />
                      }
                    />
                    {nodeView === "card" ? (
                      <NodeGrid
                        rows={nodeRows}
                        onSelect={(node) => {
                          const target = filteredInstances.find(
                            (row) =>
                              `${row.region}:${row.instance_id}` === node.id,
                          );
                          if (target) setSelected(target);
                        }}
                      />
                    ) : (
                      <div className="cloud-hosts-scroll min-h-0 flex-1 overflow-auto rounded-(--sc-radius) border border-border scrollbar-gutter-stable [&_.octop-table-cell]:whitespace-nowrap">
                        <Table<Instance>
                          size="small"
                          rowKey={(row) => `${row.region}:${row.instance_id}`}
                          dataSource={filteredInstances}
                          loading={loading}
                          pagination={{
                            defaultPageSize: 20,
                            showSizeChanger: true,
                          }}
                          scroll={{ x: "max-content" }}
                          rowClassName={(row) =>
                            selected?.instance_id === row.instance_id &&
                            selected?.region === row.region
                              ? "[&_td]:!bg-[color-mix(in_srgb,var(--sc-accent)_9%,transparent)]"
                              : ""
                          }
                          onRow={(row) => ({
                            onClick: () => setSelected(row),
                            style: { cursor: "pointer" },
                          })}
                          columns={[
                            {
                              title: t("cloud.colName"),
                              dataIndex: "name",
                              width: 220,
                              render: (value: string, row) => (
                                <div className="flex max-w-65 min-w-42 flex-col gap-px leading-[1.4] [&_span]:truncate [&_span]:text-xs [&_span]:text-muted-foreground [&_strong]:truncate">
                                  <strong>{value || "未命名"}</strong>
                                  <span className={MONO_CLASS}>
                                    {row.instance_id}
                                  </span>
                                </div>
                              ),
                            },
                            {
                              title: t("cloud.colRegion"),
                              width: 170,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {`${row.region} / ${row.zone || "-"}`}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colState"),
                              width: 110,
                              render: (_, row) => (
                                <Tag
                                  color={STATE_COLOR[row.state] || "default"}
                                >
                                  {row.state || "UNKNOWN"}
                                </Tag>
                              ),
                            },
                            {
                              title: t("cloud.colSpec"),
                              width: 130,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {`${row.cpu} 核 / ${row.memory_gb} GB`}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colAddress"),
                              width: 170,
                              render: (_, row) => (
                                <span className={MONO_CLASS}>
                                  {row.public_ips[0] ||
                                    row.private_ips[0] ||
                                    "—"}
                                </span>
                              ),
                            },
                            {
                              title: t("cloud.colOS"),
                              width: 180,
                              ellipsis: true,
                              dataIndex: "os_name",
                            },
                            {
                              title: t("cloud.colActions"),
                              width: 150,
                              render: (_, row) => (
                                <Space
                                  size={4}
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <Popconfirm
                                    title={t("cloud.confirmStart")}
                                    onConfirm={() =>
                                      void runAction(row, "start")
                                    }
                                    disabled={row.state === "RUNNING"}
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      icon={<PlayCircle size={15} />}
                                      disabled={row.state === "RUNNING"}
                                    />
                                  </Popconfirm>
                                  <Popconfirm
                                    title={t("cloud.confirmStop")}
                                    onConfirm={() =>
                                      void runAction(row, "stop")
                                    }
                                    disabled={row.state === "STOPPED"}
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      danger
                                      icon={<PauseCircle size={15} />}
                                      disabled={row.state === "STOPPED"}
                                    />
                                  </Popconfirm>
                                  <Popconfirm
                                    title={t("cloud.confirmReboot")}
                                    onConfirm={() =>
                                      void runAction(row, "reboot")
                                    }
                                  >
                                    <Button
                                      size="small"
                                      type="text"
                                      icon={<RotateCcw size={15} />}
                                    />
                                  </Popconfirm>
                                </Space>
                              ),
                            },
                          ]}
                        />
                      </div>
                    )}
                  </div>

                  <div
                    className={
                      activeTab === "nodes"
                        ? "hidden!"
                        : "flex min-h-0 flex-1 flex-col overflow-hidden"
                    }
                  >
                    <CloudOverviewBoard
                      instances={filteredInstances as BoardInstance[]}
                      clusterMetrics={clusterMetrics}
                      regions={regions}
                      metric={boardMetric}
                      onMetricChange={setBoardMetric}
                      onSelectNode={(row) => {
                        setSelected(row as Instance);
                        setActiveTab("nodes");
                      }}
                      trend={clusterTrend.points}
                      trendSampled={clusterTrend.sampled}
                      trendTotal={clusterTrend.total}
                      trendLoading={trendLoading}
                      sampledAt={clusterTrend.sampled_at || metricsSampledAt}
                    />
                  </div>
                  <div
                    className={
                      activeTab === "nodes" && selected
                        ? "cloud-hosts-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain border-t border-border pt-3.5 pr-2.5 scrollbar-gutter-stable"
                        : "hidden!"
                    }
                  >
                    {activeTab === "nodes" && selected ? (
                      <NodeDetailView
                        instance={selected}
                        series={metrics?.series ?? {}}
                        loading={metricsLoading}
                        refreshing={metricsRefreshing}
                        range={range}
                        onRangeChange={(value) =>
                          setRange(value as MetricRange)
                        }
                        onBack={() => setSelected(null)}
                      />
                    ) : (
                      <>
                        <Spin spinning={clusterLoading}>
                          <ClusterDashboard nodes={clusterNodes} />
                        </Spin>
                        <div className="text-[13px] font-semibold text-foreground">
                          {t("cloud.hotNodes")}
                        </div>
                        <Table<Instance>
                          size="small"
                          rowKey={(row) => `${row.region}:${row.instance_id}`}
                          dataSource={hotNodes.map((item) => item.row)}
                          loading={clusterLoading}
                          pagination={false}
                          scroll={{ x: 780 }}
                          onRow={(row) => ({
                            onClick: () => {
                              setSelected(row);
                              setActiveTab("nodes");
                            },
                            style: { cursor: "pointer" },
                          })}
                          columns={[
                            {
                              title: t("cloud.colName"),
                              render: (_, row) => (
                                <Space direction="vertical" size={0}>
                                  <Typography.Text strong>
                                    {row.name}
                                  </Typography.Text>
                                  <Typography.Text
                                    type="secondary"
                                    className={MONO_CLASS}
                                  >
                                    {row.private_ips[0] ||
                                      row.public_ips[0] ||
                                      row.instance_id}
                                  </Typography.Text>
                                </Space>
                              ),
                            },
                            {
                              title: "CPU",
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={clusterMetrics[row.instance_id]?.cpu}
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricMem"),
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={clusterMetrics[row.instance_id]?.mem}
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricDisk"),
                              width: 150,
                              render: (_, row) => (
                                <MiniBar
                                  value={
                                    clusterMetrics[row.instance_id]?.disk_usage
                                  }
                                />
                              ),
                            },
                            {
                              title: t("cloud.metricLoad"),
                              width: 120,
                              render: (_, row) => {
                                const load =
                                  clusterMetrics[row.instance_id]?.load;
                                return (
                                  <span className={MONO_CLASS}>
                                    {load == null
                                      ? "—"
                                      : `${load.toFixed(2)} / ${row.cpu}`}
                                  </span>
                                );
                              },
                            },
                            {
                              title: t("cloud.colState"),
                              width: 110,
                              render: (_, row) => (
                                <Tag
                                  color={STATE_COLOR[row.state] || "default"}
                                >
                                  {row.state || "UNKNOWN"}
                                </Tag>
                              ),
                            },
                          ]}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>
              {aiOpen ? (
                <CloudAiPanel
                  instance={selected}
                  preferredAgentId={opsAgentId}
                  expertEnsuring={opsEnsuring}
                  expertError={opsExpertError}
                  hidden={!isVisible}
                  onClose={() => setAiOpen(false)}
                />
              ) : null}
            </div>
          </div>
        </>
      )}

      <CloudAuthModal />
    </div>
  );
}
