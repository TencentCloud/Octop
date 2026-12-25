import { useEffect, useMemo, useState } from "react";
import { Empty, Input, Pagination } from "antd";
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
  buildSeriesPalette,
  formatDurationMs,
  shortThreadTag,
} from "../utils/chartMath";
import { formatExpertLabel } from "../utils/expertLabel";
import styles from "../index.module.less";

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
        className={styles.cellFlex}
        title={`${fallbackLabel} (${s.thread_id})`}
      >
        <span className={`${compactClass} ${styles.sessionFallbackTitle}`}>
          {fallbackLabel}
        </span>
        {shortId && <span className={styles.threadShortTag}>{shortId}</span>}
      </span>
    );
  };

  return (
    <div className={styles.viewStack}>
      {/* 4 Session KPI Cards */}
      <div className={styles.heroKpiGrid}>
        <div className={styles.heroCard}>
          <div className={styles.kpiLabel}>
            {t("tokenUsage.studio.sessions.totalSessions")}
          </div>
          <div className={styles.kpiValueHero}>
            {formatExactCount(kpis.total_sessions, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.studio.sessions.medianP90", {
              median: formatCompactCount(kpis.median_tokens, locale),
              p90: formatCompactCount(kpis.p90_tokens, locale),
            })}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.kpiLabel}>
            {t("tokenUsage.studio.sessions.sessionTokens")}
          </div>
          <div className={styles.kpiValueHero}>
            {formatCompactCount(kpis.total_tokens, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.studio.sessions.chatTeamMix", {
              chat: formatCompactCount(kpis.chat_tokens, locale),
              team: formatCompactCount(kpis.team_tokens, locale),
            })}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.kpiLabel}>
            {t("tokenUsage.studio.sessions.toolCalls")}
          </div>
          <div className={styles.kpiValueHero}>
            {formatExactCount(kpis.total_tool_calls, locale)}
          </div>
          <div className={styles.kpiSub}>
            {t("tokenUsage.studio.sessions.avgLatency")}{" "}
            {formatDurationMs(kpis.avg_tool_duration_ms)}
          </div>
        </div>

        <div className={styles.heroCard}>
          <div className={styles.kpiLabel}>
            {t("tokenUsage.studio.sessions.activeFootprint")}
          </div>
          <div className={styles.kpiValueHero}>
            {kpis.active_experts} / {kpis.active_channels}
          </div>
          <div className={styles.kpiSub}>
            {kpis.channels.length > 0
              ? kpis.channels.slice(0, 4).join(" · ")
              : "—"}
          </div>
        </div>
      </div>

      {/* 2-column: Expert/Channel Distribution + Top Sessions */}
      <div className={styles.twoColGrid}>
        <div className={styles.surfaceCard}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>
                {t("tokenUsage.studio.sessions.distTitle")}
              </h3>
              <p className={styles.cardSub}>
                {t("tokenUsage.studio.sessions.distSub")}
              </p>
            </div>
            <div className={styles.pillGroupCard}>
              <button
                type="button"
                className={`${styles.pillBtn} ${
                  distTab === "expert" ? styles.pillBtnActive : ""
                }`}
                onClick={() => setDistTab("expert")}
              >
                {t("tokenUsage.expert")}
              </button>
              <button
                type="button"
                className={`${styles.pillBtn} ${
                  distTab === "channel" ? styles.pillBtnActive : ""
                }`}
                onClick={() => setDistTab("channel")}
              >
                {t("tokenUsage.channel")}
              </button>
            </div>
          </div>

          {distList.length === 0 ? (
            <div className={styles.rankEmpty}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className={styles.modelDistList}>
              {distList.slice(0, 8).map((item, idx) => {
                const color = palette[idx % palette.length];
                return (
                  <div key={item.key} className={styles.modelDistRow}>
                    <div className={styles.rankRowTop}>
                      <span className={styles.rankLabelWrap}>
                        <span
                          className={styles.legendDot}
                          style={{ backgroundColor: color }}
                        />
                        <span className={styles.rankNameText}>
                          {distTab === "expert"
                            ? formatExpertLabel(item.label, item.key)
                            : item.label}
                        </span>
                        {item.deleted && (
                          <span className={styles.deletedTag}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                      <span className={styles.rankValueGroup}>
                        <span className={styles.monoNum}>
                          {formatCompactCount(item.tokens, locale)}
                        </span>
                        <span className={styles.rankPct}>
                          {item.share_percent.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div className={styles.rankBarTrack}>
                      <div
                        className={styles.rankBarFill}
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

        <div className={styles.surfaceCard}>
          <div className={styles.cardHeader}>
            <div>
              <h3 className={styles.cardTitle}>
                {t("tokenUsage.studio.sessions.topTitle")}
              </h3>
              <p className={styles.cardSub}>
                {t("tokenUsage.studio.sessions.topSub")}
              </p>
            </div>
            <div className={styles.pillGroupCard}>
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
                  className={`${styles.pillBtn} ${
                    sortBy === opt.key ? styles.pillBtnActive : ""
                  }`}
                  onClick={() => onSortChange(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {topSessions.length === 0 ? (
            <div className={styles.rankEmpty}>{t("tokenUsage.noData")}</div>
          ) : (
            <div className={styles.topSessionList}>
              {topSessions.slice(0, 6).map((s, idx) => (
                <div key={s.thread_id} className={styles.topSessionRow}>
                  <span className={styles.sessionRankNum}>{idx + 1}</span>
                  <div className={styles.sessionRowMain}>
                    <div className={styles.sessionTitleLine}>
                      {renderSessionTitle(s, styles.sessionTitleText)}
                      <span className={styles.channelChip}>
                        {s.channel_type}
                      </span>
                    </div>
                    <div className={styles.sessionMetaLine}>
                      <span>{formatExpertLabel(s.agent_name, s.agent_id)}</span>
                      {s.agent_deleted && (
                        <span className={styles.deletedTag}>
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
                  <div className={styles.sessionRowRight}>
                    <div className={styles.monoNumStrong}>
                      {formatCompactCount(s.total_tokens, locale)}
                    </div>
                    <div className={styles.mutedTiny}>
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
      <div className={styles.surfaceCard}>
        <div className={styles.cardHeader}>
          <div>
            <h3 className={styles.cardTitle}>
              <Wrench size={14} className={styles.inlineIcon} />
              {t("tokenUsage.studio.sessions.toolsTitle")}
            </h3>
            <p className={styles.cardSub}>
              {t("tokenUsage.studio.sessions.toolsSub")}
            </p>
          </div>
        </div>

        {tools.length === 0 ? (
          <div className={styles.emptyTableBox}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.studio.sessions.noToolData")}
            />
          </div>
        ) : (
          <div className={styles.toolsGrid}>
            {tools.map((tool) => {
              const displayLabel = formatToolDisplayName(tool.name);
              return (
                <div key={tool.name} className={styles.toolCard}>
                  <div className={styles.toolCardTop}>
                    <span
                      className={styles.toolNameLabel}
                      title={
                        displayLabel !== tool.name
                          ? `${displayLabel} (${tool.name})`
                          : tool.name
                      }
                    >
                      {displayLabel}
                    </span>
                    <span className={styles.monoNumStrong}>
                      {formatExactCount(tool.calls, locale)}
                    </span>
                  </div>
                  <div className={styles.rankBarTrack}>
                    <div
                      className={styles.rankBarFill}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(tool.share_percent, 2),
                        )}%`,
                        backgroundColor: brandColor,
                      }}
                    />
                  </div>
                  <div className={styles.toolCardFoot}>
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
      <div className={styles.surfaceCard}>
        <div className={styles.cardHeader}>
          <div>
            <h3 className={styles.cardTitle}>
              {t("tokenUsage.studio.sessions.recentTitle")}
            </h3>
            <p className={styles.cardSub}>
              {t("tokenUsage.studio.sessions.recentSub", {
                total: recentTotal,
              })}
            </p>
          </div>
          <div className={styles.ledgerSearchWrap}>
            <Input
              allowClear
              prefix={<Search size={14} className={styles.searchIcon} />}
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
          <div className={styles.emptyTableBox}>
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("tokenUsage.noRecordsInRange")}
            />
          </div>
        ) : (
          <div className={styles.tableScrollWrap}>
            <table className={styles.studioTable}>
              <thead>
                <tr>
                  <th>{t("tokenUsage.session")}</th>
                  <th>{t("tokenUsage.expert")}</th>
                  <th>{t("tokenUsage.channel")}</th>
                  <th>{t("tokenUsage.model")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.turns")}</th>
                  <th className={styles.numCol}>
                    {t("tokenUsage.studio.sessions.toolCalls")}
                  </th>
                  <th className={styles.numCol}>{t("tokenUsage.cacheHit")}</th>
                  <th className={styles.numCol}>{t("tokenUsage.total")}</th>
                  <th>{t("tokenUsage.studio.sessions.lastActive")}</th>
                </tr>
              </thead>
              <tbody>
                {pagedRecent.map((s) => (
                  <tr key={s.thread_id}>
                    <td>
                      {renderSessionTitle(s, styles.truncateSessionTitle)}
                    </td>
                    <td>
                      <span className={styles.cellFlex}>
                        <span className={styles.truncateName}>
                          {formatExpertLabel(s.agent_name, s.agent_id)}
                        </span>
                        {s.agent_deleted && (
                          <span className={styles.deletedTag}>
                            {t("tokenUsage.studio.deletedBadge")}
                          </span>
                        )}
                      </span>
                    </td>
                    <td>
                      <span className={styles.channelChip}>
                        {s.channel_type}
                      </span>
                    </td>
                    <td className={styles.monoMuted}>{s.model}</td>
                    <td className={`${styles.numCol} ${styles.monoNum}`}>
                      {s.turns}
                    </td>
                    <td className={`${styles.numCol} ${styles.monoNum}`}>
                      {s.tool_calls > 0
                        ? `${s.tool_calls} (${formatDurationMs(
                            s.avg_tool_duration_ms,
                          )})`
                        : "—"}
                    </td>
                    <td className={`${styles.numCol} ${styles.monoNum}`}>
                      {s.cache_hit_percent.toFixed(0)}%
                    </td>
                    <td className={`${styles.numCol} ${styles.monoNumStrong}`}>
                      {formatCompactCount(s.total_tokens, locale)}
                    </td>
                    <td className={styles.monoMuted}>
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
          <div className={styles.ledgerFooter}>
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
