import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Search, X } from "lucide-react";
import { isImeComposing } from "../../utils/ime";
import type {
  ConversationGroupItem,
  ConversationHitItem,
  ExpertHitItem,
  FileHitItem,
  SearchScope,
} from "../../api/modules/threadSearch";
import type { useGlobalThreadSearch } from "../../hooks/useGlobalThreadSearch";
import { isNonCjkSingleCharQuery } from "../../utils/searchQuery";
import HighlightedText from "./HighlightedText";
import styles from "./GlobalSearchModal.module.less";

type SearchApi = ReturnType<typeof useGlobalThreadSearch>;

export interface GlobalSearchModalProps {
  open: boolean;
  search: SearchApi;
  onClose: () => void;
  onOpenExpert: (item: ExpertHitItem) => void;
  onOpenConversation: (
    item: ConversationGroupItem | ConversationHitItem,
  ) => void;
  onOpenFile: (item: FileHitItem) => void;
  onBackToThread: (item: FileHitItem) => void;
}

type FlatItem =
  | { kind: "expert"; item: ExpertHitItem }
  | { kind: "file"; item: FileHitItem }
  | { kind: "conversation"; item: ConversationGroupItem }
  | { kind: "hit"; item: ConversationHitItem };

const SCOPES: SearchScope[] = ["all", "experts", "files", "conversations"];

export default function GlobalSearchModal({
  open,
  search,
  onClose,
  onOpenExpert,
  onOpenConversation,
  onOpenFile,
  onBackToThread,
}: GlobalSearchModalProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const flatItems = useMemo<FlatItem[]>(() => {
    if (search.expanded) {
      return search.expanded.items.map((item) => ({ kind: "hit", item }));
    }
    const rows: FlatItem[] = [];
    if (search.scope === "all" || search.scope === "experts") {
      rows.push(
        ...search.experts.items.map((item) => ({
          kind: "expert" as const,
          item,
        })),
      );
    }
    if (search.scope === "all" || search.scope === "files") {
      rows.push(
        ...search.files.items.map((item) => ({ kind: "file" as const, item })),
      );
    }
    if (search.scope === "all" || search.scope === "conversations") {
      rows.push(
        ...search.conversations.items.map((item) => ({
          kind: "conversation" as const,
          item,
        })),
      );
    }
    return rows;
  }, [search]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const body = bodyRef.current;
    if (body) body.scrollTop = search.scrollTop;
  }, [open, search.scrollTop]);

  useEffect(() => {
    if (!open) return;
    const sentinel = sentinelRef.current;
    const root = bodyRef.current;
    if (!sentinel || !root) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (search.error) return;
        if (search.expanded) void search.loadMoreExpanded();
        else if (search.scope === "experts") return;
        else if (search.scope === "files") void search.loadMoreFiles();
        else void search.loadMoreConversations();
      },
      { root, rootMargin: "80px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [open, search]);

  const activate = useCallback(
    (row: FlatItem | undefined) => {
      if (!row) return;
      if (row.kind === "expert") onOpenExpert(row.item);
      else if (row.kind === "file") onOpenFile(row.item);
      else onOpenConversation(row.item);
    },
    [onOpenConversation, onOpenExpert, onOpenFile],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isImeComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) =>
        flatItems.length === 0 ? 0 : Math.min(flatItems.length - 1, index + 1),
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
      return;
    }
    if (event.key === "Enter") {
      if (event.target === inputRef.current) {
        event.preventDefault();
        search.submitNow();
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
  const showTitleOnlyHint =
    search.singleCharTitleOnly || isNonCjkSingleCharQuery(search.query);
  const conversations = search.conversations;
  const files = search.files;
  const canLoadMoreConversations =
    Boolean(conversations.nextCursor) && !conversations.scanPending;
  const canLoadMoreFiles = Boolean(files.nextCursor) && !files.scanPending;
  const canLoadMoreExpanded =
    Boolean(search.expanded?.nextCursor) && !search.expanded?.scanPending;
  const scanning =
    conversations.scanPending ||
    files.scanPending ||
    Boolean(search.expanded?.scanPending);
  const showEmpty =
    !search.loading &&
    !scanning &&
    search.submittedQuery &&
    flatItems.length === 0 &&
    !search.error;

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
          <Search size={16} aria-hidden />
          <input
            ref={inputRef}
            className={styles.searchInput}
            value={search.query}
            onChange={(event) => search.setQuery(event.target.value)}
            placeholder={t(
              "chat.globalSearch.placeholder",
              "搜索专家、文件或会话",
            )}
            aria-label={t(
              "chat.globalSearch.placeholder",
              "搜索专家、文件或会话",
            )}
          />
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label={t("chat.globalSearch.close", "关闭搜索")}
          >
            <X size={16} aria-hidden />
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
              {t(`chat.globalSearch.scope.${scope}`, scope)}
            </button>
          ))}
        </div>
        <div className={styles.statusRow}>
          {status?.state === "backfilling" || status?.running ? (
            <span>
              {t("chat.globalSearch.backfilling", "正在回填历史索引")}
            </span>
          ) : status?.state === "partial_failed" ? (
            <span>
              {t("chat.globalSearch.partialFailed", "部分会话索引失败")}
            </span>
          ) : status?.state === "degraded" ? (
            <span>
              {t(
                "chat.globalSearch.degraded",
                "正文索引不可用，仍可搜索标题、专家和文件",
              )}
            </span>
          ) : (
            <span>{t("chat.globalSearch.searchable", "可以搜索")}</span>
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
          {search.expanded ? (
            <section className={styles.section}>
              <div className={styles.sectionTitle}>
                <span>{t("chat.globalSearch.threadHits", "会话内命中")}</span>
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => search.collapseThread()}
                >
                  {t("chat.globalSearch.backToGroups", "返回会话列表")}
                </button>
              </div>
              {search.expanded.items.map((item, index) => (
                <button
                  key={`${item.thread_id}-${item.anchor_key ?? index}`}
                  type="button"
                  className={`${styles.item} ${
                    activeIndex === index ? styles.itemActive : ""
                  }`}
                  onClick={() => onOpenConversation(item)}
                >
                  <div className={styles.itemTitle}>
                    {item.title ||
                      t("chat.globalSearch.untitled", "未命名会话")}
                  </div>
                  <div className={styles.itemMeta}>
                    <HighlightedText
                      text={item.snippet}
                      highlights={item.highlights}
                    />
                  </div>
                </button>
              ))}
            </section>
          ) : (
            <>
              {(search.scope === "all" || search.scope === "experts") &&
              search.experts.items.length > 0 ? (
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>
                    {t("chat.globalSearch.experts", "专家")}
                  </div>
                  {search.experts.items.map((item) => {
                    const index = flatItems.findIndex(
                      (row) =>
                        row.kind === "expert" &&
                        row.item.agent_id === item.agent_id,
                    );
                    return (
                      <button
                        key={item.agent_id}
                        type="button"
                        className={`${styles.item} ${
                          activeIndex === index ? styles.itemActive : ""
                        }`}
                        onClick={() => onOpenExpert(item)}
                      >
                        <div className={styles.itemTitle}>
                          <HighlightedText
                            text={item.name}
                            highlights={item.highlights}
                          />
                        </div>
                        {item.description ? (
                          <div className={styles.itemMeta}>
                            {item.description}
                          </div>
                        ) : null}
                      </button>
                    );
                  })}
                </section>
              ) : null}
              {(search.scope === "all" || search.scope === "files") &&
              search.files.items.length > 0 ? (
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>
                    <span>{t("chat.globalSearch.files", "文件")}</span>
                    {search.scope === "all" ? (
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => search.setScope("files")}
                      >
                        {t("chat.globalSearch.more", "更多")}
                      </button>
                    ) : null}
                  </div>
                  {search.files.items.map((item) => {
                    const index = flatItems.findIndex(
                      (row) =>
                        row.kind === "file" &&
                        row.item.relative_path === item.relative_path &&
                        row.item.thread_id === item.thread_id,
                    );
                    return (
                      <div
                        key={`${item.thread_id}-${item.producer_agent_id}-${item.relative_path}`}
                        className={`${styles.item} ${
                          activeIndex === index ? styles.itemActive : ""
                        }`}
                      >
                        <div className={styles.itemTitle}>
                          <HighlightedText
                            text={item.filename}
                            highlights={item.highlights}
                          />
                        </div>
                        <div
                          className={`${styles.itemMeta} ${styles.filePath}`}
                        >
                          {item.relative_path}
                        </div>
                        <div className={styles.itemActions}>
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => onOpenFile(item)}
                          >
                            {t("chat.globalSearch.openFile", "打开文件")}
                          </button>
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
                  })}
                </section>
              ) : null}
              {(search.scope === "all" || search.scope === "conversations") &&
              search.conversations.items.length > 0 ? (
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>
                    <span>{t("chat.globalSearch.conversations", "会话")}</span>
                    {search.scope === "all" ? (
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => search.setScope("conversations")}
                      >
                        {t("chat.globalSearch.more", "更多")}
                      </button>
                    ) : null}
                  </div>
                  {search.conversations.items.map((item) => {
                    const index = flatItems.findIndex(
                      (row) =>
                        row.kind === "conversation" &&
                        row.item.thread_id === item.thread_id,
                    );
                    return (
                      <div
                        key={item.thread_id}
                        className={`${styles.item} ${
                          activeIndex === index ? styles.itemActive : ""
                        }`}
                      >
                        <button
                          type="button"
                          className={styles.item}
                          onClick={() => onOpenConversation(item.best_hit)}
                        >
                          <div className={styles.itemTitle}>
                            {item.title ||
                              t("chat.globalSearch.untitled", "未命名会话")}
                          </div>
                          <div className={styles.itemMeta}>
                            <HighlightedText
                              text={item.best_hit.snippet}
                              highlights={item.best_hit.highlights}
                            />
                          </div>
                        </button>
                        {item.hit_count > 1 ? (
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() =>
                              void search.expandThread(item.thread_id)
                            }
                          >
                            {t(
                              "chat.globalSearch.expandHits",
                              "展开 {{count}} 条命中",
                              {
                                count: item.hit_count,
                              },
                            )}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              ) : null}
            </>
          )}
          {showEmpty ? (
            <div className={styles.empty}>
              {t("chat.globalSearch.empty", "没有找到匹配结果")}
            </div>
          ) : null}
          {search.expanded && canLoadMoreExpanded ? (
            <div className={styles.loadMore}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => void search.loadMoreExpanded()}
              >
                {t("chat.globalSearch.loadMore", "加载更多")}
              </button>
            </div>
          ) : null}
          {!search.expanded &&
          (search.scope === "conversations" || search.scope === "all") &&
          canLoadMoreConversations ? (
            <div className={styles.loadMore}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => void search.loadMoreConversations()}
              >
                {t("chat.globalSearch.loadMore", "加载更多")}
              </button>
            </div>
          ) : null}
          {!search.expanded && search.scope === "files" && canLoadMoreFiles ? (
            <div className={styles.loadMore}>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => void search.loadMoreFiles()}
              >
                {t("chat.globalSearch.loadMore", "加载更多")}
              </button>
            </div>
          ) : null}
          <div ref={sentinelRef} style={{ height: 1 }} />
        </div>
      </div>
    </div>
  );
}
