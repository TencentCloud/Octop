import {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from "react";
import { Button, Spin, cn } from "@octop/ui";
import {
  VirtuosoGrid,
  type ContextProp,
  type GridComponents,
  type GridItemProps,
  type GridListProps,
} from "react-virtuoso";
import { useTranslation } from "react-i18next";
import { ResizableTable } from "@/components/ResizableTable";
import type { KnowledgeDocument } from "@/api/modules/knowledgeBases";
import {
  computeCardGridColumns,
  type KnowledgeBrowsingMode,
} from "./knowledgeBrowserState";
import { shouldOpenKnowledgeFolder } from "./knowledgeFolder";
import { KnowledgeDocumentCard } from "./KnowledgeDocumentCard";
import { buildKnowledgeDocumentColumns } from "./knowledgeDocumentsColumns";

const DOC_CARD_GRID_VIRTUAL_CLASS =
  "box-border grid w-full gap-4 px-0.5 pt-1 pb-4 max-md:gap-3";
const DOC_CARD_GRID_ITEM_CLASS = "flex min-w-0 flex-col";
const DOCS_LOAD_MORE_FOOTER_CLASS =
  "flex shrink-0 items-center justify-center pt-2.5 pb-1";
const DOCS_LOAD_MORE_STATUS_CLASS =
  "inline-flex items-center gap-2 text-xs text-muted-foreground";
const DOCS_VIEWPORT_CLASS =
  "flex min-h-0 min-w-0 flex-auto flex-col overflow-hidden max-md:h-[calc(100dvh-240px)] max-md:min-h-90";

const TABLE_ROW_HEIGHT = 40;
const TABLE_HEADER_HEIGHT = 40;
const TABLE_FIXED_COLUMNS_WIDTH = 88 + 100 + 80 + 170 + 280;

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
      className={cn(DOC_CARD_GRID_VIRTUAL_CLASS, className)}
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
      className={cn(DOC_CARD_GRID_ITEM_CLASS, className)}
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
  showPath?: boolean;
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
  showPath,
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
  const { t } = useTranslation();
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

  const tableColumns = useMemo(
    () =>
      buildKnowledgeDocumentColumns({
        filenameColWidth,
        showPath,
        timeZone,
        onOpenChunks,
        renderEntryName,
        renderDocumentQuickActions,
        renderDocumentMenu,
        t,
      }),
    [
      filenameColWidth,
      onOpenChunks,
      renderDocumentMenu,
      renderDocumentQuickActions,
      renderEntryName,
      showPath,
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
          itemContent={(_index, document) => (
            <KnowledgeDocumentCard
              document={document}
              showPath={showPath}
              legacyDocuments={legacyDocuments}
              timeZone={timeZone}
              browsingMode={browsingMode}
              excerptsById={excerptsById}
              excerptLoadingIds={excerptLoadingIds}
              onOpenFolder={onOpenFolder}
              renderEntryName={renderEntryName}
              renderDocumentQuickActions={renderDocumentQuickActions}
              renderDocumentMenu={renderDocumentMenu}
            />
          )}
        />
      </div>
    );
  }

  return (
    <div ref={viewportRef} className={DOCS_VIEWPORT_CLASS} data-kb-view="table">
      <ResizableTable
        virtual
        virtualRowHeight={TABLE_ROW_HEIGHT}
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
