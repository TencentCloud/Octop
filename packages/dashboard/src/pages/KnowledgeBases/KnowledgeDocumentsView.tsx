import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type UIEvent,
} from "react";
import { Button, Spin, Tag, Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Folder } from "lucide-react";
import {
  VirtuosoGrid,
  type ContextProp,
  type GridComponents,
  type GridItemProps,
  type GridListProps,
} from "react-virtuoso";
import { useTranslation } from "react-i18next";
import cx from "classnames";

import { ResizableTable } from "@/components/ResizableTable";
import type { KnowledgeDocument } from "../../api/modules/knowledgeBases";
import {
  OctopCard,
  OctopCardChips,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  octopCardStyles,
} from "../../components/OctopCard";
import { formatBytes } from "../../utils/embeddingDownload";
import { fileTreeIconSpec } from "../../utils/fileTreeIcon";
import { formatServerDateTime } from "../../utils/formatMessageTime";
import {
  computeCardGridColumns,
  type KnowledgeBrowsingMode,
} from "./knowledgeBrowserState";
import {
  knowledgeBasename,
  shouldOpenKnowledgeFolder,
  summarizeKnowledgeFolder,
} from "./knowledgeFolder";

const DOC_FORMAT_ICON_CLASS =
  "mt-px inline-flex size-7 shrink-0 items-center justify-center rounded-[7px]";
const DOC_TABLE_ICON_CLASS =
  "inline-flex size-[22px] shrink-0 items-center justify-center rounded-[6px]";
const DOC_CARD_GRID_VIRTUAL_CLASS =
  "box-border grid w-full gap-4 px-0.5 pt-1 pb-4 max-md:gap-3";
const DOC_CARD_GRID_ITEM_CLASS = "flex min-w-0 flex-col";
const DOCS_LOAD_MORE_FOOTER_CLASS =
  "flex shrink-0 items-center justify-center pt-2.5 pb-1";
const DOCS_LOAD_MORE_STATUS_CLASS =
  "inline-flex items-center gap-2 text-xs text-muted-foreground";
const DOC_FACTS_CLASS =
  "mx-4 mt-2 flex min-w-0 flex-col gap-0.5 text-xs leading-5 text-muted-foreground";
const DOC_FACT_ROW_CLASS =
  "flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap [&>span]:shrink-0";
const DOC_FACT_DOT_CLASS = "shrink-0 text-muted-foreground";
const DOC_FACT_TIME_CLASS =
  "ml-auto min-w-0 shrink overflow-hidden text-right text-ellipsis text-muted-foreground";
const DOC_EXCERPT_CLASS =
  "mx-4 mt-1 mb-3 line-clamp-2 h-11 max-h-11 min-h-11 overflow-hidden text-[13px] leading-[22px] break-words text-foreground/85";
const DOC_EXCERPT_EMPTY_CLASS = "text-muted-foreground";
const DOCS_VIEWPORT_CLASS =
  "flex min-h-0 min-w-0 flex-auto flex-col overflow-hidden max-md:h-[calc(100dvh-240px)] max-md:min-h-[360px]";
const TABLE_FILENAME_CLASS =
  "inline-flex max-w-full min-w-0 items-center gap-2";
const TABLE_ACTIONS_CLASS = "inline-flex items-center gap-1.5";
const CHUNK_COUNT_BTN_CLASS =
  "cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-primary disabled:cursor-not-allowed disabled:opacity-50";

const FOLDER_ICON_COLOR = "#d97706";
const TABLE_ROW_HEIGHT = 40;
const TABLE_HEADER_HEIGHT = 40;
const TABLE_FIXED_COLUMNS_WIDTH = 88 + 100 + 80 + 170 + 280;

function documentStatusStyle(
  status: KnowledgeDocument["status"],
): CSSProperties {
  if (status === "ready") return { color: "#088f50", background: "#e7f8f0" };
  if (status === "failed") return { color: "#d93026", background: "#fdecec" };
  if (status === "processing") {
    return { color: "#1a73e8", background: "#e8f0fe" };
  }
  return { color: "rgba(0,0,0,0.6)", background: "rgba(0,0,0,0.04)" };
}

function documentStatusColor(status: KnowledgeDocument["status"]) {
  if (status === "ready") return "success";
  if (status === "failed") return "error";
  if (status === "processing") return "processing";
  return "default";
}

function fileExtensionLabel(filename: string): string {
  const ext = filename.includes(".")
    ? filename.slice(filename.lastIndexOf(".") + 1)
    : "";
  return ext.trim().toUpperCase().slice(0, 5);
}

function DocumentFormatIcon({
  filename,
  size = 14,
  className,
  isDir = false,
}: {
  filename: string;
  size?: number;
  className?: string;
  isDir?: boolean;
}) {
  const { Icon, color } = isDir
    ? { Icon: Folder, color: FOLDER_ICON_COLOR }
    : fileTreeIconSpec(filename);
  return (
    <span
      className={className ?? DOC_FORMAT_ICON_CLASS}
      style={{ color, background: `${color}14` }}
      aria-hidden
    >
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}

interface CardGridContext {
  columns: number;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  loadMoreLabel: string;
  loadingMoreLabel: string;
}

const VirtuosoGridList = forwardRef<
  HTMLDivElement,
  GridListProps & ContextProp<CardGridContext>
>(function VirtuosoGridList(
  { style, children, className, context, ...rest },
  ref,
) {
  const columns = context?.columns ?? 1;
  return (
    <div
      ref={ref}
      {...rest}
      className={cx(DOC_CARD_GRID_VIRTUAL_CLASS, className)}
      style={{
        ...style,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
      }}
    >
      {children}
    </div>
  );
});

const VirtuosoGridItem = forwardRef<
  HTMLDivElement,
  GridItemProps & ContextProp<CardGridContext>
>(function VirtuosoGridItem(
  { children, className, style, context: _context, ...rest },
  ref,
) {
  return (
    <div
      ref={ref}
      {...rest}
      className={cx(DOC_CARD_GRID_ITEM_CLASS, className)}
      style={style}
    >
      {children}
    </div>
  );
});

function VirtuosoGridFooter({ context }: ContextProp<CardGridContext>) {
  if (!context || (!context.hasMore && !context.loadingMore)) return null;
  return (
    <div className={DOCS_LOAD_MORE_FOOTER_CLASS}>
      {context.loadingMore ? (
        <span className={DOCS_LOAD_MORE_STATUS_CLASS}>
          <Spin size="small" />
          <span>{context.loadingMoreLabel}</span>
        </span>
      ) : (
        <Button size="small" onClick={context.onLoadMore}>
          {context.loadMoreLabel}
        </Button>
      )}
    </div>
  );
}

const virtuosoGridComponents: GridComponents<CardGridContext> = {
  List: VirtuosoGridList as GridComponents<CardGridContext>["List"],
  Item: VirtuosoGridItem as GridComponents<CardGridContext>["Item"],
  Footer: VirtuosoGridFooter,
};

export interface KnowledgeDocumentsViewProps {
  entries: KnowledgeDocument[];
  /** Full KB document list when connected to a legacy (non-v2) server. */
  legacyDocuments?: KnowledgeDocument[];
  viewMode: "card" | "table";
  isMobile: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  timeZone: string;
  browsingMode: KnowledgeBrowsingMode;
  excerptsById: Record<string, string>;
  excerptLoadingIds: Set<string>;
  onLoadMore: () => void;
  onVisibleRangeChange: (range: {
    startIndex: number;
    endIndex: number;
  }) => void;
  onOpenFolder: (folderPath: string) => void;
  onOpenChunks: (document: KnowledgeDocument) => void;
  renderEntryName: (
    document: KnowledgeDocument,
    nameClass?: string,
    options?: { extension?: boolean; rename?: boolean },
  ) => ReactNode;
  renderDocumentQuickActions: (
    document: KnowledgeDocument,
    slot?: "start" | "end" | "all",
  ) => ReactNode;
  renderDocumentMenu: (document: KnowledgeDocument) => ReactNode;
}

export function KnowledgeDocumentsView({
  entries,
  legacyDocuments,
  viewMode,
  isMobile,
  hasMore,
  loadingMore,
  timeZone,
  browsingMode,
  excerptsById,
  excerptLoadingIds,
  onLoadMore,
  onVisibleRangeChange,
  onOpenFolder,
  onOpenChunks,
  renderEntryName,
  renderDocumentQuickActions,
  renderDocumentMenu,
}: KnowledgeDocumentsViewProps) {
  const { t, i18n } = useTranslation();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const lastReportedRangeRef = useRef<{
    startIndex: number;
    endIndex: number;
  } | null>(null);

  const reportVisibleRange = useCallback(
    (startIndex: number, endIndex: number) => {
      if (entries.length === 0) return;
      const clampedStart = Math.max(
        0,
        Math.min(startIndex, entries.length - 1),
      );
      const clampedEnd = Math.max(
        clampedStart,
        Math.min(endIndex, entries.length - 1),
      );
      const prev = lastReportedRangeRef.current;
      if (
        prev &&
        prev.startIndex === clampedStart &&
        prev.endIndex === clampedEnd
      ) {
        return;
      }
      lastReportedRangeRef.current = {
        startIndex: clampedStart,
        endIndex: clampedEnd,
      };
      onVisibleRangeChange({
        startIndex: clampedStart,
        endIndex: clampedEnd,
      });
    },
    [entries.length, onVisibleRangeChange],
  );

  useEffect(() => {
    lastReportedRangeRef.current = null;
  }, [viewMode]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const nextWidth = Math.floor(el.clientWidth);
      const nextHeight = Math.floor(el.clientHeight);
      setViewportSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      );
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode]);

  const columnsCount = useMemo(
    () =>
      computeCardGridColumns(
        viewportSize.width || (isMobile ? 390 : 1080),
        isMobile,
      ),
    [isMobile, viewportSize.width],
  );

  const footerHeight = hasMore || loadingMore ? 44 : 0;
  const tableBodyHeight = Math.max(
    220,
    (viewportSize.height || 520) - TABLE_HEADER_HEIGHT - footerHeight,
  );
  const tableContentWidth = Math.max(720, viewportSize.width || 960);
  const filenameColWidth = Math.max(
    220,
    tableContentWidth - TABLE_FIXED_COLUMNS_WIDTH - 16,
  );
  const tableScrollX = Math.max(
    tableContentWidth,
    filenameColWidth + TABLE_FIXED_COLUMNS_WIDTH,
  );

  // Report initial visible range for table view and JSDOM fallback (where
  // clientHeight is 0 so VirtuosoGrid's ResizeObserver cannot measure).
  useEffect(() => {
    if (entries.length === 0) return;
    if (viewMode === "table") {
      const visibleRows = Math.ceil(tableBodyHeight / TABLE_ROW_HEIGHT) + 2;
      reportVisibleRange(0, Math.min(entries.length - 1, visibleRows));
      return;
    }
    const el = viewportRef.current;
    if (el && el.clientHeight === 0) {
      reportVisibleRange(0, Math.min(entries.length - 1, 11));
    }
  }, [entries.length, reportVisibleRange, tableBodyHeight, viewMode]);

  const handleTableScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const target = event.currentTarget;
      const { scrollTop, clientHeight, scrollHeight } = target;
      const startIndex = Math.max(
        0,
        Math.floor(scrollTop / TABLE_ROW_HEIGHT) - 2,
      );
      const endIndex = Math.min(
        entries.length - 1,
        Math.ceil((scrollTop + clientHeight) / TABLE_ROW_HEIGHT) + 2,
      );
      reportVisibleRange(startIndex, endIndex);
      if (
        hasMore &&
        !loadingMore &&
        scrollHeight > 0 &&
        scrollTop + clientHeight >= scrollHeight - 240
      ) {
        onLoadMore();
      }
    },
    [entries.length, hasMore, loadingMore, onLoadMore, reportVisibleRange],
  );

  const gridContext = useMemo<CardGridContext>(
    () => ({
      columns: columnsCount,
      hasMore,
      loadingMore,
      onLoadMore,
      loadMoreLabel: t("knowledgeBases.loadMore"),
      loadingMoreLabel: t("knowledgeBases.loadingMore"),
    }),
    [columnsCount, hasMore, loadingMore, onLoadMore, t],
  );

  const renderCard = useCallback(
    (document: KnowledgeDocument) => {
      const name = knowledgeBasename(document.path || document.filename);
      const updatedLabel = formatServerDateTime(document.updated_at, timeZone);

      if (document.is_dir) {
        const folderPath = document.path || document.filename;
        const summary =
          browsingMode === "legacy" && legacyDocuments
            ? summarizeKnowledgeFolder(document, legacyDocuments)
            : null;
        const folderUpdatedAt = summary
          ? summary.updatedAt
          : document.updated_at;
        const folderUpdatedLabel =
          folderUpdatedAt > 0
            ? formatServerDateTime(folderUpdatedAt, timeZone)
            : "";
        const previewItems = summary
          ? summary.previewNames.join(
              i18n.language?.startsWith("zh") ? "、" : ", ",
            )
          : "";
        const previewText = !summary
          ? ""
          : summary.previewNames.length === 0
          ? ""
          : summary.moreCount > 0
          ? t("knowledgeBases.folderPreviewMore", {
              items: previewItems,
              count: summary.moreCount,
            })
          : t("knowledgeBases.folderPreviewItems", {
              items: previewItems,
            });
        return (
          <OctopCard
            clickable
            aria-label={name}
            data-kb-card-kind="folder"
            data-kb-entry-id={document.id}
            className="min-h-0 cursor-pointer"
            onClick={(event) => {
              if (!shouldOpenKnowledgeFolder(true, event)) return;
              onOpenFolder(folderPath);
            }}
          >
            <OctopCardHeader centered>
              <OctopCardIcon
                aria-hidden
                style={{
                  color: FOLDER_ICON_COLOR,
                  background: `${FOLDER_ICON_COLOR}14`,
                }}
              >
                <Folder size={22} strokeWidth={2} />
              </OctopCardIcon>
              <OctopCardTitleBlock>
                <OctopCardNameRow>
                  {renderEntryName(document, octopCardStyles.name, {
                    extension: false,
                    rename: false,
                  })}
                  <OctopCardState
                    style={{
                      color: FOLDER_ICON_COLOR,
                      background: `${FOLDER_ICON_COLOR}14`,
                    }}
                  >
                    {t("knowledgeBases.folder")}
                  </OctopCardState>
                </OctopCardNameRow>
              </OctopCardTitleBlock>
              <OctopCardHeaderActions data-kb-doc-actions="">
                {renderDocumentMenu(document)}
              </OctopCardHeaderActions>
            </OctopCardHeader>
            <div className={DOC_FACTS_CLASS}>
              <div className={DOC_FACT_ROW_CLASS}>
                {summary ? (
                  <>
                    <span>
                      {t("knowledgeBases.folderFileCount", {
                        count: summary.fileCount,
                      })}
                    </span>
                    {summary.subfolderCount > 0 ? (
                      <>
                        <span className={DOC_FACT_DOT_CLASS} aria-hidden>
                          ·
                        </span>
                        <span>
                          {t("knowledgeBases.folderSubfolderCount", {
                            count: summary.subfolderCount,
                          })}
                        </span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <span>{t("knowledgeBases.folder")}</span>
                )}
                {folderUpdatedLabel ? (
                  <span
                    className={DOC_FACT_TIME_CLASS}
                    title={folderUpdatedLabel}
                  >
                    {folderUpdatedLabel}
                  </span>
                ) : null}
              </div>
            </div>
            <p
              className={cx(
                DOC_EXCERPT_CLASS,
                (!summary || !previewText) && DOC_EXCERPT_EMPTY_CLASS,
              )}
              title={previewText || undefined}
            >
              {summary
                ? previewText || t("knowledgeBases.folderEmptyExcerpt")
                : t("knowledgeBases.folderCardHint")}
            </p>
            <OctopCardFooter>
              <OctopCardFooterStart>
                <OctopCardHint>
                  {t("knowledgeBases.clickToOpenFolder")}
                </OctopCardHint>
              </OctopCardFooterStart>
            </OctopCardFooter>
          </OctopCard>
        );
      }

      const spec = fileTreeIconSpec(name);
      const FormatIcon = spec.Icon;
      const typeLabel = fileExtensionLabel(name) || t("knowledgeBases.file");
      const hasCachedExcerpt = Object.prototype.hasOwnProperty.call(
        excerptsById,
        document.id,
      );
      const excerpt =
        browsingMode === "v2"
          ? hasCachedExcerpt
            ? excerptsById[document.id]
            : ""
          : document.chunk_excerpt?.trim() || "";
      const isLoadingExcerpt =
        browsingMode === "v2" &&
        document.status === "ready" &&
        !hasCachedExcerpt &&
        excerptLoadingIds.has(document.id);

      return (
        <OctopCard
          data-kb-card-kind="file"
          data-kb-entry-id={document.id}
          className="min-h-0"
        >
          <OctopCardHeader centered>
            <Tooltip
              title={
                <span>
                  {name}
                  <br />
                  {t("knowledgeBases.fileType")} {typeLabel}
                </span>
              }
            >
              <span className="inline-flex shrink-0">
                <OctopCardIcon
                  style={{
                    color: spec.color,
                    background: `${spec.color}14`,
                  }}
                >
                  <FormatIcon size={22} strokeWidth={2} />
                </OctopCardIcon>
              </span>
            </Tooltip>
            <OctopCardTitleBlock>
              <OctopCardNameRow>
                {renderEntryName(document, octopCardStyles.name, {
                  extension: false,
                  rename: false,
                })}
                <Tooltip
                  title={
                    document.error_message ||
                    t(`knowledgeBases.statuses.${document.status}`)
                  }
                >
                  <OctopCardState style={documentStatusStyle(document.status)}>
                    {t(`knowledgeBases.statusesShort.${document.status}`)}
                  </OctopCardState>
                </Tooltip>
              </OctopCardNameRow>
            </OctopCardTitleBlock>
            <OctopCardHeaderActions>
              {renderDocumentMenu(document)}
            </OctopCardHeaderActions>
          </OctopCardHeader>
          <div className={DOC_FACTS_CLASS}>
            <div className={DOC_FACT_ROW_CLASS}>
              <span>{formatBytes(document.byte_size)}</span>
              <span className={DOC_FACT_DOT_CLASS} aria-hidden>
                ·
              </span>
              <span>
                {t("knowledgeBases.chunkCount", {
                  count: document.chunk_count,
                })}
              </span>
              <span className={DOC_FACT_TIME_CLASS} title={updatedLabel}>
                {updatedLabel}
              </span>
            </div>
          </div>
          <p
            className={cx(DOC_EXCERPT_CLASS, !excerpt && DOC_EXCERPT_EMPTY_CLASS)}
            title={excerpt || undefined}
          >
            {excerpt ||
              (isLoadingExcerpt
                ? t("knowledgeBases.excerptLoading")
                : t("knowledgeBases.chunkExcerptEmpty"))}
          </p>
          <OctopCardFooter>
            <OctopCardFooterStart>
              <OctopCardChips
                data-kb-doc-actions=""
                onClick={(event) => event.stopPropagation()}
              >
                {renderDocumentQuickActions(document, "start")}
              </OctopCardChips>
            </OctopCardFooterStart>
            <OctopCardFooterRight
              data-kb-doc-actions=""
              onClick={(event) => event.stopPropagation()}
            >
              {renderDocumentQuickActions(document, "end")}
            </OctopCardFooterRight>
          </OctopCardFooter>
        </OctopCard>
      );
    },
    [
      browsingMode,
      excerptLoadingIds,
      excerptsById,
      i18n.language,
      legacyDocuments,
      onOpenFolder,
      renderDocumentMenu,
      renderDocumentQuickActions,
      renderEntryName,
      t,
      timeZone,
    ],
  );

  const tableColumns = useMemo<ColumnsType<KnowledgeDocument>>(
    () => [
      {
        title: t("knowledgeBases.filename"),
        key: "filename",
        width: filenameColWidth,
        ellipsis: true,
        render: (_, document) => {
          const name = knowledgeBasename(document.path || document.filename);
          return (
            <span className={TABLE_FILENAME_CLASS}>
              <DocumentFormatIcon
                filename={name}
                size={13}
                className={DOC_TABLE_ICON_CLASS}
                isDir={document.is_dir}
              />
              {renderEntryName(document)}
            </span>
          );
        },
      },
      {
        title: t("knowledgeBases.entryType"),
        key: "entry_type",
        width: 88,
        render: (_, document) =>
          document.is_dir
            ? t("knowledgeBases.folder")
            : t("knowledgeBases.file"),
      },
      {
        title: t("knowledgeBases.status"),
        key: "status",
        width: 100,
        render: (_, document) =>
          document.is_dir ? (
            "—"
          ) : (
            <Tooltip title={document.error_message || undefined}>
              <Tag color={documentStatusColor(document.status)}>
                {t(`knowledgeBases.statusesShort.${document.status}`)}
              </Tag>
            </Tooltip>
          ),
      },
      {
        title: t("knowledgeBases.chunks"),
        dataIndex: "chunk_count",
        key: "chunk_count",
        width: 80,
        render: (chunkCount: number, document) =>
          document.is_dir ? (
            "—"
          ) : (
            <button
              type="button"
              className={CHUNK_COUNT_BTN_CLASS}
              disabled={!chunkCount}
              onClick={(event) => {
                event.stopPropagation();
                onOpenChunks(document);
              }}
            >
              {chunkCount}
            </button>
          ),
      },
      {
        title: t("knowledgeBases.updatedAt"),
        dataIndex: "updated_at",
        key: "updated_at",
        width: 170,
        render: (updatedAt: number) =>
          formatServerDateTime(updatedAt, timeZone),
      },
      {
        title: t("common.actions"),
        key: "actions",
        width: 280,
        render: (_, document) => (
          <div
            className={TABLE_ACTIONS_CLASS}
            data-kb-doc-actions=""
            onClick={(event) => event.stopPropagation()}
          >
            <OctopCardChips>
              {renderDocumentQuickActions(document)}
            </OctopCardChips>
            {renderDocumentMenu(document)}
          </div>
        ),
      },
    ],
    [
      filenameColWidth,
      onOpenChunks,
      renderDocumentMenu,
      renderDocumentQuickActions,
      renderEntryName,
      t,
      timeZone,
    ],
  );

  if (viewMode === "card") {
    return (
      <div
        ref={viewportRef}
        className={DOCS_VIEWPORT_CLASS}
        data-kb-view="card"
      >
        <VirtuosoGrid
          style={{ height: "100%", width: "100%" }}
          data={entries}
          context={gridContext}
          components={virtuosoGridComponents}
          overscan={{ main: 200, reverse: 150 }}
          initialItemCount={Math.min(entries.length, 12)}
          computeItemKey={(_index, item) => item.id}
          rangeChanged={({ startIndex, endIndex }) =>
            reportVisibleRange(startIndex, endIndex)
          }
          endReached={() => {
            if (hasMore && !loadingMore) onLoadMore();
          }}
          itemContent={(_index, document) => renderCard(document)}
        />
      </div>
    );
  }

  return (
    <div ref={viewportRef} className={DOCS_VIEWPORT_CLASS} data-kb-view="table">
      <ResizableTable
        virtual
        storageKey="kb-documents"
        size="small"
        rowKey="id"
        pagination={false}
        scroll={{ x: tableScrollX, y: tableBodyHeight }}
        onScroll={handleTableScroll}
        dataSource={entries}
        onRow={(document) => ({
          onClick: document.is_dir
            ? (event) => {
                if (!shouldOpenKnowledgeFolder(true, event)) return;
                onOpenFolder(document.path || document.filename);
              }
            : undefined,
        })}
        locale={{
          emptyText: t("knowledgeBases.emptyDocuments"),
        }}
        columns={tableColumns}
      />
      {hasMore || loadingMore ? (
        <div className={DOCS_LOAD_MORE_FOOTER_CLASS}>
          {loadingMore ? (
            <span className={DOCS_LOAD_MORE_STATUS_CLASS}>
              <Spin size="small" />
              <span>{t("knowledgeBases.loadingMore")}</span>
            </span>
          ) : (
            <Button size="small" onClick={onLoadMore}>
              {t("knowledgeBases.loadMore")}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
