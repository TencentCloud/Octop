import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { FileSearch, FileText, MessageCircle, Search, X } from "lucide-react";
import { useServerTimezone } from "../../hooks/useServerTimezone";
import { formatRelativeTime } from "../../utils/searchTime";
import { isImeComposing } from "../../utils/ime";
import {
  SEARCH_MAX_QUERY_CHARS,
  type ConversationHitItem,
  type FileHitItem,
  type SearchScope,
} from "../../api/modules/threadSearch";
import {
  hitKey,
  type useGlobalThreadSearch,
} from "../../hooks/useGlobalThreadSearch";
import { isNonCjkSingleCharQuery } from "../../utils/searchQuery";
import HighlightedText from "./HighlightedText";
import styles from "./GlobalSearchModal.module.less";

type SearchApi = ReturnType<typeof useGlobalThreadSearch>;

export interface GlobalSearchModalProps {
  open: boolean;
  search: SearchApi;
  agentNames?: ReadonlyMap<string, string>;
  onClose: () => void;
  onOpenConversation: (item: ConversationHitItem) => void;
  onOpenFile: (item: FileHitItem) => void;
  onBackToThread: (item: FileHitItem) => void;
}

type FlatItem =
  | { kind: "file"; item: FileHitItem }
  | { kind: "conversation"; item: ConversationHitItem };

const SCOPES: SearchScope[] = ["conversations", "files"];
const SCOPE_LABELS = { conversations: "会话", files: "文件" };

export default function GlobalSearchModal({
  open,
  search,
  agentNames,
  onClose,
  onOpenConversation,
  onOpenFile,
  onBackToThread,
}: GlobalSearchModalProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const showRecent =
    search.scope === "conversations" &&
    !search.query.trim() &&
    !search.submittedQuery;
  const conversationItems = showRecent
    ? search.recent
    : search.conversations.items;
  const flatItems = useMemo<FlatItem[]>(() => {
    if (search.scope === "files") {
      return search.files.items.map((item) => ({ kind: "file", item }));
    }
    return conversationItems.map((item) => ({
      kind: "conversation",
      item,
    }));
  }, [search.scope, search.files.items, conversationItems]);

  const times = useMemo(() => {
    if (!open) return [];
    const now = new Date();
    return flatItems.map(({ item }) =>
      formatRelativeTime(item.last_active, timeZone, t, now),
    );
  }, [flatItems, open, timeZone, t]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [open, search.scope, search.submittedQuery, showRecent]);

  const appliedRestoreSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    if (search.restoreScrollSeq === appliedRestoreSeqRef.current) return;
    if (search.loading) return;
    const body = bodyRef.current;
    if (!body) return;
    appliedRestoreSeqRef.current = search.restoreScrollSeq;
    body.scrollTop = search.scrollTop;
  }, [
    open,
    search.loading,
    search.restoreScrollSeq,
    search.scrollTop,
    flatItems.length,
  ]);

  const { nextCursor, scanPending: scanning } = search[search.scope];
  const loadMore =
    !showRecent &&
    nextCursor &&
    !scanning &&
    (search.scope === "files"
      ? search.loadMoreFiles
      : search.loadMoreConversations);

  useEffect(() => {
    if (
      !open ||
      !loadMore ||
      search.error ||
      search.loading ||
      search.loadingMore
    ) {
      return;
    }
    const sentinel = sentinelRef.current;
    const root = bodyRef.current;
    if (!sentinel || !root) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        void loadMore();
      },
      { root, rootMargin: "80px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [open, loadMore, search.error, search.loading, search.loadingMore]);

  const activate = useCallback(
    (row: FlatItem | undefined) => {
      if (!row) return;
      if (row.kind === "file") onOpenFile(row.item);
      else onOpenConversation(row.item);
    },
    [onOpenConversation, onOpenFile],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isImeComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!flatItems.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(
        0,
        Math.min(flatItems.length - 1, activeIndex + step),
      );
      setActiveIndex(next);
      bodyRef.current
        ?.querySelector(`[data-search-index="${next}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (event.key === "Enter") {
      if (event.target === inputRef.current) {
        const trimmed = search.query.trim();
        const active = flatItems[activeIndex];
        if (!trimmed && !active) return;
        event.preventDefault();
        if (
          !trimmed ||
          (trimmed === search.submittedQuery.trim() &&
            !search.loading &&
            active)
        ) {
          activate(active);
        } else {
          search.submitNow();
        }
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("button, a, [role='button'], [role='tab']")
      ) {
        return;
      }
      event.preventDefault();
      activate(flatItems[activeIndex]);
    }
  };

  if (!open) return null;

  const status = search.status;
  const busy = status?.running || status?.state === "backfilling";
  const showStatus =
    busy || status?.state === "partial_failed" || status?.state === "degraded";
  const untitled = t("chat.globalSearch.untitled", "未命名会话");
  const roleLabels = {
    title: t("chat.globalSearch.role.title", "标题"),
    user: t("chat.globalSearch.role.user", "我"),
    assistant: t("chat.globalSearch.role.assistant", "助手"),
  };
  const showTitleOnlyHint =
    search.scope === "conversations" &&
    (search.singleCharTitleOnly || isNonCjkSingleCharQuery(search.query));
  const noItems =
    !search.loading && !scanning && flatItems.length === 0 && !search.error;
  const showEmpty = noItems && search.submittedQuery.trim();
  const showFileHint =
    noItems && search.scope === "files" && !search.query.trim() && !showEmpty;

  return (
    <div
      className={styles.overlay}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={t("chat.globalSearch.title", "搜索")}
        onKeyDown={onKeyDown}
      >
        <div className={styles.header}>
          <div className={styles.inputWrap}>
            <Search size={20} strokeWidth={1.8} aria-hidden />
            <input
              ref={inputRef}
              className={styles.searchInput}
              maxLength={SEARCH_MAX_QUERY_CHARS}
              value={search.query}
              onChange={(event) => search.setQuery(event.target.value)}
              placeholder={t(
                "chat.globalSearch.placeholder",
                "搜索会话或文件名",
              )}
              aria-label={t(
                "chat.globalSearch.placeholder",
                "搜索会话或文件名",
              )}
            />
            {search.query.length > 0 ? (
              <button
                type="button"
                className={styles.clearBtn}
                aria-label={t("chat.globalSearch.clear", "清空搜索")}
                onClick={() => {
                  search.setQuery("");
                  inputRef.current?.focus();
                }}
              >
                {t("chat.globalSearch.clearLabel", "清空")}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t("chat.globalSearch.close", "关闭搜索")}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className={styles.tabs} role="tablist">
          {SCOPES.map((scope) => (
            <button
              key={scope}
              type="button"
              role="tab"
              aria-selected={search.scope === scope}
              className={`${styles.tab} ${
                search.scope === scope ? styles.tabActive : ""
              }`}
              onClick={() => search.setScope(scope)}
            >
              {t(`chat.globalSearch.scope.${scope}`, SCOPE_LABELS[scope])}
            </button>
          ))}
        </div>
        {showStatus ? (
          <div className={styles.statusRow}>
            {busy ? (
              <span>
                {t("chat.globalSearch.backfilling", "正在回填历史索引")}
              </span>
            ) : status?.state === "partial_failed" ? (
              <span>
                {t("chat.globalSearch.partialFailed", "部分会话索引失败")}
              </span>
            ) : (
              <span>
                {t(
                  "chat.globalSearch.degraded",
                  "正文索引不可用，仍可搜索会话标题和文件名",
                )}
              </span>
            )}
            {typeof search.progress === "number" && status?.running ? (
              <div className={styles.progressTrack} aria-hidden>
                <div
                  className={styles.progressBar}
                  style={{ width: `${search.progress}%` }}
                />
              </div>
            ) : null}
            {status?.state === "partial_failed" ? (
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => void search.retryFailedIndex()}
              >
                {t("chat.globalSearch.retryIndex", "重试失败项")}
              </button>
            ) : null}
          </div>
        ) : null}
        {showTitleOnlyHint ? (
          <div className={styles.hint}>
            {t(
              "chat.globalSearch.singleCharTitleOnly",
              "单个非中文字符只匹配会话标题，输入至少 2 个字符可搜索正文。",
            )}
          </div>
        ) : null}
        {search.warmupError ? (
          <div className={styles.error}>{search.warmupError}</div>
        ) : null}
        {search.error ? (
          <div className={styles.error}>
            {search.error}{" "}
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => void search.retry()}
            >
              {t("chat.globalSearch.retry", "重试")}
            </button>
          </div>
        ) : null}
        <div
          className={styles.body}
          ref={bodyRef}
          onScroll={(event) =>
            search.setScrollTop(event.currentTarget.scrollTop)
          }
        >
          {search.loading ? (
            <div className={styles.hint}>
              {t("chat.globalSearch.searching", "正在搜索…")}
            </div>
          ) : null}
          {scanning ? (
            <div className={styles.hint}>
              {t("chat.globalSearch.scanning", "正在继续查找")}
            </div>
          ) : null}
          {flatItems.length > 0 ? (
            <section className={styles.section}>
              {showRecent ? (
                <div className={styles.sectionTitle}>
                  {t("chat.globalSearch.recent", "最近会话")}
                </div>
              ) : null}
              {flatItems.map((row, index) => {
                const rowProps = {
                  "data-search-index": index,
                  className: `${styles.item} ${
                    activeIndex === index ? styles.itemActive : ""
                  }`,
                  onMouseMove: () => setActiveIndex(index),
                  onFocus: () => setActiveIndex(index),
                };
                const time = (
                  <span className={styles.time}>{times[index]}</span>
                );
                if (row.kind === "file") {
                  const { item } = row;
                  const producer =
                    item.producer_agent_name ||
                    agentNames?.get(item.producer_agent_id) ||
                    item.producer_agent_id;
                  return (
                    <div
                      key={`${item.thread_id}-${item.producer_agent_id}-${item.relative_path}`}
                      {...rowProps}
                    >
                      <div className={styles.itemHeader}>
                        <FileText
                          className={styles.itemIcon}
                          size={17}
                          aria-hidden
                        />
                        <div className={styles.itemTitle}>
                          <HighlightedText
                            text={item.filename}
                            highlights={item.highlights}
                          />
                        </div>
                        {time}
                      </div>
                      <div className={styles.itemMeta}>
                        {producer} · {item.title || untitled}
                      </div>
                      {item.relative_path !== item.filename && (
                        <div className={styles.filePath}>
                          {item.relative_path}
                        </div>
                      )}
                      <div className={styles.itemActions}>
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() => onOpenFile(item)}
                        >
                          {t("chat.globalSearch.openFile", "打开文件")}
                        </button>
                        <span aria-hidden>·</span>
                        <button
                          type="button"
                          className={styles.linkBtn}
                          onClick={() => onBackToThread(item)}
                        >
                          {t("chat.globalSearch.backToThread", "回到会话")}
                        </button>
                      </div>
                    </div>
                  );
                }
                const { item } = row;
                const name =
                  item.agent_name ||
                  agentNames?.get(item.agent_id) ||
                  item.agent_id;
                const role =
                  item.role ?? (item.msg_seq == null ? "title" : "assistant");
                return (
                  <button
                    key={hitKey(item)}
                    {...rowProps}
                    type="button"
                    onClick={() => onOpenConversation(item)}
                  >
                    <div className={styles.itemHeader}>
                      <MessageCircle
                        className={styles.itemIcon}
                        size={16}
                        aria-hidden
                      />
                      <span className={styles.itemTitle}>
                        {!showRecent && role === "title" ? (
                          <HighlightedText
                            text={item.snippet || item.title || untitled}
                            highlights={item.highlights}
                          />
                        ) : (
                          item.title || untitled
                        )}
                      </span>
                      {!showRecent && (
                        <span className={styles.roleBadge}>
                          {roleLabels[role]}
                        </span>
                      )}
                      <span className={styles.agentName}>{name}</span>
                      {time}
                    </div>
                    {!showRecent && role !== "title" ? (
                      <div className={styles.itemMeta}>
                        <HighlightedText
                          text={item.snippet}
                          highlights={item.highlights}
                        />
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </section>
          ) : null}
          {showFileHint ? (
            <div className={styles.empty}>
              <FileSearch size={24} strokeWidth={1.5} aria-hidden />
              {t(
                "chat.globalSearch.fileHint",
                "输入文件名或扩展名，查找会话中的文件",
              )}
            </div>
          ) : null}
          {showEmpty ? (
            <div className={styles.empty}>
              {t("chat.globalSearch.empty", "没有找到匹配结果")}
              {search.scope === "conversations" ? (
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() => search.setScope("files")}
                  >
                    {t("chat.globalSearch.searchInFiles", "按文件名查找")}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          {loadMore ? (
            <div className={styles.loadMore}>
              <button
                type="button"
                className={styles.linkBtn}
                disabled={search.loading || search.loadingMore}
                onClick={() => void loadMore()}
              >
                {t("chat.globalSearch.loadMore", "加载更多")}
              </button>
            </div>
          ) : null}
          <div ref={sentinelRef} style={{ height: 1 }} />
        </div>
        <div className={styles.footer}>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            {t("chat.globalSearch.shortcuts.navigate", "选择")}
          </span>
          <span>
            <kbd>↵</kbd>
            {t("chat.globalSearch.shortcuts.open", "打开")}
          </span>
          <span>
            <kbd>Esc</kbd>
            {t("chat.globalSearch.shortcuts.close", "关闭")}
          </span>
        </div>
      </div>
    </div>
  );
}
