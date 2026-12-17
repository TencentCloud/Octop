import SectionIcon from "./shared/SectionIcon";
import { libraryStyles as ui } from "./memoryStyles";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Card,
  Drawer,
  Empty,
  Pagination,
  Space,
  Spin,
  Table,
  Tooltip,
  Typography,
} from "@/ui";
import { message } from "@/utils/message";

import type { ColumnsType } from "@/ui";
import {
  Clock3,
  Eye,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import Markdown from "../../../components/Markdown/LazyMarkdown";
import {
  CHAT_HISTORY_PAGE_SIZE,
  octopThreadsApi,
  type OctopThread,
} from "../../../api/modules/octopThreads";
import {
  extractText,
  filterDialogueHistoryMessages,
} from "../../../utils/messageParser";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import {
  CHANNEL_ICONS,
  CHANNEL_LABEL_KEYS,
  CHANNEL_LABELS,
  type ChannelKey,
} from "../Channels/components/constants";
import { useMemoryRequestGate } from "./shared/useMemoryRequestGate";
import {
  confirmDeleteConversation,
  deleteConversation,
} from "../../Chat/utils/deleteConversation";
import {
  formatMessageTime,
  formatServerDateTime,
  resolveMessageTimestampMs,
} from "../../../utils/formatMessageTime";
import { conversationStyles as styles } from "./memoryWorkspaceStyles";

const { Text } = Typography;

const THREAD_LIST_PAGE_SIZE = 20;
const THREAD_LIST_PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

interface ConversationRecordsProps {
  agentId: string;
  searchQuery?: string;
}

interface HistoryMessage {
  role: string;
  content: unknown;
  id?: string;
  timestamp?: number;
}

function formatThreadTime(epochSec: number, timeZone: string): string {
  return formatServerDateTime(epochSec, timeZone);
}

function ConversationChannel({ channel }: { channel: string }) {
  const { t } = useTranslation();
  const key = channel === "ui" || channel === "web" ? "dashboard" : channel;
  const kind = Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, key)
    ? (key as ChannelKey)
    : undefined;
  const icon = kind && key !== "dashboard" ? CHANNEL_ICONS[kind] : undefined;
  const label = t(
    (kind && CHANNEL_LABEL_KEYS[kind]) || `memory.conversationChannel.${key}`,
    {
      defaultValue: (kind && CHANNEL_LABELS[kind]) || channel || "—",
    },
  );
  const Glyph =
    key === "dashboard"
      ? MessageSquare
      : channel === "cron"
        ? Clock3
        : MessagesSquare;

  return (
    <Tooltip title={label} trigger={["hover", "focus", "click"]}>
      <button
        type="button"
        className={styles.conversationChannel}
        aria-label={`${t("memory.conversationColumns.channel")} · ${label}`}
      >
        {icon ? (
          <img src={icon} alt="" width={18} height={18} />
        ) : (
          <Glyph size={15} aria-hidden />
        )}
      </button>
    </Tooltip>
  );
}

interface ConversationThreadCardProps {
  thread: OctopThread;
  selected: boolean;
  deleting: boolean;
  timeZone: string;
  onView: (thread: OctopThread) => void;
  onDelete: (thread: OctopThread) => void;
}

function ConversationThreadCard({
  thread,
  selected,
  deleting,
  timeZone,
  onView,
  onDelete,
}: ConversationThreadCardProps) {
  const { t } = useTranslation();
  const title = thread.title?.trim() || t("memory.untitledThread");

  return (
    <div
      className={cx(
        styles.conversationCard,
        selected && styles.conversationCardSelected,
      )}
    >
      <div className={styles.conversationCardHeader}>
        <ConversationChannel channel={thread.channel_type} />
        <span className={styles.conversationCardTitle} title={title}>
          {title}
        </span>
      </div>
      <Text code className={styles.conversationCardThreadId}>
        {thread.thread_id}
      </Text>
      <div className={styles.conversationCardMeta}>
        <div className={styles.conversationCardMetaRow}>
          <span className={styles.conversationCardMetaLabel}>
            {t("memory.conversationColumns.lastActive")}
          </span>
          <span className={styles.conversationTimeCell}>
            {formatThreadTime(thread.last_active, timeZone)}
          </span>
        </div>
        <div className={styles.conversationCardMetaRow}>
          <span className={styles.conversationCardMetaLabel}>
            {t("memory.conversationColumns.createdAt")}
          </span>
          <span className={styles.conversationTimeCell}>
            {formatThreadTime(thread.created_at, timeZone)}
          </span>
        </div>
      </div>
      <div className={styles.conversationCardActions}>
        <Button
          type="default"
          size="small"
          icon={<Eye size={15} />}
          onClick={() => void onView(thread)}
        >
          {t("common.view")}
        </Button>
        <Button
          type="default"
          size="small"
          danger
          icon={<Trash2 size={15} />}
          loading={deleting}
          onClick={() => onDelete(thread)}
        >
          {t("common.delete")}
        </Button>
      </div>
    </div>
  );
}

export default function ConversationRecords({
  agentId,
  searchQuery = "",
}: ConversationRecordsProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const serverTimezone = useServerTimezone();
  const [threads, setThreads] = useState<OctopThread[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selectedThread, setSelectedThread] = useState<OctopThread | null>(
    null,
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyNextOffset, setHistoryNextOffset] = useState(0);
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const scrollHeightBeforePrependRef = useRef<number | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cardPage, setCardPage] = useState(1);
  const [cardPageSize, setCardPageSize] = useState(THREAD_LIST_PAGE_SIZE);
  const listGate = useMemoryRequestGate(agentId);
  const deleteModal = useRef<ReturnType<
    typeof confirmDeleteConversation
  > | null>(null);

  const loadThreads = useCallback(async () => {
    const isCurrent = listGate.begin();
    if (!isCurrent) return;
    setListLoading(true);
    try {
      const list = await octopThreadsApi.list(agentId, 100);
      if (!isCurrent()) return;
      list.sort((a, b) => b.last_active - a.last_active);
      setThreads(list);
    } catch {
      if (!isCurrent()) return;
      setThreads([]);
      message.error(t("memory.loadFailed"));
    } finally {
      if (isCurrent()) setListLoading(false);
    }
  }, [agentId, t, listGate]);

  const resetHistoryState = useCallback(() => {
    setMessages([]);
    setHistoryHasMore(false);
    setHistoryNextOffset(0);
    setHistoryLoadingMore(false);
    scrollHeightBeforePrependRef.current = null;
  }, []);

  useLayoutEffect(() => {
    setThreads([]);
    setListLoading(Boolean(agentId));
    setSelectedThread(null);
    setDrawerOpen(false);
    resetHistoryState();
    setHistoryLoading(false);
    setDeletingId(null);
    setCardPage(1);
    return () => {
      deleteModal.current?.destroy();
      deleteModal.current = null;
    };
  }, [agentId, resetHistoryState]);

  useEffect(() => {
    if (!agentId) return;
    void loadThreads();
  }, [agentId, loadThreads]);

  const fetchThreadHistory = useCallback(
    async (threadId: string, offset: number) => {
      const history = await octopThreadsApi.history(agentId, threadId, {
        limit: CHAT_HISTORY_PAGE_SIZE,
        offset,
      });
      return {
        messages: (history.messages ?? []) as HistoryMessage[],
        hasMore: Boolean(history.has_more),
        nextOffset: offset + CHAT_HISTORY_PAGE_SIZE,
      };
    },
    [agentId],
  );

  const openThread = useCallback(
    async (thread: OctopThread) => {
      setSelectedThread(thread);
      setDrawerOpen(true);
      setHistoryLoading(true);
      resetHistoryState();
      try {
        const page = await fetchThreadHistory(thread.thread_id, 0);
        setMessages(page.messages);
        setHistoryHasMore(page.hasMore);
        setHistoryNextOffset(page.nextOffset);
      } catch {
        resetHistoryState();
        message.error(t("memory.conversationLoadFailed"));
      } finally {
        setHistoryLoading(false);
      }
    },
    [fetchThreadHistory, resetHistoryState, t],
  );

  const loadMoreHistory = useCallback(async () => {
    if (
      !selectedThread ||
      historyLoading ||
      historyLoadingMore ||
      !historyHasMore
    ) {
      return;
    }

    const drawerBody = messagesContainerRef.current?.closest(
      ".octop-drawer-body, .ant-drawer-body",
    );
    if (drawerBody instanceof HTMLElement) {
      scrollHeightBeforePrependRef.current = drawerBody.scrollHeight;
    }

    setHistoryLoadingMore(true);
    try {
      const page = await fetchThreadHistory(
        selectedThread.thread_id,
        historyNextOffset,
      );
      setMessages((prev) => [...page.messages, ...prev]);
      setHistoryHasMore(page.hasMore);
      setHistoryNextOffset(page.nextOffset);
    } catch {
      scrollHeightBeforePrependRef.current = null;
      message.error(t("memory.conversationLoadFailed"));
    } finally {
      setHistoryLoadingMore(false);
    }
  }, [
    selectedThread,
    historyLoading,
    historyLoadingMore,
    historyHasMore,
    historyNextOffset,
    fetchThreadHistory,
    t,
  ]);

  useLayoutEffect(() => {
    if (scrollHeightBeforePrependRef.current === null) return;
    const drawerBody = messagesContainerRef.current?.closest(
      ".octop-drawer-body, .ant-drawer-body",
    );
    if (drawerBody instanceof HTMLElement) {
      const delta =
        drawerBody.scrollHeight - scrollHeightBeforePrependRef.current;
      drawerBody.scrollTop += delta;
    }
    scrollHeightBeforePrependRef.current = null;
  }, [messages]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    setSelectedThread(null);
    resetHistoryState();
  }, [resetHistoryState]);

  const confirmDelete = useCallback(
    (thread: OctopThread) => {
      if (!listGate.isActive()) return;
      deleteModal.current?.destroy();
      deleteModal.current = confirmDeleteConversation(t, async (compact) => {
        if (!listGate.isActive()) return;
        setDeletingId(thread.thread_id);
        try {
          const deleted = await deleteConversation(
            agentId,
            thread.thread_id,
            compact,
            t,
            listGate.isActive,
          );
          if (!listGate.isActive()) return;
          if (deleted !== true) return deleted;
          if (selectedThread?.thread_id === thread.thread_id) {
            closeDrawer();
          }
          setThreads((prev) =>
            prev.filter((row) => row.thread_id !== thread.thread_id),
          );
        } finally {
          if (listGate.isActive()) setDeletingId(null);
        }
      });
    },
    [agentId, closeDrawer, selectedThread?.thread_id, t, listGate],
  );

  const roleLabel = (role: string) => {
    const key = `memory.conversationRole.${role}`;
    const translated = t(key);
    return translated === key ? role : translated;
  };

  const visibleMessages = useMemo(
    () => filterDialogueHistoryMessages(messages),
    [messages],
  );

  useEffect(() => {
    setCardPage(1);
  }, [searchQuery]);

  const filteredThreads = useMemo(() => {
    const needle = searchQuery.trim().toLocaleLowerCase();
    if (!needle) return threads;
    return threads.filter((thread) => {
      const title = (thread.title || "").toLocaleLowerCase();
      return (
        title.includes(needle) ||
        thread.thread_id.toLocaleLowerCase().includes(needle)
      );
    });
  }, [threads, searchQuery]);

  const paginatedThreads = useMemo(() => {
    const maxPage = Math.max(
      1,
      Math.ceil(filteredThreads.length / cardPageSize),
    );
    const page = Math.min(cardPage, maxPage);
    const start = (page - 1) * cardPageSize;
    return filteredThreads.slice(start, start + cardPageSize);
  }, [filteredThreads, cardPage, cardPageSize]);

  const columns: ColumnsType<OctopThread> = useMemo(
    () => [
      {
        title: "",
        dataIndex: "channel_type",
        width: 56,
        className: styles.conversationChannelColumn,
        render: (channel: string) => <ConversationChannel channel={channel} />,
      },
      {
        title: t("memory.conversationColumns.title"),
        dataIndex: "title",
        className: styles.conversationTitleColumn,
        ellipsis: { showTitle: false },
        render: (_, thread) => (
          <button
            type="button"
            className={ui.threadLink}
            onClick={() => void openThread(thread)}
          >
            <span title={thread.title?.trim() || undefined}>
              {thread.title?.trim() || t("memory.untitledThread")}
            </span>
            <small
              className={styles.conversationInlineId}
              title={thread.thread_id}
            >
              {thread.thread_id}
            </small>
          </button>
        ),
      },
      {
        title: t("memory.conversationColumns.threadId"),
        dataIndex: "thread_id",
        responsive: ["xl"],
        width: "30%",
        className: styles.conversationIdColumn,
        ellipsis: true,
        render: (id: string) => (
          <span className={styles.conversationThreadId} title={id}>
            {id}
          </span>
        ),
      },
      {
        title: t("memory.conversationColumns.lastActive"),
        dataIndex: "last_active",
        width: "max(150px, 17%)",
        render: (ts: number) => (
          <span className={styles.conversationTimeCell}>
            {formatThreadTime(ts, serverTimezone)}
          </span>
        ),
        sorter: (a, b) => a.last_active - b.last_active,
        defaultSortOrder: "descend",
      },
      {
        title: t("memory.conversationColumns.createdAt"),
        dataIndex: "created_at",
        width: "max(150px, 17%)",
        render: (ts: number) => (
          <span className={styles.conversationTimeCell}>
            {formatThreadTime(ts, serverTimezone)}
          </span>
        ),
        sorter: (a, b) => a.created_at - b.created_at,
      },
      {
        title: t("memory.conversationColumns.actions"),
        key: "actions",
        width: 80,
        fixed: "right",
        render: (_, row) => (
          <Space size={4} onClick={(e) => e.stopPropagation()}>
            <Tooltip title={t("common.view")}>
              <Button
                type="text"
                size="small"
                icon={<Eye size={15} />}
                aria-label={t("common.view")}
                onClick={() => void openThread(row)}
              />
            </Tooltip>
            <Tooltip title={t("common.delete")}>
              <Button
                type="text"
                size="small"
                danger
                icon={<Trash2 size={15} />}
                loading={deletingId === row.thread_id}
                aria-label={t("common.delete")}
                onClick={() => confirmDelete(row)}
              />
            </Tooltip>
          </Space>
        ),
      },
    ],
    [confirmDelete, deletingId, openThread, serverTimezone, t],
  );

  const threadPaginationTotal = (total: number) =>
    t("memory.conversationTotal", { count: total });

  const toolbar = (
    <div className={styles.conversationHeader}>
      <h3 className={ui.pageTitle}>
        <SectionIcon icon={MessagesSquare} />
        {t("memory.conversationHistory")}{" "}
        {!listLoading && (
          <small>
            {t("memory.catalog.total", "{{n}} 条", {
              n: filteredThreads.length,
            })}
          </small>
        )}
      </h3>
      <Tooltip title={t("common.refresh")}>
        <Button
          type="text"
          size="small"
          className={styles.conversationRefreshBtn}
          onClick={() => void loadThreads()}
          icon={<RefreshCw size={14} />}
          loading={listLoading}
          aria-label={t("common.refresh")}
        />
      </Tooltip>
    </div>
  );

  const mobileList = listLoading ? (
    <div className={styles.conversationCardLoading}>
      <Spin />
    </div>
  ) : filteredThreads.length === 0 ? (
    <Empty description={t("memory.noConversations")} />
  ) : (
    <>
      <div className={styles.conversationCardGrid}>
        {paginatedThreads.map((thread) => (
          <ConversationThreadCard
            key={thread.thread_id}
            thread={thread}
            selected={selectedThread?.thread_id === thread.thread_id}
            deleting={deletingId === thread.thread_id}
            timeZone={serverTimezone}
            onView={openThread}
            onDelete={confirmDelete}
          />
        ))}
      </div>
      <div className={styles.conversationCardPagination}>
        <Pagination
          size="small"
          current={cardPage}
          pageSize={cardPageSize}
          total={filteredThreads.length}
          showSizeChanger
          pageSizeOptions={[...THREAD_LIST_PAGE_SIZE_OPTIONS]}
          showTotal={threadPaginationTotal}
          onChange={(page, size) => {
            setCardPage(page);
            if (size !== cardPageSize) {
              setCardPageSize(size);
              setCardPage(1);
            }
          }}
        />
      </div>
    </>
  );

  return (
    <>
      <div className={`${styles.conversationRecords} ${ui.page}`}>
        {toolbar}
        {isMobile ? (
          mobileList
        ) : (
          <Card className={styles.conversationTableCard} bordered={false}>
            <Table<OctopThread>
              className={styles.conversationTable}
              rowKey="thread_id"
              loading={listLoading}
              dataSource={filteredThreads}
              columns={columns}
              tableLayout="fixed"
              size="small"
              scroll={{ x: 726 }}
              locale={{ emptyText: t("memory.noConversations") }}
              pagination={{
                current: cardPage,
                pageSize: cardPageSize,
                onChange: (page, size) => {
                  setCardPage(size !== cardPageSize ? 1 : page);
                  setCardPageSize(size);
                },
                showSizeChanger: true,
                pageSizeOptions: THREAD_LIST_PAGE_SIZE_OPTIONS.map(String),
                showTotal: threadPaginationTotal,
              }}
              rowClassName={(row) =>
                selectedThread?.thread_id === row.thread_id
                  ? styles.conversationRowSelected
                  : ""
              }
            />
          </Card>
        )}
      </div>

      <Drawer
        open={drawerOpen}
        title={
          selectedThread
            ? selectedThread.title?.trim() || t("memory.untitledThread")
            : t("memory.conversationDetail")
        }
        width={isMobile ? "100%" : 520}
        placement="right"
        onClose={closeDrawer}
        destroyOnHidden
        className={styles.conversationDrawer}
      >
        {selectedThread ? (
          <div className={styles.conversationDrawerMeta}>
            <span className={styles.conversationDrawerMetaLabel}>
              {t("memory.conversationColumns.threadId")}
            </span>
            <Text
              type="secondary"
              className={styles.conversationDrawerThreadId}
              copyable
            >
              {selectedThread.thread_id}
            </Text>
          </div>
        ) : null}
        {historyLoading ? (
          <div className={styles.conversationDrawerLoading}>
            <Spin />
          </div>
        ) : visibleMessages.length === 0 ? (
          <Empty description={t("memory.noConversationMessages")} />
        ) : (
          <div
            ref={messagesContainerRef}
            className={styles.conversationMessages}
          >
            {historyHasMore || historyLoadingMore ? (
              <div className={styles.conversationLoadMore}>
                <Button
                  type="link"
                  size="small"
                  loading={historyLoadingMore}
                  disabled={!historyHasMore || historyLoadingMore}
                  onClick={() => void loadMoreHistory()}
                >
                  {historyLoadingMore
                    ? t("memory.loadingEarlierMessages")
                    : t("memory.loadEarlierMessages")}
                </Button>
              </div>
            ) : null}
            {visibleMessages.map((msg, index) => {
              const text = extractText(msg.content).trim();
              const role = msg.role || "unknown";
              const timeLabel = (() => {
                const tsMs = resolveMessageTimestampMs(msg.timestamp);
                return tsMs > 0 ? formatMessageTime(tsMs, serverTimezone) : "";
              })();
              return (
                <div
                  key={msg.id ?? `${role}-${index}`}
                  className={cx(
                    styles.conversationMessage,
                    styles[`conversationRole_${role}` as keyof typeof styles] ??
                      "",
                  )}
                >
                  <div className={styles.conversationMessageHeader}>
                    <span className={styles.conversationMessageRole}>
                      {roleLabel(role)}
                    </span>
                    {timeLabel ? (
                      <span className={styles.conversationMessageTime}>
                        {timeLabel}
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.conversationMessageBody}>
                    {role === "assistant" || role === "user" ? (
                      <Markdown
                        content={text}
                        className={styles.conversationMarkdown}
                      />
                    ) : (
                      <pre className={styles.conversationMessagePre}>
                        {text}
                      </pre>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Drawer>
    </>
  );
}
