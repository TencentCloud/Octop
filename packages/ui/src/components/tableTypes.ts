/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  CSSProperties,
  Key,
  MouseEvent,
  ReactNode,
  UIEventHandler,
} from "react";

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

export interface TableProps<T = any> extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onChange" | "title" | "onScroll"
> {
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
  virtual?: boolean;
  /** Fixed row height in pixels when virtual scrolling is enabled. */
  virtualRowHeight?: number;
  onScroll?: UIEventHandler<HTMLDivElement>;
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
}
