import {
  Button,
  Drawer,
  Empty,
  Space,
  Spin,
  Tooltip,
  Typography,
  cn as cx,
  type ColumnsType,
} from "@octop/ui";
import {
  Clock3,
  Eye,
  MessageSquare,
  MessagesSquare,
  Trash2,
} from "lucide-react";
import type { TFunction } from "i18next";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import Markdown from "@/components/Markdown/LazyMarkdown";
import type { OctopThread } from "@/api/modules/octopThreads";
import { extractText } from "@/utils/messageParser";
import {
  CHANNEL_ICONS,
  CHANNEL_LABEL_KEYS,
  CHANNEL_LABELS,
  type ChannelKey,
} from "@/constants/channels";
import {
  formatMessageTime,
  formatServerDateTime,
  resolveMessageTimestampMs,
} from "@/utils/formatMessageTime";
import { libraryStyles as ui } from "./memoryStyles";
import { conversationStyles as styles } from "./memoryWorkspaceStyles";

const { Text } = Typography;

export interface HistoryMessage {
  role: string;
  content: unknown;
  id?: string;
  timestamp?: number;
}

export function formatThreadTime(epochSec: number, timeZone: string): string {
  return formatServerDateTime(epochSec, timeZone);
}

export function ConversationChannel({ channel }: { channel: string }) {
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

export function ConversationThreadCard({
  thread,
  selected,
  deleting,
  timeZone,
  onView,
  onDelete,
}: {
  thread: OctopThread;
  selected: boolean;
  deleting: boolean;
  timeZone: string;
  onView: (thread: OctopThread) => void;
  onDelete: (thread: OctopThread) => void;
}) {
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

export function ConversationHistoryDrawer({
  open,
  isMobile,
  selectedThread,
  historyLoading,
  historyHasMore,
  historyLoadingMore,
  visibleMessages,
  messagesContainerRef,
  serverTimezone,
  roleLabel,
  onClose,
  onLoadMore,
}: {
  open: boolean;
  isMobile: boolean;
  selectedThread: OctopThread | null;
  historyLoading: boolean;
  historyHasMore: boolean;
  historyLoadingMore: boolean;
  visibleMessages: HistoryMessage[];
  messagesContainerRef: RefObject<HTMLDivElement | null>;
  serverTimezone: string;
  roleLabel: (role: string) => string;
  onClose: () => void;
  onLoadMore: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Drawer
      open={open}
      title={
        selectedThread
          ? selectedThread.title?.trim() || t("memory.untitledThread")
          : t("memory.conversationDetail")
      }
      width={isMobile ? "100%" : 520}
      placement="right"
      onClose={onClose}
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
        <div ref={messagesContainerRef} className={styles.conversationMessages}>
          {historyHasMore || historyLoadingMore ? (
            <div className={styles.conversationLoadMore}>
              <Button
                type="link"
                size="small"
                loading={historyLoadingMore}
                disabled={!historyHasMore || historyLoadingMore}
                onClick={onLoadMore}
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
            const tsMs = resolveMessageTimestampMs(msg.timestamp);
            const timeLabel =
              tsMs > 0 ? formatMessageTime(tsMs, serverTimezone) : "";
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
                    <pre className={styles.conversationMessagePre}>{text}</pre>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Drawer>
  );
}

export function buildConversationColumns({
  t,
  serverTimezone,
  deletingId,
  onOpenThread,
  onConfirmDelete,
}: {
  t: TFunction;
  serverTimezone: string;
  deletingId: string | null;
  onOpenThread: (thread: OctopThread) => void;
  onConfirmDelete: (thread: OctopThread) => void;
}): ColumnsType<OctopThread> {
  return [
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
          onClick={() => onOpenThread(thread)}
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
              onClick={() => onOpenThread(row)}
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
              onClick={() => onConfirmDelete(row)}
            />
          </Tooltip>
        </Space>
      ),
    },
  ];
}
