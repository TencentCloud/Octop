import { Inbox } from "lucide-react";
import { libraryStyles as ui } from "./memoryStyles";
/**
 * RawEventsList.tsx — paginated view of L0 raw events (captured conversation
 * material). This is the evidence layer the distillation pipeline reads; showing
 * it reassures users that material is being captured even before atoms exist.
 *
 * Note: raw-event counts do NOT map 1:1 to the Conversations tab — capture
 * filters short / tool / echo messages and aggregates across users. See the
 * pipeline card hint on the Overview tab.
 */

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Input, Select, Space, Tag, Typography } from "@/ui";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import {
  memoryDashboardApi,
  type ListRawEventsBody,
  type RawEventItem,
} from "../../../api/modules/memoryDashboard";
import MemoryLayerView from "./shared/MemoryLayerView";
import MemoryPipelineEmpty from "./shared/MemoryPipelineEmpty";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { formatServerIsoDateTime } from "../../../utils/formatMessageTime";

const PAGE_SIZE = 20;

const EVENT_TYPE_OPTIONS: {
  value: string;
  labelKey: string;
  fallback: string;
}[] = [
  { value: "", labelKey: "memory.raw.typeAll", fallback: "全部类型" },
  {
    value: "user_message",
    labelKey: "memory.raw.typeUser",
    fallback: "用户消息",
  },
  {
    value: "assistant_message",
    labelKey: "memory.raw.typeAssistant",
    fallback: "AI 回复",
  },
  {
    value: "tool_call",
    labelKey: "memory.raw.typeToolCall",
    fallback: "工具调用",
  },
  {
    value: "tool_result",
    labelKey: "memory.raw.typeToolResult",
    fallback: "工具结果",
  },
  {
    value: "host_memory_write",
    labelKey: "memory.catalog.hostWrite",
    fallback: "宿主写入",
  },
  {
    value: "session_start",
    labelKey: "memory.catalog.sessionStart",
    fallback: "会话开始",
  },
  {
    value: "session_end",
    labelKey: "memory.catalog.sessionEnd",
    fallback: "会话结束",
  },
  {
    value: "compaction",
    labelKey: "memory.catalog.compaction",
    fallback: "上下文压缩",
  },
  { value: "manual", labelKey: "memory.catalog.manual", fallback: "手动录入" },
];

interface Props {
  agentId: string;
  embedded?: boolean;
  externalQuery?: string;
}

function eventTypeLabel(type: string, t: TFunction): string {
  const source = EVENT_TYPE_OPTIONS.find((option) => option.value === type);
  return source ? t(source.labelKey, source.fallback) : type;
}

export default function RawEventsList({
  agentId,
  embedded,
  externalQuery,
}: Props) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [items, setItems] = useState<RawEventItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [eventType, setEventType] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [selected, setSelected] = useState<RawEventItem | null>(null);
  const activeQuery = externalQuery !== undefined ? externalQuery : query;
  const listGate = useMemoryRequestGate(
    JSON.stringify([agentId, page, eventType, activeQuery]),
  );

  useLayoutEffect(() => {
    setItems([]);
    setTotal(0);
    setPage(1);
    setLoading(Boolean(agentId));
    setSelected(null);
  }, [agentId]);

  useEffect(() => {
    if (externalQuery !== undefined) setPage(1);
  }, [externalQuery]);

  const load = useCallback(async () => {
    const isCurrent = listGate.begin();
    if (!isCurrent) return;
    setLoading(true);
    const body: ListRawEventsBody = {
      offset: (page - 1) * PAGE_SIZE,
      limit: PAGE_SIZE,
    };
    if (eventType) body.event_type = eventType;
    if (activeQuery.trim()) body.query = activeQuery.trim();
    try {
      const r = await memoryDashboardApi.listRawEvents(agentId, body);
      if (!isCurrent()) return;
      setItems(r.items);
      setTotal(r.total);
    } catch (error) {
      if (isCurrent()) throw error;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [agentId, page, eventType, activeQuery, listGate]);

  useEffect(() => {
    if (!agentId) return;
    void load();
  }, [agentId, load]);

  const toolbar = (
    <>
      <label>
        <span>{t("memory.raw.typeFilter", "类型")}</span>
        <Select
          virtual={false}
          aria-label={t("memory.raw.typeFilter", "类型")}
          value={eventType}
          onChange={(v) => {
            setEventType(v);
            setPage(1);
          }}
          options={EVENT_TYPE_OPTIONS.map((o) => ({
            value: o.value,
            label: t(o.labelKey, o.fallback),
          }))}
        />
      </label>
      {externalQuery === undefined && (
        <Input.Search
          allowClear
          aria-label={t("memory.raw.searchPlaceholder", "搜索素材内容")}
          placeholder={t("memory.raw.searchPlaceholder", "搜索素材内容")}
          onSearch={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
      )}
    </>
  );

  const noFilterActive = !eventType && !activeQuery.trim();

  return (
    <MemoryLayerView<RawEventItem>
      icon={Inbox}
      embedded={embedded}
      title={t("memory.library.viewRaw", "原始素材")}
      toolbar={toolbar}
      items={items}
      total={total}
      page={page}
      pageSize={PAGE_SIZE}
      onPageChange={setPage}
      loading={loading}
      keyOf={(e) => e.id}
      selected={selected}
      onItemClick={setSelected}
      onCloseDrawer={() => setSelected(null)}
      drawerTitle={t("memory.raw.detailTitle", "素材详情")}
      drawerWidth={520}
      emptyContent={
        noFilterActive ? <MemoryPipelineEmpty agentId={agentId} /> : undefined
      }
      renderItem={(event) => (
        <>
          <span className={ui.statement}>{event.content}</span>
          <span className={ui.metadata}>
            <span>{eventTypeLabel(event.event_type, t)}</span>
            <time dateTime={event.timestamp}>
              {formatServerIsoDateTime(event.timestamp, timeZone)}
            </time>
          </span>
        </>
      )}
      renderDrawer={(e) => (
        <div>
          <Space size={8} wrap style={{ marginBottom: 12 }}>
            <Tag>{eventTypeLabel(e.event_type, t)}</Tag>
          </Space>

          <Typography.Title level={5}>
            {t("memory.raw.content", "内容")}
          </Typography.Title>
          <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>
            {e.content}
          </Typography.Paragraph>

          <Typography.Paragraph
            type="secondary"
            style={{ fontSize: 12, marginTop: 16 }}
          >
            {t("memory.raw.capturedAt", "捕获于")}{" "}
            {formatServerIsoDateTime(e.timestamp, timeZone)}
          </Typography.Paragraph>
        </div>
      )}
    />
  );
}
