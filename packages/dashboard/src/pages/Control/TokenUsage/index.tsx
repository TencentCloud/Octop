/**
 * Token Usage Studio — four-view account & admin token analytics.
 *
 * Views:
 *   - overview : Codex-inspired 5-cell KPI bar + 52-week 4-mode activity calendar + Top models & Insights
 *   - requests : Default flagship view — 4 Hero KPIs + 5-segment anatomy + dual-mode precision trend + source filter strip + paginated ledger
 *   - sessions : Focused session breakdown (expert/channel, top sessions, high-frequency tool latency, recent sessions)
 *   - context  : Expert context health scorecards + session watermark sawtooth compaction curves
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, DatePicker, Select, Spin, cn } from "@octop/ui";
import dayjs, { type Dayjs } from "dayjs";
import {
  Activity,
  Download,
  Layers,
  LayoutGrid,
  MessageSquare,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import PageShell from "@/layouts/PageShell";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useUserRole } from "@/hooks/useUserRole";
import { useAgent } from "@/context/AgentContext";
import { useTheme } from "@/context/ThemeContext";
import { brandPrimary } from "@/styles/themePalettes";
import { message } from "@/utils/message";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { usageApi, type UsageQueryScope } from "@/api/modules/usage";
import type {
  UsageContextResponse,
  UsageLedgerResponse,
  UsageOverviewResponse,
  UsageSessionSort,
  UsageSessionsResponse,
  UsageSourceFilter,
  UsageSplitBy,
  UsageUserOption,
  UsageViewTab,
} from "@/api/types/usage";
import { ContextView } from "./components/ContextView";
import { OverviewView } from "./components/OverviewView";
import { RequestsView } from "./components/RequestsView";
import { SessionsView } from "./components/SessionsView";
import {
  PILL_BTN_ACTIVE_CLASS,
  PILL_BTN_BASE_CLASS,
  PILL_BTN_INACTIVE_CLASS,
} from "./tokenUsageStyles";

const { RangePicker } = DatePicker;

const WINDOW_PRESETS = [
  "today",
  "last_7d",
  "last_30d",
  "this_month",
  "all",
] as const;

type WindowPreset = (typeof WINDOW_PRESETS)[number];

const DEFAULT_LEDGER_PAGE_SIZE = 10;

const VIEW_NAV_BTN_BASE_CLASS =
  "inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 px-2.75 text-[13px] whitespace-nowrap transition-[background,color,box-shadow] duration-120";
const VIEW_NAV_BTN_ACTIVE_CLASS =
  "bg-card font-semibold text-foreground shadow-xs";
const VIEW_NAV_BTN_INACTIVE_CLASS =
  "bg-transparent font-medium text-muted-foreground hover:text-foreground";
const FILTER_SELECT_CLASS =
  "w-28 min-w-25 max-w-31 max-sm:w-full max-sm:max-w-full";
const FILTER_SELECT_WIDE_CLASS =
  "w-31 min-w-28 max-w-34 max-sm:w-full max-sm:max-w-full";

export default function TokenUsagePage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || "zh";
  const isMobile = useIsMobile();
  const userRole = useUserRole();
  const isAdmin = userRole === "admin";
  const { agents: liveAgents } = useAgent((state) => ({
    agents: state.agents,
  }));
  const { mode, palette, customColor } = useTheme();
  const isDark = mode === "dark";
  const brandColor = brandPrimary(palette, isDark, customColor);

  // Navigation & global filter state
  const [activeTab, setActiveTab] = useState<UsageViewTab>("requests");
  const [windowPreset, setWindowPreset] = useState<WindowPreset | "custom">(
    "last_30d",
  );
  const [customRange, setCustomRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<UsageSourceFilter>("all");
  const [splitBy, setSplitBy] = useState<UsageSplitBy>("model");

  // Sub-view controls
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerPageSize, setLedgerPageSize] = useState(
    DEFAULT_LEDGER_PAGE_SIZE,
  );
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [sessionSort, setSessionSort] = useState<UsageSessionSort>("tokens");
  const [sessionSearch, setSessionSearch] = useState("");

  // Admin user options
  const [users, setUsers] = useState<UsageUserOption[]>([]);

  // Data payloads
  const [overviewData, setOverviewData] =
    useState<UsageOverviewResponse | null>(null);
  const [ledgerData, setLedgerData] = useState<UsageLedgerResponse | null>(
    null,
  );
  const [sessionsData, setSessionsData] =
    useState<UsageSessionsResponse | null>(null);
  const [contextData, setContextData] = useState<UsageContextResponse | null>(
    null,
  );

  // Loading & error flags
  const [loadingMain, setLoadingMain] = useState(true);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sequence counters prevent out-of-order stale responses
  const mainReqRef = useRef(0);
  const ledgerReqRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const windowParam = useMemo(() => {
    if (windowPreset === "custom" && customRange) {
      const [start, end] = customRange;
      return `range:${start.format("YYYY-MM-DD")}:${end.format("YYYY-MM-DD")}`;
    }
    return windowPreset === "custom" ? "last_30d" : windowPreset;
  }, [windowPreset, customRange]);

  const scope = useMemo<UsageQueryScope>(
    () => ({
      isAdmin,
      window: windowParam,
      userId: isAdmin ? selectedUserId : null,
      agentId: selectedAgentId,
      source: sourceFilter,
      model: selectedModel,
    }),
    [
      isAdmin,
      windowParam,
      selectedUserId,
      selectedAgentId,
      sourceFilter,
      selectedModel,
    ],
  );

  // Load admin user list once
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    usageApi
      .listUsers()
      .then((list) => {
        if (alive) setUsers(list);
      })
      .catch(() => {
        // Non-blocking: admin can still view all-user aggregate
      });
    return () => {
      alive = false;
    };
  }, [isAdmin]);

  // Fetch active tab main data
  useEffect(() => {
    const reqId = ++mainReqRef.current;
    setLoadingMain(true);
    setErrorMsg(null);

    const run = async () => {
      try {
        if (activeTab === "overview" || activeTab === "requests") {
          const res = await usageApi.getOverview(scope, splitBy);
          if (reqId !== mainReqRef.current) return;
          setOverviewData(res);
        } else if (activeTab === "sessions") {
          const res = await usageApi.getSessions(scope, {
            sortBy: sessionSort,
            query: sessionSearch || undefined,
            limit: 100,
          });
          if (reqId !== mainReqRef.current) return;
          setSessionsData(res);
        } else {
          const res = await usageApi.getContext(scope);
          if (reqId !== mainReqRef.current) return;
          setContextData(res);
        }
      } catch (err) {
        if (reqId !== mainReqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqId === mainReqRef.current) setLoadingMain(false);
      }
    };

    void run();
  }, [activeTab, scope, splitBy, sessionSort, sessionSearch]);

  // Fetch paginated ledger when on Requests tab
  useEffect(() => {
    if (activeTab !== "requests") return;
    const reqId = ++ledgerReqRef.current;
    setLoadingLedger(true);

    usageApi
      .getLedger(scope, {
        query: ledgerSearch || undefined,
        limit: ledgerPageSize,
        offset: (ledgerPage - 1) * ledgerPageSize,
      })
      .then((res) => {
        if (reqId === ledgerReqRef.current) setLedgerData(res);
      })
      .catch(() => {
        // Primary error banner is handled by overview fetch
      })
      .finally(() => {
        if (reqId === ledgerReqRef.current) setLoadingLedger(false);
      });
  }, [activeTab, scope, ledgerPage, ledgerPageSize, ledgerSearch]);

  // Reset pagination when global filters change
  useEffect(() => {
    setLedgerPage(1);
  }, [scope, ledgerSearch]);

  const handleExport = useCallback(async () => {
    setExporting(true);
    try {
      const result = await usageApi.exportXlsx(scope);
      const safeWindow = windowParam.replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `${t("tokenUsage.exportFilenamePrefix")}_${safeWindow}.xlsx`;
      saveBlobAsFile(result.blob, filename);
      if (result.truncated) {
        message.warning(
          t("tokenUsage.studio.exportTruncatedNotice", {
            exported: result.exportedRows.toLocaleString(),
            total: result.totalRows.toLocaleString(),
          }),
        );
      }
    } catch {
      message.error(t("tokenUsage.exportFailed"));
    } finally {
      setExporting(false);
    }
  }, [scope, windowParam, t]);

  // Merge live agents + deleted snapshot agents from overview filter_options
  const agentOptions = useMemo(() => {
    const map = new Map<string, { label: string; deleted: boolean }>();
    for (const a of liveAgents) {
      map.set(a.agent_id, { label: a.name || a.agent_id, deleted: false });
    }
    for (const opt of overviewData?.filter_options.agents ?? []) {
      if (!map.has(opt.id)) {
        map.set(opt.id, { label: opt.name || opt.id, deleted: opt.deleted });
      }
    }
    return [
      { value: "__all__", label: t("tokenUsage.allExperts") },
      ...Array.from(map.entries())
        .sort(
          (a, b) =>
            Number(a[1].deleted) - Number(b[1].deleted) ||
            a[1].label.localeCompare(b[1].label),
        )
        .map(([id, info]) => ({
          value: id,
          label: info.deleted
            ? `${info.label} (${t("tokenUsage.studio.deletedBadge")})`
            : info.label,
        })),
    ];
  }, [liveAgents, overviewData?.filter_options.agents, t]);

  const modelOptions = useMemo(() => {
    const models = overviewData?.filter_options.models ?? [];
    return [
      { value: "__all__", label: t("tokenUsage.studio.allModels") },
      ...models.map((m) => ({ value: m, label: m })),
    ];
  }, [overviewData?.filter_options.models, t]);

  const userOptions = useMemo(
    () => [
      { value: -1, label: t("tokenUsage.allUsers") },
      ...users.map((u) => ({
        value: u.id,
        label: u.display_name
          ? `${u.display_name} (@${u.username})`
          : u.username,
      })),
    ],
    [users, t],
  );

  const navItems: {
    key: UsageViewTab;
    label: string;
    icon: React.ReactNode;
  }[] = [
    {
      key: "overview",
      label: t("tokenUsage.studio.tabs.overview"),
      icon: <LayoutGrid size={14} />,
    },
    {
      key: "requests",
      label: t("tokenUsage.studio.tabs.requests"),
      icon: <Activity size={14} />,
    },
    {
      key: "sessions",
      label: t("tokenUsage.studio.tabs.sessions"),
      icon: <MessageSquare size={14} />,
    },
    {
      key: "context",
      label: t("tokenUsage.studio.tabs.context"),
      icon: <Layers size={14} />,
    },
  ];

  const windowLabels: Record<WindowPreset, string> = {
    today: t("tokenUsage.today"),
    last_7d: t("tokenUsage.last7d"),
    last_30d: t("tokenUsage.last30d"),
    this_month: t("tokenUsage.thisMonth"),
    all: t("tokenUsage.allTime"),
  };

  return (
    <PageShell
      title={t("tokenUsage.title")}
      subtitle={t("tokenUsage.studio.pageSubtitle")}
      fill
      bottomGap={0}
      actions={
        <Button
          icon={<Download size={15} />}
          loading={exporting}
          onClick={handleExport}
        >
          {t("tokenUsage.exportExcel")}
        </Button>
      }
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-hidden pb-0 max-md:gap-2.5">
        {/* Sticky Studio Command Bar: 4-view pill nav + Time window + Scope filters */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3.5 gap-y-2.5">
          <nav
            className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-[9px] border border-border bg-muted p-0.75 max-sm:w-full max-sm:overflow-x-auto"
            aria-label="Token usage views"
          >
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={cn(
                  VIEW_NAV_BTN_BASE_CLASS,
                  activeTab === item.key
                    ? VIEW_NAV_BTN_ACTIVE_CLASS
                    : VIEW_NAV_BTN_INACTIVE_CLASS,
                )}
                onClick={() => setActiveTab(item.key)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
            <div
              className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-muted p-0.75 max-sm:max-w-full max-sm:overflow-x-auto"
              role="group"
              aria-label="Time window"
            >
              {WINDOW_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={cn(
                    PILL_BTN_BASE_CLASS,
                    windowPreset === preset
                      ? PILL_BTN_ACTIVE_CLASS
                      : PILL_BTN_INACTIVE_CLASS,
                  )}
                  onClick={() => {
                    setWindowPreset(preset);
                    setCustomRange(null);
                  }}
                >
                  {windowLabels[preset]}
                </button>
              ))}
            </div>

            {!isMobile && (
              <>
                <RangePicker
                  className="w-49"
                  value={customRange}
                  allowClear
                  placeholder={[
                    t("tokenUsage.rangeStart"),
                    t("tokenUsage.rangeEnd"),
                  ]}
                  disabledDate={(d) => d.isAfter(dayjs(), "day")}
                  onChange={(vals) => {
                    if (vals && vals[0] && vals[1]) {
                      setCustomRange([vals[0], vals[1]]);
                      setWindowPreset("custom");
                    } else {
                      setCustomRange(null);
                      setWindowPreset("last_30d");
                    }
                  }}
                />

                {isAdmin && (
                  <Select
                    className={FILTER_SELECT_CLASS}
                    value={selectedUserId ?? -1}
                    options={userOptions}
                    showSearch
                    optionFilterProp="label"
                    onChange={(v) => setSelectedUserId(v === -1 ? null : v)}
                  />
                )}

                <Select
                  className={FILTER_SELECT_CLASS}
                  value={selectedAgentId ?? "__all__"}
                  options={agentOptions}
                  showSearch
                  optionFilterProp="label"
                  onChange={(v) =>
                    setSelectedAgentId(v === "__all__" ? null : v)
                  }
                />

                {activeTab !== "context" && (
                  <Select
                    className={FILTER_SELECT_WIDE_CLASS}
                    value={selectedModel ?? "__all__"}
                    options={modelOptions}
                    showSearch
                    optionFilterProp="label"
                    onChange={(v) =>
                      setSelectedModel(v === "__all__" ? null : v)
                    }
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div
          ref={bodyRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-x-hidden overflow-y-auto pr-1.5 pb-1 max-md:gap-2.5 max-md:pr-1"
        >
          {errorMsg && (
            <Alert
              type="error"
              showIcon
              message={errorMsg}
              className="rounded-[10px]"
            />
          )}

          {loadingMain &&
          ((activeTab === "overview" && !overviewData) ||
            (activeTab === "requests" && !overviewData) ||
            (activeTab === "sessions" && !sessionsData) ||
            (activeTab === "context" && !contextData)) ? (
            <div className="flex min-h-65 flex-1 items-center justify-center">
              <Spin size="default" />
            </div>
          ) : (
            <Spin spinning={loadingMain}>
              {activeTab === "overview" && overviewData && (
                <OverviewView
                  data={overviewData}
                  activeSource={sourceFilter}
                  onSourceChange={setSourceFilter}
                  brandColor={brandColor}
                  isDark={isDark}
                  locale={locale}
                />
              )}

              {activeTab === "requests" && overviewData && (
                <RequestsView
                  data={overviewData}
                  ledger={ledgerData}
                  ledgerLoading={loadingLedger}
                  ledgerPage={ledgerPage}
                  ledgerPageSize={ledgerPageSize}
                  ledgerSearch={ledgerSearch}
                  splitBy={splitBy}
                  activeSource={sourceFilter}
                  isAdmin={isAdmin}
                  brandColor={brandColor}
                  isDark={isDark}
                  locale={locale}
                  onSplitByChange={setSplitBy}
                  onSourceChange={setSourceFilter}
                  onLedgerSearchChange={setLedgerSearch}
                  onLedgerPageChange={(nextPage, nextSize) => {
                    if (nextSize !== ledgerPageSize) {
                      setLedgerPageSize(nextSize);
                      setLedgerPage(1);
                    } else {
                      setLedgerPage(nextPage);
                    }
                  }}
                />
              )}

              {activeTab === "sessions" && sessionsData && (
                <SessionsView
                  data={sessionsData}
                  sortBy={sessionSort}
                  searchQuery={sessionSearch}
                  brandColor={brandColor}
                  isDark={isDark}
                  locale={locale}
                  onSortChange={setSessionSort}
                  onSearchChange={setSessionSearch}
                />
              )}

              {activeTab === "context" && contextData && (
                <ContextView
                  data={contextData}
                  brandColor={brandColor}
                  isDark={isDark}
                  locale={locale}
                />
              )}
            </Spin>
          )}
        </div>

        <div className="mt-0 mb-0 shrink-0 border-t border-border pt-2.5 pb-[calc(12px+env(safe-area-inset-bottom,0px))] text-center text-[11.5px] text-muted-foreground max-md:pt-2 max-md:pb-[calc(10px+env(safe-area-inset-bottom,0px))]">
          {t("tokenUsage.studio.disclaimer")}
        </div>
      </div>
    </PageShell>
  );
}
