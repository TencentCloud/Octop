/**
 * EpisodesList.tsx — emotional diary timeline grouped by date with a detail drawer.
 *
 * Episodes do not participate in normal conversation recall; they feed proactive
 * care and weekly/monthly summaries. The timeline groups by date and shows a
 * compact intensity bar while hiding raw IDs.
 */

import { libraryStyles as ui } from "./memoryStyles";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  Drawer,
  Empty,
  Pagination,
  Skeleton,
  Space,
  Tag,
  Typography,
} from "@/ui";
import { useTranslation } from "react-i18next";

import {
  memoryDashboardApi,
  type EpisodeItem,
} from "../../../api/modules/memoryDashboard";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import {
  calendarDaysAgo,
  formatServerHourMinute,
  formatServerIsoDateTime,
  formatServerYmd,
} from "../../../utils/formatMessageTime";

const styles = {
  description: "mt-0 mb-3 text-[13px] leading-[1.6] text-[var(--mem-muted)]",
  diaryDay:
    "mt-4 mb-2 text-[13px] font-semibold text-[var(--mem-ink)] [&_small]:ml-1.5 [&_small]:font-normal [&_small]:text-[var(--mem-muted)]",
  entries: "m-0 list-none p-0",
  entry:
    "group block w-full cursor-pointer border-0 border-b border-[var(--mem-line)] bg-transparent px-0 py-2.5 text-start font-[inherit]",
  entryText:
    "line-clamp-3 text-sm leading-[1.6] text-[var(--mem-ink)] group-hover:text-[var(--mem-accent)]",
  entryMeta:
    "mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--mem-muted)]",
  intensity:
    "inline-block h-1 w-12 overflow-hidden rounded-full bg-[var(--mem-canvas)] [&_i]:block [&_i]:h-full [&_i]:bg-[var(--mem-accent)]",
};

const PAGE_SIZE = 20;

interface Props {
  agentId: string;
}

export default function EpisodesList({ agentId }: Props) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [items, setItems] = useState<EpisodeItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<EpisodeItem | null>(null);
  const listGate = useMemoryRequestGate(JSON.stringify([agentId, page]));

  useLayoutEffect(() => {
    setItems([]);
    setTotal(0);
    setPage(1);
    setLoading(Boolean(agentId));
    setSelected(null);
  }, [agentId]);

  const load = useCallback(async () => {
    const isCurrent = listGate.begin();
    if (!isCurrent) return;
    setLoading(true);
    try {
      const r = await memoryDashboardApi.listEpisodes(agentId, {
        offset: (page - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      if (!isCurrent()) return;
      setItems(r.items);
      setTotal(r.total);
    } catch (error) {
      if (isCurrent()) throw error;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [agentId, page, listGate]);

  useEffect(() => {
    if (!agentId) return;
    void load();
  }, [agentId, load]);

  // Group by date while preserving order; consecutive same-day records share one section.
  const groups = useMemo(() => groupByDay(items, timeZone), [items, timeZone]);

  return (
    <>
      <p className={styles.description}>{t("memory.episodes.disclaimer")}</p>
      {loading && items.length === 0 ? (
        <Skeleton active />
      ) : items.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t("memory.episodes.empty")}
        />
      ) : (
        <div className="episode-timeline">
          {groups.map((g) => (
            <div key={g.label}>
              <div className={styles.diaryDay}>
                {g.label}
                <small>({g.items.length})</small>
              </div>
              <ul className={styles.entries}>
                {g.items.map((ep) => (
                  <li key={ep.id}>
                    <button
                      type="button"
                      className={styles.entry}
                      onClick={() => setSelected(ep)}
                    >
                      <span className={styles.entryText}>{ep.summary}</span>
                      <span className={styles.entryMeta}>
                        <time>
                          {formatServerHourMinute(ep.occurred_at, timeZone)}
                        </time>
                        <span>
                          {emotionLabel(ep.emotion)} ·{" "}
                          {t("memory.care.intensity", { count: ep.intensity })}
                        </span>
                        <span className={styles.intensity} aria-hidden="true">
                          <i
                            style={{
                              width:
                                Math.max(0, Math.min(10, ep.intensity)) * 10 +
                                "%",
                            }}
                          />
                        </span>
                        {(ep.topics || []).slice(0, 3).map((topic) => (
                          <span key={topic}>{topic}</span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 12, textAlign: "right" }}>
        <Pagination
          current={page}
          pageSize={PAGE_SIZE}
          total={total}
          showSizeChanger={false}
          onChange={setPage}
        />
      </div>

      <Drawer
        rootClassName={ui.detailDrawer}
        title={t("memory.episodeDetail", "情绪日记详情")}
        open={!!selected}
        onClose={() => setSelected(null)}
        width="min(520px, 100vw)"
      >
        {selected ? (
          <div>
            <Space size={4} wrap style={{ marginBottom: 12 }}>
              <Tag>
                {emotionLabel(selected.emotion)} ·{" "}
                {t("memory.care.intensity", { count: selected.intensity })}
              </Tag>
              {(selected.topics || []).map((tp) => (
                <Tag key={tp}>{tp}</Tag>
              ))}
            </Space>
            <Typography.Title level={5}>摘要</Typography.Title>
            <Typography.Paragraph>{selected.summary}</Typography.Paragraph>
            <Typography.Title level={5}>原话依据</Typography.Title>
            <Typography.Paragraph type="secondary">
              {selected.verbatim_quote}
            </Typography.Paragraph>
            {selected.people && selected.people.length > 0 ? (
              <>
                <Typography.Title level={5}>涉及的人</Typography.Title>
                <Space size={4} wrap>
                  {selected.people.map((p) => (
                    <Tag key={p}>{p}</Tag>
                  ))}
                </Space>
              </>
            ) : null}
            <Typography.Paragraph
              type="secondary"
              style={{ fontSize: 12, marginTop: 12 }}
            >
              发生于 {formatServerIsoDateTime(selected.occurred_at, timeZone)}
            </Typography.Paragraph>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}

function emotionLabel(e: string): string {
  const k = (e || "").toLowerCase();
  if (k.includes("happy") || k.includes("joy")) return "开心";
  if (k.includes("sad")) return "难过";
  if (k.includes("angry") || k.includes("anger")) return "生气";
  if (k.includes("surpr")) return "惊讶";
  if (k.includes("anxi") || k.includes("worry")) return "焦虑";
  if (k.includes("calm") || k.includes("neutral")) return "平静";
  return e || "未分类";
}

interface DayGroup {
  label: string;
  items: EpisodeItem[];
}

function groupByDay(items: EpisodeItem[], timeZone: string): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const it of items) {
    const diffDays = calendarDaysAgo(it.occurred_at, timeZone);
    let label: string;
    if (diffDays === 0) label = "今天";
    else if (diffDays === 1) label = "昨天";
    else if (diffDays > 1 && diffDays < 7) label = `${diffDays} 天前`;
    else label = formatServerYmd(it.occurred_at, timeZone);

    const last = groups[groups.length - 1];
    if (last && last.label === label) {
      last.items.push(it);
    } else {
      groups.push({ label, items: [it] });
    }
  }
  return groups;
}
