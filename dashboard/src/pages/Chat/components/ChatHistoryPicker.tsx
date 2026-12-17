import { Button, Empty, Input, Modal, Spin } from "antd";
import { Check, MessageSquareText, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Session } from "../hooks/useSessions";
import styles from "./ChatHistoryPicker.module.less";

interface Props {
  open: boolean;
  sessions: Session[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  selectedIds: string[];
  pendingId?: string;
  onClose: () => void;
  onAfterClose: () => void;
  onLoadMore: () => void;
  onSelect: (session: Session) => void;
}

export default function ChatHistoryPicker({
  open,
  sessions,
  loading,
  hasMore,
  loadingMore,
  selectedIds,
  pendingId,
  onClose,
  onAfterClose,
  onLoadMore,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const filtered = sessions.filter((session) =>
    session.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <Modal
      title={t("mention.history")}
      open={open}
      onCancel={onClose}
      afterClose={() => {
        setQuery("");
        onAfterClose();
      }}
      footer={
        <Button type="primary" onClick={onClose} disabled={Boolean(pendingId)}>
          {t("mention.historyDone", { count: selectedIds.length })}
        </Button>
      }
      width={480}
    >
      <p className={styles.description}>
        {t("mention.historyContextDescription")}
      </p>
      <Input
        allowClear
        prefix={<Search size={15} />}
        placeholder={t("mention.historySearch")}
        aria-label={t("mention.historySearch")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <Spin spinning={loading}>
        <div className={styles.results} aria-label={t("mention.history")}>
          {filtered.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t(query ? "mention.empty" : "mention.historyEmpty")}
            />
          ) : (
            filtered.map((session) => (
              <button
                className={styles.row}
                key={session.id}
                type="button"
                disabled={Boolean(pendingId)}
                aria-pressed={selectedIds.includes(session.id)}
                onClick={() => onSelect(session)}
              >
                <span className={styles.icon}>
                  <MessageSquareText size={16} />
                </span>
                <span className={styles.title}>{session.name}</span>
                {pendingId === session.id ? (
                  <Spin size="small" />
                ) : (
                  selectedIds.includes(session.id) && <Check size={16} />
                )}
              </button>
            ))
          )}
        </div>
      </Spin>
      {hasMore && (
        <Button block loading={loadingMore} onClick={onLoadMore}>
          {t("mention.historyLoadMore")}
        </Button>
      )}
    </Modal>
  );
}
