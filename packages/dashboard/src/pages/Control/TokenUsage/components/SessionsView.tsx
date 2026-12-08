import { useEffect, useMemo, useState } from "react";
import { Empty, Input, Pagination } from "@/ui";
import { cn } from "@octop/ui";
import { Search, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  UsageSessionItem,
  UsageSessionSort,
  UsageSessionsResponse,
} from "../../../../api/types/usage";
import { useServerTimezone } from "../../../../hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "../../../../utils/formatMessageTime";
import { useToolDisplayNames } from "../../../Chat/hooks/toolDisplayNames";
import { formatCompactCount, formatExactCount } from "../formatUsageCount";
import {
  CARD_HEADER_CLASS,
  CARD_SUB_CLASS,
  CARD_TITLE_CLASS,
  CELL_FLEX_CLASS,
  CHANNEL_CHIP_CLASS,
  DELETED_TAG_CLASS,
  EMPTY_TABLE_BOX_CLASS,
  HERO_CARD_CLASS,
  HERO_KPI_GRID_CLASS,
  INLINE_ICON_CLASS,
  KPI_LABEL_CLASS,
  KPI_SUB_CLASS,
  KPI_VALUE_HERO_CLASS,
  LEDGER_FOOTER_CLASS,
  LEDGER_SEARCH_WRAP_CLASS,
  LEGEND_DOT_CLASS,
  MODEL_DIST_LIST_CLASS,
  MODEL_DIST_ROW_CLASS,
  MONO_MUTED_CLASS,
  MONO_NUM_CLASS,
  MONO_NUM_STRONG_CLASS,
  MUTED_TINY_CLASS,
  NUM_COL_CLASS,
  PILL_BTN_ACTIVE_CLASS,
  PILL_BTN_BASE_CLASS,
  PILL_BTN_INACTIVE_CLASS,
  PILL_GROUP_CARD_CLASS,
  RANK_BAR_FILL_CLASS,
  RANK_BAR_TRACK_CLASS,
  RANK_EMPTY_CLASS,
  RANK_LABEL_WRAP_CLASS,
  RANK_NAME_TEXT_CLASS,
  RANK_PCT_CLASS,
  RANK_ROW_TOP_CLASS,
  RANK_VALUE_GROUP_CLASS,
  SEARCH_ICON_CLASS,
  SESSION_FALLBACK_TITLE_CLASS,
  STUDIO_TABLE_CLASS,
  SURFACE_CARD_CLASS,
  TABLE_SCROLL_WRAP_CLASS,
  THREAD_SHORT_TAG_CLASS,
  TRUNCATE_NAME_CLASS,
  TWO_COL_GRID_CLASS,
  VIEW_STACK_CLASS,
} from "../tokenUsageStyles";
import {
  buildSeriesPalette,
  formatDurationMs,
  shortThreadTag,
} from "../utils/chartMath";

const NUM_CELL_CLASS = cn(NUM_COL_CLASS, MONO_NUM_CLASS);
const NUM_CELL_STRONG_CLASS = cn(NUM_COL_CLASS, MONO_NUM_STRONG_CLASS);

interface SessionsViewProps {
  data: UsageSessionsResponse;
  sortBy: UsageSessionSort;
  searchQuery: string;
  brandColor: string;
  isDark: boolean;
  locale: string;
  onSortChange: (next: UsageSessionSort) => void;
  onSearchChange: (q: string) => void;
}

export function SessionsView({
  data,
  sortBy,
  searchQuery,
  brandColor,
  isDark,
  locale,
  onSortChange,
  onSearchChange,
}: SessionsViewProps) {
  const { t } = useTranslation();
  const serverTimezone = useServerTimezone();
  const toolLabelOf = useToolDisplayNames();
  const [distTab, setDistTab] = useState<"expert" | "channel">("expert");

  const formatToolDisplayName = (rawName: string): string => {
    const clean = rawName.trim();
    if (!clean || clean === "tool") {
      return t("tokenUsage.studio.sessions.unnamedTool");
    }
    const direct = toolLabelOf(clean);
    if (direct !== clean) return direct;
    // Connector / MCP tool names look like "kdocs__01M8...__search_docs" -> resolve tail action cleanly
    const parts = clean.split("__").filter(Boolean);
    if (parts.length >= 2) {
      const action = parts[parts.length - 1];
      const actionLabel = toolLabelOf(action);
      if (actionLabel !== action) return actionLabel;
      const readable = action.replace(/[_-]+/g, " ");
      return `${parts[0]} · ${readable}`;
    }
    return clean;
  };
  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const [recentPage, setRecentPage] = useState(1);
  const [recentPageSize, setRecentPageSize] = useState(10);

  const palette = useMemo(
    () => buildSeriesPalette(brandColor, isDark),
    [brandColor, isDark],
  );
  const {
    kpis,
    by_expert: byExpert,
    by_channel: byChannel,
    top_sessions: topSessions,
    tools,
    recent_sessions: recentSessions,
    recent_total: recentTotal,
  } = data;

  useEffect(() => {
    setRecentPage(1);
  }, [recentSessions]);

  const pagedRecent = useMemo(() => {
    const start = (recentPage - 1) * recentPageSize;
    return recentSessions.slice(start, start + recentPageSize);
  }, [recentSessions, recentPage, recentPageSize]);

  const distList = distTab === "expert" ? byExpert : byChannel;

  const renderSessionTitle = (s: UsageSessionItem, compactClass: string) => {
    const hasTitle = Boolean(s.title && s.title.trim());
    if (hasTitle) {
      return (
        <span className={compactClass} title={s.title}>
          {s.title}
        </span>
      );
    }
    const fallbackLabel = s.thread_deleted
      ? t("tokenUsage.studio.sessions.deletedSession")
      : t("tokenUsage.studio.sessions.untitledSession");
    const shortId = shortThreadTag(s.thread_id);
    return (
      <span
        className={CELL_FLEX_CLASS}
        title={`${fallbackLabel} (${s.thread_id})`}
      >
        <span className={cn(compactClass, SESSION_FALLBACK_TITLE_CLASS)}>
          {fallbackLabel}
        </span>
        {shortId && <span className={THREAD_SHORT_TAG_CLASS}>{shortId}</span>}
      </span>
    );
  };

  return (
    <div className={VIEW_STACK_CLASS}>
      {/* 4 Session KPI Cards */}
      <div className={HERO_KPI_GRID_CLASS}>
        <div className={HERO_CARD_CLASS}>
          <div className={KPI_LABEL_CLASS}>
            {t("tokenUsage.studio.sessions.totalSessions")}
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatExactCount(kpis.total_sessions, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.studio.sessions.medianP90", {
              median: formatCompactCount(kpis.median_tokens, locale),
              p90: formatCompactCount(kpis.p90_tokens, locale),
            })}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={KPI_LABEL_CLASS}>
            {t("tokenUsage.studio.sessions.sessionTokens")}
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatCompactCount(kpis.total_tokens, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.studio.sessions.chatTeamMix", {
              chat: formatCompactCount(kpis.chat_tokens, locale),
              team: formatCompactCount(kpis.team_tokens, locale),
            })}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={KPI_LABEL_CLASS}>
            {t("tokenUsage.studio.sessions.toolCalls")}
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {formatExactCount(kpis.total_tool_calls, locale)}
          </div>
          <div className={KPI_SUB_CLASS}>
            {t("tokenUsage.studio.sessions.avgLatency")}{" "}
            {formatDurationMs(kpis.avg_tool_duration_ms)}
          </div>
        </div>

        <div className={HERO_CARD_CLASS}>
          <div className={KPI_LABEL_CLASS}>
            {t("tokenUsage.studio.sessions.activeFootprint")}
          </div>
          <div className={KPI_VALUE_HERO_CLASS}>
            {kpis.active_experts} / {kpis.active_channels}
          </div>
          <div className={KPI_SUB_CLASS}>
            {kpis.channels.length > 0
              ? kpis.channels.slice(0, 4).join(" · ")
              : "—"}
          </div>
        </div>
      </div>

      {/* 2-column: Expert/Channel Distribution + Top Sessions */}
      <div className={TWO_COL_GRID_CLASS}>
        <div className={SURFACE_CARD_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <div>
              <h3 className={CARD_TITLE_CLASS}>
                {t("tokenUsage.studio.sessions.distTitle")}
              </h3>
              <p className={CARD_SUB_CLASS}>
                {t("tokenUsage.studio.sessions.distSub")}
              </p>
            </div>
            <div className={PILL_GROUP_CARD_CLASS}>
              <button
                type="button"
                className={cn(
                  PILL_BTN_BASE_CLASS,
                  distTab === "expert"
                    ? PILL_BTN_ACTIVE_CLASS
                    : PILL_BTN_INACTIVE_CLASS,
                )}
                onClick={() => setDistTab("expert")}
              >
                {t("tokenUsage.expert")}
              </button>
              <button
                type="button"
                className={cn(
                  PILL_BTN_BASE_CLASS,
                  distTab === "channel"
                    ? PILL_BTN_ACTIVE_CLASS
                    : PILL_BTN_INACTIVE_CLASS,
                )}
                onClick={() => setDistTab("channel")}
              >
                {t("tokenUsage.channel")}
              </button>
            </div>
          </div>

          {distList.length === 0 ? (
            <div className={RANK_EMPTY_CLASS}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className={MODEL_DIST_LIST_CLASS}>
              {distList.slice(0, 8).map((item, idx) => {
                const color = palette[idx % palette.length];
                return (
                  <div key={item.key} className={MODEL_DIST_ROW_CLASS}>
                    <div className={RANK_ROW_TOP_CLASS}>
                      <span className={RANK_LABEL_WRAP_CLASS}>
                        <span
                          className={LEGEND_DOT_CLASS}
                          style={{ backgroundColor: color }}
                        />
                        <span className={RANK_NAME_TEXT_CLASS}>
                          {item.label}
                        </span>
                        {item.deleted && (
                          <span className={DELETED_TAG_CLASS}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                      <span className={RANK_VALUE_GROUP_CLASS}>
                        <span className={MONO_NUM_CLASS}>
                          {formatCompactCount(item.tokens, locale)}
                        </span>
                        <span className={RANK_PCT_CLASS}>
                          {item.share_percent.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div className={RANK_BAR_TRACK_CLASS}>
                      <div
                        className={RANK_BAR_FILL_CLASS}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.max(
                              item.share_percent,
                              item.tokens > 0 ? 1.5 : 0,
                            ),
                          )}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={SURFACE_CARD_CLASS}>
          <div className={CARD_HEADER_CLASS}>
            <div>
              <h3 className={CARD_TITLE_CLASS}>
                {t("tokenUsage.studio.sessions.topTitle")}
              </h3>
              <p className={CARD_SUB_CLASS}>
                {t("tokenUsage.studio.sessions.topSub")}
              </p>
            </div>
            <div className={PILL_GROUP_CARD_CLASS}>
              {(
                [
                  {
                    key: "tokens",
                    label: t("tokenUsage.studio.sessions.sortTokens"),
                  },
                  {
                    key: "turns",
                    label: t("tokenUsage.studio.sessions.sortTurns"),
                  },
                  {
                    key: "tool_duration",
                    label: t("tokenUsage.studio.sessions.sortToolDur"),
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={cn(
                    PILL_BTN_BASE_CLASS,
                    sortBy === opt.key
                      ? PILL_BTN_ACTIVE_CLASS
                      : PILL_BTN_INACTIVE_CLASS,
                  )}
                  onClick={() => onSortChange(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {topSessions.length === 0 ? (
            <div className={RANK_EMPTY_CLASS}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {topSessions.slice(0, 6).map((s, idx) => (
                <div
                  key={s.thread_id}
                  className="flex items-center gap-2.5 rounded-lg bg-muted px-2.5 py-2"
                >
                  <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-[6px] border border-border bg-card text-[11px] font-semibold text-muted-foreground">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {renderSessionTitle(
                        s,
                        "truncate text-[13px] font-medium text-foreground",
                      )}
                      <span className={CHANNEL_CHIP_CLASS}>
                        {s.channel_type}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-[5px] text-[11.5px] text-muted-foreground">
                      <span>{s.agent_name}</span>
                      {s.agent_deleted && (
                        <span className={DELETED_TAG_CLASS}>
                          {t("tokenUsage.studio.deletedBadge")}
                        </span>
                      )}
                      <span>·</span>
                      <span>
                        {t("tokenUsage.turnsCount", { count: s.turns })}
                      </span>
                      {s.tool_calls > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            {s.tool_calls} tools (
                            {formatDurationMs(s.total_tool_duration_ms)})
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={MONO_NUM_STRONG_CLASS}>
                      {formatCompactCount(s.total_tokens, locale)}
                    </div>
                    <div className={MUTED_TINY_CLASS}>
                      {t("tokenUsage.cacheHit")}{" "}
                      {s.cache_hit_percent.toFixed(0)}%
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* High-Frequency Tool Calls & Accurate Latency */}
      <div className={SURFACE_CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <div>
            <h3 className={CARD_TITLE_CLASS}>
              <Wrench size={14} className={INLINE_ICON_CLASS} />
              {t("tokenUsage.studio.sessions.toolsTitle")}
            </h3>
            <p className={CARD_SUB_CLASS}>
              {t("tokenUsage.studio.sessions.toolsSub")}
            </p>
          </div>
        </div>

        {tools.length === 0 ? (
          <div className={EMPTY_TABLE_BOX_CLASS}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.studio.sessions.noToolData")}
            />
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-2.5">
            {tools.map((tool) => {
              const displayLabel = formatToolDisplayName(tool.name);
              return (
                <div
                  key={tool.name}
                  className="flex flex-col gap-[7px] rounded-[9px] border border-border bg-muted px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="truncate text-[13px] font-semibold text-foreground"
                      title={
                        displayLabel !== tool.name
                          ? `${displayLabel} (${tool.name})`
                          : tool.name
                      }
                    >
                      {displayLabel}
                    </span>
                    <span className={MONO_NUM_STRONG_CLASS}>
                      {formatExactCount(tool.calls, locale)}
                    </span>
                  </div>
                  <div className={RANK_BAR_TRACK_CLASS}>
                    <div
                      className={RANK_BAR_FILL_CLASS}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(tool.share_percent, 2),
                        )}%`,
                        backgroundColor: brandColor,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>{tool.share_percent.toFixed(1)}%</span>
                    <span>
                      {t("tokenUsage.studio.sessions.avgLatency")}{" "}
                      <strong>{formatDurationMs(tool.avg_duration_ms)}</strong>
                    </span>
                    <span>
                      P50{" "}
                      <strong>{formatDurationMs(tool.p50_duration_ms)}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Searchable Recent Sessions Stream */}
      <div className={SURFACE_CARD_CLASS}>
        <div className={CARD_HEADER_CLASS}>
          <div>
            <h3 className={CARD_TITLE_CLASS}>
              {t("tokenUsage.studio.sessions.recentTitle")}
            </h3>
            <p className={CARD_SUB_CLASS}>
              {t("tokenUsage.studio.sessions.recentSub", {
                total: recentTotal,
              })}
            </p>
          </div>
          <div className={LEDGER_SEARCH_WRAP_CLASS}>
            <Input
              allowClear
              prefix={<Search size={14} className={SEARCH_ICON_CLASS} />}
              value={draftQuery}
              placeholder={t("tokenUsage.studio.sessions.searchPlaceholder")}
              onChange={(e) => {
                const v = e.target.value;
                setDraftQuery(v);
                if (v === "") onSearchChange("");
              }}
              onPressEnter={() => onSearchChange(draftQuery.trim())}
              onBlur={() => {
                if (draftQuery.trim() !== searchQuery)
                  onSearchChange(draftQuery.trim());
              }}
            />
          </div>
        </div>

        {pagedRecent.length === 0 ? (
          <div className={EMPTY_TABLE_BOX_CLASS}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className={TABLE_SCROLL_WRAP_CLASS}>
            <table className={STUDIO_TABLE_CLASS}>
              <thead>
                <tr>
                  <th>{t("tokenUsage.session")}</th>
                  <th>{t("tokenUsage.expert")}</th>
                  <th>{t("tokenUsage.channel")}</th>
                  <th>{t("tokenUsage.model")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.turns")}</th>
                  <th className={NUM_COL_CLASS}>
                    {t("tokenUsage.studio.sessions.toolCalls")}
                  </th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.cacheHit")}</th>
                  <th className={NUM_COL_CLASS}>{t("tokenUsage.total")}</th>
                  <th>{t("tokenUsage.studio.sessions.lastActive")}</th>
                </tr>
              </thead>
              <tbody>
                {pagedRecent.map((s) => (
                  <tr key={s.thread_id}>
                    <td>
                      {renderSessionTitle(
                        s,
                        "inline-block max-w-[220px] truncate font-medium",
                      )}
                    </td>
                    <td>
                      <span className={CELL_FLEX_CLASS}>
                        <span className={TRUNCATE_NAME_CLASS}>
                          {s.agent_name}
                        </span>
                        {s.agent_deleted && (
                          <span className={DELETED_TAG_CLASS}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                    </td>
                    <td>
                      <span className={CHANNEL_CHIP_CLASS}>
                        {s.channel_type}
                      </span>
                    </td>
                    <td className={MONO_MUTED_CLASS}>{s.model}</td>
                    <td className={NUM_CELL_CLASS}>{s.turns}</td>
                    <td className={NUM_CELL_CLASS}>
                      {s.tool_calls > 0
                        ? `${s.tool_calls} (${formatDurationMs(
                            s.avg_tool_duration_ms,
                          )})`
                        : "—"}
                    </td>
                    <td className={NUM_CELL_CLASS}>
                      {s.cache_hit_percent.toFixed(0)}%
                    </td>
                    <td className={NUM_CELL_STRONG_CLASS}>
                      {formatCompactCount(s.total_tokens, locale)}
                    </td>
                    <td className={MONO_MUTED_CLASS}>
                      {formatServerDateTimeSeconds(
                        s.last_active * 1000,
                        serverTimezone,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {recentSessions.length > 10 && (
          <div className={LEDGER_FOOTER_CLASS}>
            <Pagination
              current={recentPage}
              pageSize={recentPageSize}
              total={recentSessions.length}
              showQuickJumper
              showSizeChanger
              pageSizeOptions={[10, 20, 50]}
              showTotal={(count) =>
                t("tokenUsage.studio.sessions.recentSub", { total: count })
              }
              onChange={(p, ps) => {
                setRecentPage(p);
                if (ps !== recentPageSize) {
                  setRecentPageSize(ps);
                  setRecentPage(1);
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
