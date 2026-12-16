/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useMemo,
  useState,
  type CSSProperties,
  type ElementType,
  type Key,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flexRender } from "@tanstack/react-table";
import {
  useLegacyTable,
  getCoreRowModel,
  getSortedRowModel,
} from "@tanstack/react-table/legacy";
import { ArrowDown, ArrowUp, ChevronsUpDown, ChevronRight } from "lucide-react";

import { cn } from "../lib/utils";
import { uiText } from "../lib/locale";
import {
  Checkbox as UiCheckbox,
  Table as UiTable,
  TableBody as UiTableBody,
  TableCell as UiTableCell,
  TableFooter as UiTableFooter,
  TableHead as UiTableHead,
  TableHeader as UiTableHeader,
  TableRow as UiTableRow,
} from "@octop/ui";
import { Pagination } from "./pagination";
import { LoadingIcon } from "./icons";

export type SortOrder = "ascend" | "descend" | null;

export interface AntColumnType<T = any> {
  key?: Key;
  dataIndex?: string | number | Array<string | number>;
  title?: ReactNode;
  render?: (value: any, record: any, index: number) => ReactNode;
  width?: number | string;
  minWidth?: number | string;
  align?: "left" | "center" | "right";
  ellipsis?: boolean | { showTitle?: boolean };
  fixed?: "left" | "right" | boolean;
  className?: string;
  sorter?: boolean | ((a: T, b: T, sortOrder?: SortOrder) => number);
  defaultSortOrder?: SortOrder;
  sortDirections?: SortOrder[];
  filters?: Array<{ text: ReactNode; value: string | number | boolean }>;
  onFilter?: (value: unknown, record: T) => boolean;
  filterMultiple?: boolean;
  hidden?: boolean;
  onCell?: (record: T, index: number) => Record<string, unknown>;
  colSpan?: number;
  rowSpan?: number;
  shouldCellUpdate?: (record: T, prev: T) => boolean;
  [key: string]: any;
}

export interface TablePaginationConfig {
  current?: number;
  defaultCurrent?: number;
  pageSize?: number;
  defaultPageSize?: number;
  total?: number;
  onChange?: (page: number, pageSize: number) => void;
  showSizeChanger?: boolean;
  pageSizeOptions?: Array<number | string>;
  showTotal?: (total: number, range: [number, number]) => ReactNode;
  hideOnSinglePage?: boolean;
  simple?: boolean;
  size?: "small" | "default";
  position?: Array<
    | "topLeft"
    | "topCenter"
    | "topRight"
    | "bottomLeft"
    | "bottomCenter"
    | "bottomRight"
  >;
  showQuickJumper?: boolean;
  disabled?: boolean;
}

export interface TableRowSelection<T> {
  type?: "checkbox" | "radio";
  selectedRowKeys?: Key[];
  defaultSelectedRowKeys?: Key[];
  onChange?: (selectedRowKeys: Key[], selectedRows: T[]) => void;
  getCheckboxProps?: (record: T) => { disabled?: boolean; name?: string };
  onSelect?: (record: T, selected: boolean, selectedRows: T[]) => void;
  onSelectAll?: (selected: boolean, selectedRows: T[], changeRows: T[]) => void;
  columnWidth?: number | string;
  renderCell?: (
    value: boolean,
    record: T,
    index: number,
    originNode: ReactNode,
  ) => ReactNode;
  hideSelectAll?: boolean;
  preserveSelectedRowKeys?: boolean;
  selections?: Array<{ key: string; text: ReactNode; onSelect?: () => void }>;
  [key: string]: any;
}

export interface ExpandableConfig<T> {
  expandedRowRender?: (
    record: T,
    index: number,
    indent: number,
    expanded: boolean,
  ) => ReactNode;
  rowExpandable?: (record: T) => boolean;
  expandedRowKeys?: Key[];
  defaultExpandedRowKeys?: Key[];
  onExpandedRowsChange?: (keys: Key[]) => void;
  onExpand?: (expanded: boolean, record: T) => void;
  expandIcon?: (props: {
    expanded: boolean;
    onExpand: (record: T, event: MouseEvent) => void;
    record: T;
  }) => ReactNode;
  expandRowByClick?: boolean;
  columnWidth?: number | string;
  fixed?: boolean;
  indentSize?: number;
  defaultExpandAllRows?: boolean;
}

export interface TableProps<T = any> {
  dataSource?: T[];
  columns?: AntColumnType<T>[];
  rowKey?: string | ((record: T, index: number) => Key);
  loading?: boolean | { spinning?: boolean; tip?: ReactNode; delay?: number };
  pagination?: false | TablePaginationConfig;
  rowSelection?: TableRowSelection<T>;
  expandable?: ExpandableConfig<T>;
  onRow?: (
    record: T,
    index: number,
  ) => {
    onClick?: (event: MouseEvent) => void;
    onDoubleClick?: (event: MouseEvent) => void;
    onMouseEnter?: (event: MouseEvent) => void;
    onMouseLeave?: (event: MouseEvent) => void;
    className?: string;
    style?: CSSProperties;
  };
  rowClassName?: string | ((record: T, index: number) => string);
  onChange?: (
    pagination: TablePaginationConfig,
    filters: Record<string, unknown>,
    sorter: { field?: Key; order?: SortOrder; column?: AntColumnType<T> },
    extra?: { action: string },
  ) => void;
  size?: "small" | "middle" | "large";
  scroll?: { x?: number | string | true; y?: number | string };
  sticky?: boolean | { offsetHeader?: number; offsetScroll?: number };
  showHeader?: boolean;
  bordered?: boolean;
  tableLayout?: "auto" | "fixed";
  locale?: { emptyText?: ReactNode; filterConfirm?: ReactNode };
  footer?: (data: T[]) => ReactNode;
  title?: (data: T[]) => ReactNode;
  summary?: (data: T[]) => ReactNode;
  className?: string;
  style?: CSSProperties;
  rootClassName?: string;
  sortDirections?: SortOrder[];
  components?: {
    header?: { cell?: unknown; row?: unknown; wrapper?: unknown };
    body?: { cell?: unknown; row?: unknown; wrapper?: unknown };
  };
  [key: string]: any;
}

function getByPath(
  record: unknown,
  path: string | number | Array<string | number> | undefined,
): unknown {
  if (path === undefined) return undefined;
  const keys = Array.isArray(path) ? path : [path];
  let current: unknown = record;
  for (const key of keys) {
    if (current === null || current === undefined) return undefined;
    current = (current as Record<string | number, unknown>)[key];
  }
  return current;
}

function renderCellValue(value: unknown): ReactNode {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "boolean") {
    return value ? uiText("是", "Yes") : uiText("否", "No");
  }
  if (Array.isArray(value)) return value.map((item) => String(item)).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return value as ReactNode;
}

/**
 * Cell / header renderers are module-level on purpose.
 *
 * `flexRender` treats a function column def as a *component*, so a fresh
 * closure per render is a brand-new component type: React then unmounts and
 * remounts every cell on each parent render, which loses focus in editors,
 * restarts animations and detaches DOM nodes mid-test. Reading the antd
 * column off `meta` keeps the identity stable while `columns` changes.
 */
function AntCellRenderer<T>(context: {
  column: { columnDef: { meta?: unknown } };
  row: unknown;
  getValue: () => unknown;
}) {
  const column = (
    context.column.columnDef.meta as { column?: AntColumnType<T> } | undefined
  )?.column;
  const row = context.row as unknown as { original: T; index: number };
  const value = context.getValue();
  return column?.render
    ? column.render(value as never, row.original, row.index)
    : renderCellValue(value);
}

function AntHeaderRenderer<T>(context: {
  column: { columnDef: { meta?: unknown } };
}) {
  const column = (
    context.column.columnDef.meta as { column?: AntColumnType<T> } | undefined
  )?.column;
  return (column?.title ?? null) as ReactNode;
}

export function Table<T extends object = any>({
  dataSource,
  columns = [],
  rowKey = "key",
  loading,
  pagination,
  rowSelection,
  expandable,
  onRow,
  rowClassName,
  onChange,
  size = "middle",
  scroll,
  sticky,
  showHeader = true,
  bordered,
  tableLayout,
  locale,
  footer,
  title,
  summary,
  className,
  style,
  rootClassName,
  components,
  ...rest
}: TableProps<T>) {
  const data = dataSource ?? [];
  const getKey = (record: T, index: number): Key => {
    if (typeof rowKey === "function") return rowKey(record, index);
    const value = (record as Record<string, unknown>)[rowKey];
    return (value as Key) ?? index;
  };

  const [sorting, setSorting] = useState<Array<{ id: string; desc: boolean }>>(
    () => {
      const initial = columns
        .map((column) => {
          if (!column.defaultSortOrder) return null;
          return {
            id: String(
              column.key ??
                (Array.isArray(column.dataIndex)
                  ? column.dataIndex.join(".")
                  : column.dataIndex),
            ),
            desc: column.defaultSortOrder === "descend",
          };
        })
        .filter(Boolean) as Array<{ id: string; desc: boolean }>;
      return initial;
    },
  );

  const columnDefs = useMemo<any[]>(
    () =>
      columns
        .filter((column) => !column.hidden)
        .map((column, index) => {
          const id = String(
            column.key ??
              (Array.isArray(column.dataIndex)
                ? column.dataIndex.join(".")
                : column.dataIndex) ??
              `col-${index}`,
          );
          return {
            id,
            accessorFn: column.dataIndex
              ? (row: T) => getByPath(row, column.dataIndex)
              : undefined,
            header: AntHeaderRenderer,
            cell: AntCellRenderer,
            enableSorting: Boolean(column.sorter),
            sortingFn:
              typeof column.sorter === "function"
                ? (rowA: any, rowB: any) =>
                    (
                      column.sorter as (a: T, b: T, order?: SortOrder) => number
                    )(rowA.original, rowB.original, "ascend")
                : "auto",
            meta: { column },
          };
        }),
    [columns],
  );

  const table = useLegacyTable<T>({
    data,
    columns: columnDefs,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // ------------------------------- pagination -------------------------------
  const paginationConfig = pagination === false ? null : pagination ?? {};
  const pageSize =
    paginationConfig?.pageSize ?? paginationConfig?.defaultPageSize ?? 10;
  const remote = Boolean(
    paginationConfig &&
      paginationConfig.total !== undefined &&
      paginationConfig.total > data.length,
  );
  const [innerPage, setInnerPage] = useState(1);
  const [innerPageSize, setInnerPageSize] = useState(pageSize);
  const effectivePage = paginationConfig?.current ?? innerPage;
  const effectivePageSize = paginationConfig?.pageSize ?? innerPageSize;

  const sortedRows = table.getRowModel().rows;
  const total = paginationConfig?.total ?? sortedRows.length;
  const pageRows = paginationConfig
    ? remote
      ? sortedRows
      : sortedRows.slice(
          (effectivePage - 1) * effectivePageSize,
          effectivePage * effectivePageSize,
        )
    : sortedRows;

  // ------------------------------- selection --------------------------------
  const [innerSelection, setInnerSelection] = useState<Key[]>(
    rowSelection?.defaultSelectedRowKeys ?? [],
  );
  const selectedKeys = rowSelection?.selectedRowKeys ?? innerSelection;
  const setSelected = (keys: Key[], rows: T[]) => {
    if (rowSelection?.selectedRowKeys === undefined) setInnerSelection(keys);
    rowSelection?.onChange?.(keys, rows);
  };
  const isSelectable = (record: T) =>
    !rowSelection?.getCheckboxProps?.(record)?.disabled;

  // ------------------------------- expansion --------------------------------
  const [innerExpanded, setInnerExpanded] = useState<Key[]>(
    expandable?.defaultExpandAllRows
      ? data.map((record, index) => getKey(record, index))
      : expandable?.defaultExpandedRowKeys ?? [],
  );
  const expandedKeys = expandable?.expandedRowKeys ?? innerExpanded;
  const toggleExpand = (key: Key, record: T, event: MouseEvent) => {
    event.stopPropagation();
    const next = expandedKeys.includes(key)
      ? expandedKeys.filter((item) => item !== key)
      : [...expandedKeys, key];
    if (expandable?.expandedRowKeys === undefined) setInnerExpanded(next);
    expandable?.onExpandedRowsChange?.(next);
    expandable?.onExpand?.(next.includes(key), record);
  };

  const allPageSelected =
    pageRows.length > 0 &&
    pageRows.every((row) =>
      selectedKeys.includes(getKey(row.original, row.index)),
    );
  const somePageSelected =
    pageRows.some((row) =>
      selectedKeys.includes(getKey(row.original, row.index)),
    ) && !allPageSelected;

  const loadingSpin =
    typeof loading === "object" ? loading.spinning !== false : loading;
  // shadcn's default cell padding is `p-3` / `px-3 py-2.5` with `text-sm`.
  const cellPadding = size === "small" ? "px-2.5 py-2 text-xs" : "p-3 text-sm";
  const stickyHeader = Boolean(sticky) || Boolean(scroll?.y);

  const sorterOrderFor = (id: string): SortOrder => {
    const entry = sorting.find((item) => item.id === id);
    if (!entry) return null;
    return entry.desc ? "descend" : "ascend";
  };

  return (
    <div className={cn("w-full", rootClassName)} style={style} {...rest}>
      <div
        className={cn(
          "relative w-full overflow-hidden rounded-md border border-border bg-background text-foreground",
          bordered && "[&_td]:border-r [&_th]:border-r",
          className,
        )}
      >
        {title ? (
          <div className="border-b border-border px-3 py-2">{title(data)}</div>
        ) : null}
        <div
          className="w-full overflow-x-auto"
          style={
            scroll?.y ? { maxHeight: scroll.y, overflowY: "auto" } : undefined
          }
        >
          <UiTable
            className="w-full caption-bottom border-collapse text-left text-sm"
            style={{
              tableLayout: tableLayout === "fixed" ? "fixed" : undefined,
              minWidth: scroll?.x && scroll.x !== true ? scroll.x : undefined,
            }}
          >
            {showHeader ? (
              <UiTableHeader
                className={cn(
                  stickyHeader &&
                    "sticky top-0 z-10 bg-background/95 backdrop-blur",
                )}
              >
                <UiTableRow className="hover:bg-transparent">
                  {rowSelection ? (
                    <UiTableHead
                      className={cn(
                        "w-10 border-b border-border font-medium",
                        cellPadding,
                      )}
                    >
                      {rowSelection.type !== "radio" &&
                      !rowSelection.hideSelectAll ? (
                        <UiCheckbox
                          aria-label={uiText("全选", "Select all")}
                          checked={allPageSelected}
                          indeterminate={somePageSelected && !allPageSelected}
                          onCheckedChange={() => {
                            if (allPageSelected) {
                              const pageKeys = pageRows.map((row) =>
                                getKey(row.original, row.index),
                              );
                              setSelected(
                                selectedKeys.filter(
                                  (key) => !pageKeys.includes(key),
                                ),
                                [],
                              );
                            } else {
                              const keys = pageRows
                                .filter((row) => isSelectable(row.original))
                                .map((row) => getKey(row.original, row.index));
                              const merged = Array.from(
                                new Set([...selectedKeys, ...keys]),
                              );
                              setSelected(
                                merged,
                                data.filter((record, index) =>
                                  merged.includes(getKey(record, index)),
                                ),
                              );
                            }
                          }}
                        />
                      ) : null}
                    </UiTableHead>
                  ) : null}
                  {expandable ? (
                    <UiTableHead className="w-8 border-b border-border" />
                  ) : null}
                  {table.getHeaderGroups()[0]?.headers.map((header: any) => {
                    const column = (
                      header.column.columnDef.meta as
                        | { column?: AntColumnType<T> }
                        | undefined
                    )?.column;
                    const canSort = Boolean(column?.sorter);
                    const order = sorterOrderFor(header.column.id);
                    // Caller-supplied header cell (e.g. ResizableTable) and the
                    // per-column `onHeaderCell` props antd merges onto <th>.
                    const HeaderCell = (components?.header?.cell ??
                      "th") as ElementType;
                    const cellProps = (column?.onHeaderCell?.() ??
                      {}) as Record<string, unknown>;
                    const handleSort = () => {
                      if (!canSort) return;
                      const next: SortOrder =
                        order === "ascend"
                          ? "descend"
                          : order === "descend"
                          ? null
                          : "ascend";
                      setSorting(
                        next
                          ? [
                              {
                                id: header.column.id,
                                desc: next === "descend",
                              },
                            ]
                          : [],
                      );
                      setInnerPage(1);
                      onChange?.(
                        {
                          ...paginationConfig,
                          current: 1,
                          pageSize: effectivePageSize,
                        },
                        {},
                        {
                          field: column?.dataIndex as Key,
                          order: next,
                          column,
                        },
                        { action: "sort" },
                      );
                    };
                    const ariaSort = canSort
                      ? order === "ascend"
                        ? "ascending"
                        : order === "descend"
                        ? "descending"
                        : "none"
                      : undefined;
                    return (
                      <HeaderCell
                        key={header.id}
                        column={column}
                        colIndex={header.index}
                        aria-sort={ariaSort}
                        {...cellProps}
                        className={cn(
                          "h-10 border-b border-border text-xs font-medium text-muted-foreground",
                          cellPadding,
                          column?.align === "center" && "text-center",
                          column?.align === "right" && "text-right",
                          canSort &&
                            "select-none transition-colors hover:text-foreground",
                          column?.className,
                          cellProps.className as string,
                        )}
                        style={{
                          width: column?.width,
                          minWidth: column?.minWidth,
                          ...((cellProps.style as CSSProperties) ?? {}),
                        }}
                      >
                        {canSort ? (
                          <button
                            type="button"
                            onClick={handleSort}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                            {order === "ascend" ? (
                              <ArrowUp className="size-3 text-foreground" />
                            ) : order === "descend" ? (
                              <ArrowDown className="size-3 text-foreground" />
                            ) : (
                              <ChevronsUpDown className="size-3 opacity-45" />
                            )}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                          </span>
                        )}
                      </HeaderCell>
                    );
                  })}
                </UiTableRow>
              </UiTableHeader>
            ) : null}
            <UiTableBody>
              {loadingSpin && pageRows.length === 0 ? (
                <UiTableRow>
                  <UiTableCell colSpan={columns.length + 2} className="py-12">
                    <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                      <LoadingIcon className="size-4 animate-spin" />
                      {typeof loading === "object" && loading.tip
                        ? loading.tip
                        : uiText("加载中…", "Loading…")}
                    </div>
                  </UiTableCell>
                </UiTableRow>
              ) : pageRows.length === 0 ? (
                <UiTableRow>
                  <UiTableCell
                    colSpan={columns.length + 2}
                    className="py-12 text-center text-sm text-muted-foreground"
                  >
                    {locale?.emptyText ?? uiText("暂无数据", "No data")}
                  </UiTableCell>
                </UiTableRow>
              ) : (
                pageRows.map((row) => {
                  const record = row.original;
                  const index = row.index;
                  const key = getKey(record, index);
                  const expanded = expandedKeys.includes(key);
                  const rowProps = onRow?.(record, index) ?? {};
                  const canExpand = expandable?.rowExpandable
                    ? expandable.rowExpandable(record)
                    : Boolean(expandable);
                  return (
                    <FragmentRow key={String(key)}>
                      <UiTableRow
                        {...rowProps}
                        data-state={
                          selectedKeys.includes(key) ? "selected" : undefined
                        }
                        className={cn(
                          "group border-b transition-colors last:border-b-0 hover:bg-muted/50 data-[state=selected]:bg-muted",
                          typeof rowClassName === "function"
                            ? rowClassName(record, index)
                            : rowClassName,
                          rowProps.className,
                          expanded && "bg-accent/30",
                        )}
                        onClick={(event) => {
                          rowProps.onClick?.(event);
                          if (expandable?.expandRowByClick && canExpand) {
                            toggleExpand(key, record, event);
                          }
                        }}
                      >
                        {rowSelection ? (
                          <UiTableCell
                            className={cn("align-middle", cellPadding)}
                          >
                            {rowSelection.type === "radio" ? (
                              <span className="relative inline-flex size-4 items-center justify-center align-middle">
                                <input
                                  type="radio"
                                  aria-label={uiText("选择行", "Select row")}
                                  checked={selectedKeys.includes(key)}
                                  disabled={!isSelectable(record)}
                                  onChange={() => setSelected([key], [record])}
                                  className="peer m-0 size-4 cursor-pointer appearance-none rounded-full border border-input bg-transparent shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
                                />
                                {selectedKeys.includes(key) ? (
                                  <span className="pointer-events-none absolute size-2 rounded-full bg-primary" />
                                ) : null}
                              </span>
                            ) : (
                              <UiCheckbox
                                aria-label={uiText("选择行", "Select row")}
                                checked={selectedKeys.includes(key)}
                                disabled={!isSelectable(record)}
                                onCheckedChange={() => {
                                  const next = selectedKeys.includes(key)
                                    ? selectedKeys.filter(
                                        (item) => item !== key,
                                      )
                                    : [...selectedKeys, key];
                                  setSelected(
                                    next,
                                    data.filter((item, i) =>
                                      next.includes(getKey(item, i)),
                                    ),
                                  );
                                }}
                              />
                            )}
                          </UiTableCell>
                        ) : null}
                        {expandable ? (
                          <UiTableCell
                            className={cn("align-middle", cellPadding)}
                          >
                            {canExpand ? (
                              expandable.expandIcon ? (
                                expandable.expandIcon({
                                  expanded,
                                  onExpand: (_r, e) =>
                                    toggleExpand(key, record, e),
                                  record,
                                })
                              ) : (
                                <button
                                  type="button"
                                  aria-label={expanded ? "Collapse" : "Expand"}
                                  onClick={(event) =>
                                    toggleExpand(key, record, event)
                                  }
                                  className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  <ChevronRight
                                    className={cn(
                                      "size-3.5 transition-transform",
                                      expanded && "rotate-90",
                                    )}
                                  />
                                </button>
                              )
                            ) : null}
                          </UiTableCell>
                        ) : null}
                        {row.getVisibleCells().map((cell) => {
                          const column = (
                            cell.column.columnDef.meta as
                              | { column?: AntColumnType<T> }
                              | undefined
                          )?.column;
                          const extra = column?.onCell?.(record, index) ?? {};
                          return (
                            <UiTableCell
                              key={cell.id}
                              className={cn(
                                "align-middle whitespace-normal text-foreground",
                                cellPadding,
                                column?.align === "center" && "text-center",
                                column?.align === "right" && "text-right",
                                column?.ellipsis && "max-w-0 truncate",
                                column?.className,
                              )}
                              style={{ width: column?.width }}
                              {...extra}
                            >
                              <div
                                className={cn(column?.ellipsis && "truncate")}
                              >
                                {flexRender(
                                  cell.column.columnDef.cell,
                                  cell.getContext(),
                                )}
                              </div>
                            </UiTableCell>
                          );
                        })}
                      </UiTableRow>
                      {expanded && expandable?.expandedRowRender ? (
                        <UiTableRow className="border-b bg-muted/50">
                          <UiTableCell
                            colSpan={
                              columns.length +
                              (rowSelection ? 1 : 0) +
                              (expandable ? 1 : 0)
                            }
                            className="px-3 py-3 whitespace-normal"
                          >
                            {expandable.expandedRowRender(
                              record,
                              index,
                              0,
                              expanded,
                            )}
                          </UiTableCell>
                        </UiTableRow>
                      ) : null}
                    </FragmentRow>
                  );
                })
              )}
            </UiTableBody>
            {summary ? <UiTableFooter>{summary(data)}</UiTableFooter> : null}
          </UiTable>
          {loadingSpin && pageRows.length > 0 ? (
            <div className="absolute inset-0 z-20 flex items-start justify-center bg-background/55 pt-16 backdrop-blur-[1px]">
              <LoadingIcon className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : null}
        </div>
        {footer ? (
          <div className="border-t border-border px-3 py-2">{footer(data)}</div>
        ) : null}
      </div>
      {paginationConfig ? (
        <div data-slot="table-pagination" className="shrink-0">
          <Pagination
            className="mt-3"
            current={effectivePage}
            pageSize={effectivePageSize}
            total={total}
            showSizeChanger={paginationConfig.showSizeChanger}
            pageSizeOptions={paginationConfig.pageSizeOptions}
            showTotal={paginationConfig.showTotal}
            hideOnSinglePage={paginationConfig.hideOnSinglePage}
            simple={paginationConfig.simple}
            size={paginationConfig.size}
            showQuickJumper={paginationConfig.showQuickJumper}
            disabled={paginationConfig.disabled}
            onChange={(page, size) => {
              if (paginationConfig.current === undefined) setInnerPage(page);
              if (paginationConfig.pageSize === undefined)
                setInnerPageSize(size);
              paginationConfig.onChange?.(page, size);
              onChange?.(
                { ...paginationConfig, current: page, pageSize: size },
                {},
                {},
                { action: "paginate" },
              );
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function FragmentRow({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

(Table as unknown as Record<string, unknown>).SELECTION_COLUMN =
  "__selection__";
(Table as unknown as Record<string, unknown>).EXPAND_COLUMN = "__expand__";

export type TableColumnsType<T = any> = AntColumnType<T>[];
export type ColumnsType<T = any> = AntColumnType<T>[];
export type ColumnType<T = any> = AntColumnType<T>;
export type ColumnGroupType<T = any> = AntColumnType<T>;

export default Table;
