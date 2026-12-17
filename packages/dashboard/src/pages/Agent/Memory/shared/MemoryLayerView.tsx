import SectionIcon from "./SectionIcon";
import { type LucideIcon } from "lucide-react";
import { libraryStyles as ui } from "../memoryStyles";
import { useTranslation } from "react-i18next";
/**
 * MemoryLayerView — shared shell for memory-layer list pages.
 *
 * Extracts pagination, drawer container, loading/empty switches, and toolbar
 * layout so feature files only provide fetch logic, item rendering, and drawer content.
 * Keeps the antd Drawer pattern instead of an embedded detail column.
 */

import type { ReactNode } from "react";
import { Drawer, Empty, Pagination, Skeleton } from "@/ui";
import { useIsMobile } from "../../../../hooks/useIsMobile";

interface MemoryLayerViewProps<T> {
  /** Optional top toolbar for filters and controls. */
  toolbar?: ReactNode;
  title: string;
  embedded?: boolean;
  headerControl?: ReactNode;
  icon: LucideIcon;
  renderActions?: (item: T) => ReactNode;
  belowToolbar?: ReactNode;

  /** List items. */
  items: T[];
  /** Total count for pagination. */
  total: number;
  /** Current page, 1-based. */
  page: number;
  /** Items per page. */
  pageSize: number;
  hideSinglePage?: boolean;
  /** Page-change callback. */
  onPageChange: (p: number) => void;

  /** Loading state. */
  loading: boolean;

  /** Render one list item. */
  renderItem: (item: T) => ReactNode;
  /** Get the React key for a list item. */
  keyOf: (item: T) => string;

  /** Currently selected item driving drawer visibility; null/undefined closes it. */
  selected?: T | null;
  /** Close drawer callback. */
  onCloseDrawer?: () => void;
  /** Drawer title. */
  drawerTitle?: ReactNode;
  /** Drawer width. */
  drawerWidth?: number;
  /** Render drawer content. */
  renderDrawer?: (item: T) => ReactNode;

  /** List item click callback. */
  onItemClick?: (item: T) => void;

  /** Empty-state copy. */
  emptyText?: ReactNode;
  /**
   * Full replacement node for the empty state. Takes precedence over
   * ``emptyText``; use for guided empties (e.g. memory-pipeline hint).
   */
  emptyContent?: ReactNode;
}

export default function MemoryLayerView<T>(props: MemoryLayerViewProps<T>) {
  const {
    toolbar,
    title,
    embedded,
    headerControl,
    icon: Icon,
    renderActions,
    belowToolbar,
    items,
    total,
    page,
    pageSize,
    hideSinglePage = false,
    onPageChange,
    loading,
    renderItem,
    keyOf,
    selected,
    onCloseDrawer,
    drawerTitle,
    drawerWidth = 560,
    renderDrawer,
    onItemClick,
    emptyText,
    emptyContent,
  } = props;

  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const resolvedDrawerWidth = isMobile ? "100%" : drawerWidth;

  const countLabel = loading
    ? null
    : t("memory.catalog.total", "{{n}} 条", { n: total });
  return (
    <section className={ui.page} aria-label={title}>
      {embedded ? (
        (headerControl || countLabel) && (
          <div className={ui.recordTotal}>
            {headerControl}
            {countLabel}
          </div>
        )
      ) : (
        <h3 className={ui.pageTitle}>
          <SectionIcon icon={Icon} />
          {title} {countLabel && <small>{countLabel}</small>}
        </h3>
      )}
      {toolbar && <div className={ui.toolbar}>{toolbar}</div>}
      {belowToolbar}
      {loading && items.length === 0 ? (
        <Skeleton active />
      ) : items.length === 0 ? (
        (emptyContent ?? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={emptyText ?? undefined}
          />
        ))
      ) : (
        <ul className={ui.rows}>
          {items.map((it) => (
            <li key={keyOf(it)} className={ui.row}>
              {onItemClick ? (
                <button
                  type="button"
                  className={ui.record}
                  onClick={() => onItemClick(it)}
                >
                  {renderItem(it)}
                </button>
              ) : (
                renderItem(it)
              )}
              {renderActions?.(it)}
            </li>
          ))}
        </ul>
      )}

      <div className={ui.pagination}>
        <Pagination
          current={page}
          pageSize={pageSize}
          total={total}
          hideOnSinglePage={hideSinglePage}
          showSizeChanger={false}
          onChange={onPageChange}
        />
      </div>

      {renderDrawer ? (
        <Drawer
          rootClassName={ui.detailDrawer}
          title={drawerTitle}
          open={!!selected}
          onClose={onCloseDrawer}
          width={resolvedDrawerWidth}
        >
          {selected ? renderDrawer(selected) : null}
        </Drawer>
      ) : null}
    </section>
  );
}
