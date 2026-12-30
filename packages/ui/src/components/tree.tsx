/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "../lib/utils";
import { Portal, useDismiss, useFloating } from "../lib/floating";
import { Checkbox } from "./controls";
import { LoadingIcon, XIcon } from "./icons";

export type TreeProps = {
  treeData?: TreeDataNode[];
  checkable?: boolean;
  checkedKeys?: Array<string | number>;
  defaultCheckedKeys?: Array<string | number>;
  selectedKeys?: Array<string | number>;
  defaultSelectedKeys?: Array<string | number>;
  expandedKeys?: Array<string | number>;
  defaultExpandedKeys?: Array<string | number>;
  defaultExpandAll?: boolean;
  onCheck?: (keys: any, info?: any) => void;
  onSelect?: (keys: any, info?: any) => void;
  onExpand?: (keys: any, info?: any) => void;
  showLine?: boolean;
  showIcon?: boolean;
  blockNode?: boolean;
  draggable?: boolean | ((node: any) => boolean);
  onDrop?: (info: any) => void;
  allowDrop?: (info: {
    dragNode: any;
    dropNode: any;
    dropPosition: number;
  }) => boolean;
  loadData?: (node: any) => Promise<void> | void;
  titleRender?: (node: any) => ReactNode;
  fieldNames?: Record<string, string>;
  checkStrictly?: boolean;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
};

export interface TreeDataNode {
  key: string;
  title?: ReactNode;
  children?: TreeDataNode[];
  disabled?: boolean;
  disableCheckbox?: boolean;
  checkable?: boolean;
  selectable?: boolean;
  isLeaf?: boolean;
  icon?: ReactNode;
  [key: string]: any;
}

function flattenTree(nodes: TreeDataNode[]): TreeDataNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children ?? [])]);
}

function descendantKeys(node: TreeDataNode): string[] {
  return (node.children ?? []).flatMap((child) => [
    child.key,
    ...descendantKeys(child),
  ]);
}

/** A node that may still produce children: declared non-leaf or already has some. */
function isExpandable(node: TreeDataNode) {
  if (node.isLeaf === true) return false;
  if (node.isLeaf === false) return true;
  return (node.children?.length ?? 0) > 0;
}

export function Tree({
  treeData = [],
  checkable,
  checkedKeys,
  defaultCheckedKeys,
  onCheck,
  selectedKeys,
  defaultSelectedKeys,
  onSelect,
  expandedKeys,
  defaultExpandedKeys,
  defaultExpandAll,
  onExpand,
  showLine,
  blockNode,
  titleRender,
  fieldNames,
  multiple,
  showIcon,
  checkStrictly,
  draggable,
  allowDrop,
  loadData,
  onDrop,
  onDoubleClick,
  onRightClick,
  switcherIcon,
  height,
  className,
  style,
  ...rest
}: {
  treeData?: TreeDataNode[];
  checkable?: boolean;
  checkedKeys?: string[];
  defaultCheckedKeys?: string[];
  onCheck?: (
    keys: string[] | { checked: string[]; halfChecked: string[] },
    info: {
      node: TreeDataNode;
      checked: boolean;
      checkedNodes: TreeDataNode[];
    },
  ) => void;
  selectedKeys?: string[];
  defaultSelectedKeys?: string[];
  onSelect?: (
    keys: string[],
    info: { node: TreeDataNode; selected: boolean },
  ) => void;
  expandedKeys?: string[];
  defaultExpandedKeys?: string[];
  defaultExpandAll?: boolean;
  onExpand?: (
    keys: string[],
    info?: { node: TreeDataNode; expanded: boolean },
  ) => void;
  showLine?: boolean;
  blockNode?: boolean;
  titleRender?: (node: TreeDataNode) => ReactNode;
  fieldNames?: { title?: string; key?: string; children?: string };
  multiple?: boolean;
  showIcon?: boolean;
  checkStrictly?: boolean;
  draggable?:
    | boolean
    | {
        icon?: ReactNode | false;
        nodeDraggable?: (node: TreeDataNode) => boolean;
      }
    | ((node: TreeDataNode) => boolean);
  allowDrop?: (info: {
    dragNode: TreeDataNode;
    dropNode: TreeDataNode;
    dropPosition: number;
  }) => boolean;
  loadData?: (node: TreeDataNode) => Promise<unknown> | unknown;
  onDrop?: (info: {
    event: React.DragEvent;
    node: TreeDataNode;
    dragNode: TreeDataNode;
    dragNodesKeys: string[];
    dropPosition: number;
    dropToGap: boolean;
  }) => void;
  onDoubleClick?: (event: React.MouseEvent, node: TreeDataNode) => void;
  onRightClick?: (info: {
    event: React.MouseEvent;
    node: TreeDataNode;
  }) => void;
  switcherIcon?: ReactNode;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onSelect" | "onDrop" | "onDoubleClick" | "draggable" | "style" | "className"
>) {
  void fieldNames;
  void showIcon;
  void checkStrictly;
  void switcherIcon;
  const dragNodeRef = useRef<TreeDataNode | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const isNodeDraggable = (node: TreeDataNode): boolean => {
    if (!draggable || node.disabled) return false;
    if (typeof draggable === "function") return draggable(node);
    if (typeof draggable === "object") {
      return draggable.nodeDraggable ? draggable.nodeDraggable(node) : true;
    }
    return true;
  };
  const [innerChecked, setInnerChecked] = useState<string[]>(
    defaultCheckedKeys ?? [],
  );
  const [innerSelected, setInnerSelected] = useState<string[]>(
    defaultSelectedKeys ?? [],
  );
  const [innerExpanded, setInnerExpanded] = useState<string[]>(() =>
    defaultExpandAll
      ? flattenTree(treeData)
          .filter((node) => (node.children?.length ?? 0) > 0)
          .map((node) => node.key)
      : (defaultExpandedKeys ?? []),
  );

  const checked = checkedKeys ?? innerChecked;
  const selected = selectedKeys ?? innerSelected;
  const expanded = expandedKeys ?? innerExpanded;

  const toggleCheck = (node: TreeDataNode, next: boolean) => {
    const keys = new Set(checked);
    const affected = [node.key, ...descendantKeys(node)];
    affected.forEach((key) => (next ? keys.add(key) : keys.delete(key)));
    const result = Array.from(keys);
    if (checkedKeys === undefined) setInnerChecked(result);
    onCheck?.(result, {
      node,
      checked: next,
      checkedNodes: flattenTree(treeData).filter((entry) =>
        result.includes(entry.key),
      ),
    });
  };

  const toggleSelect = (node: TreeDataNode) => {
    if (node.selectable === false || node.disabled) return;
    const isSelected = selected.includes(node.key);
    const result = multiple
      ? isSelected
        ? selected.filter((key) => key !== node.key)
        : [...selected, node.key]
      : isSelected
        ? []
        : [node.key];
    if (selectedKeys === undefined) setInnerSelected(result);
    onSelect?.(result, { node, selected: !isSelected });
  };

  const toggleExpand = (node: TreeDataNode) => {
    if (node.disabled) return;
    const isExpanded = expanded.includes(node.key);
    const next = isExpanded
      ? expanded.filter((key) => key !== node.key)
      : [...expanded, node.key];
    if (expandedKeys === undefined) setInnerExpanded(next);
    onExpand?.(next, { node, expanded: !isExpanded });
    // Lazy children: an unloaded, expandable node asks the caller for a fetch.
    if (!isExpanded && isExpandable(node)) void loadData?.(node);
  };

  const renderNodes = (nodes: TreeDataNode[], depth = 0): ReactNode =>
    nodes.map((node) => {
      const canExpand = isExpandable(node);
      const isExpanded = expanded.includes(node.key);
      const isSelected = selected.includes(node.key);
      const children = node.children ?? [];
      const showChildren = canExpand && isExpanded && children.length > 0;

      return (
        <div key={node.key} role="none">
          <div
            role="treeitem"
            aria-level={depth + 1}
            aria-expanded={canExpand ? isExpanded : undefined}
            aria-selected={isSelected}
            aria-disabled={node.disabled || undefined}
            data-tree-key={node.key}
            tabIndex={node.disabled ? -1 : 0}
            onClick={() => toggleSelect(node)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                toggleSelect(node);
              } else if (
                event.key === "ArrowRight" &&
                canExpand &&
                !isExpanded
              ) {
                event.preventDefault();
                toggleExpand(node);
              } else if (event.key === "ArrowLeft" && canExpand && isExpanded) {
                event.preventDefault();
                toggleExpand(node);
              }
            }}
            className={cn(
              "group flex items-center gap-1 rounded-sm py-1 pr-2 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-black/8 dark:focus-visible:ring-white/12 focus-visible:outline-none",
              isSelected && "bg-accent text-accent-foreground",
              dropTargetKey === node.key &&
                "ring-2 ring-primary/60 bg-accent/60",
              blockNode && "w-full",
              node.disabled
                ? "cursor-not-allowed opacity-50"
                : "cursor-pointer",
            )}
            draggable={isNodeDraggable(node) || undefined}
            onDragStart={(event) => {
              if (!isNodeDraggable(node)) return;
              dragNodeRef.current = node;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", node.key);
            }}
            onDragOver={(event) => {
              const dragNode = dragNodeRef.current;
              if (!dragNode || dragNode.key === node.key) return;
              const allowed = allowDrop
                ? allowDrop({ dragNode, dropNode: node, dropPosition: 0 })
                : true;
              if (!allowed) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              if (dropTargetKey !== node.key) setDropTargetKey(node.key);
            }}
            onDragLeave={() => {
              if (dropTargetKey === node.key) setDropTargetKey(null);
            }}
            onDragEnd={() => {
              dragNodeRef.current = null;
              setDropTargetKey(null);
            }}
            onDrop={(event) => {
              const dragNode = dragNodeRef.current;
              dragNodeRef.current = null;
              setDropTargetKey(null);
              if (!dragNode || dragNode.key === node.key) return;
              const allowed = allowDrop
                ? allowDrop({ dragNode, dropNode: node, dropPosition: 0 })
                : true;
              if (!allowed) return;
              event.preventDefault();
              onDrop?.({
                event,
                node,
                dragNode,
                dragNodesKeys: [dragNode.key],
                dropPosition: 0,
                dropToGap: false,
              });
            }}
            onDoubleClick={(event) => onDoubleClick?.(event, node)}
            onContextMenu={(event) => onRightClick?.({ event, node })}
            style={{ paddingLeft: depth * 16 + 2 }}
          >
            {canExpand ? (
              <button
                type="button"
                aria-label={isExpanded ? "Collapse" : "Expand"}
                tabIndex={-1}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleExpand(node);
                }}
                className="flex size-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <ChevronRight
                  className={cn(
                    "size-3.5 transition-transform",
                    isExpanded && "rotate-90",
                  )}
                />
              </button>
            ) : (
              <span className="size-4 shrink-0" />
            )}
            {checkable ? (
              <span onClick={(event) => event.stopPropagation()}>
                <Checkbox
                  checked={checked.includes(node.key)}
                  disabled={node.disabled || node.disableCheckbox}
                  onChange={(event) => toggleCheck(node, event.target.checked)}
                />
              </span>
            ) : null}
            {node.icon ? (
              <span className="flex items-center [&_svg]:size-3.5">
                {node.icon}
              </span>
            ) : null}
            {/* Title stays a plain element: manage affordances inside a row
                (rename / mkdir buttons) would nest buttons inside a button. */}
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-left text-sm text-foreground",
                isSelected && "font-medium text-foreground",
                showLine && "hover:underline",
              )}
            >
              {titleRender ? titleRender(node) : node.title}
            </span>
          </div>
          {showChildren ? (
            <div role="group">{renderNodes(children, depth + 1)}</div>
          ) : null}
        </div>
      );
    });

  return (
    <div
      role="tree"
      aria-multiselectable={multiple || undefined}
      className={cn("w-full text-sm", className)}
      style={
        height === undefined
          ? style
          : { ...style, maxHeight: height, overflowY: "auto" }
      }
      {...rest}
    >
      {renderNodes(treeData)}
    </div>
  );
}

/* -------------------------------- TreeSelect ------------------------------- */

type TreeSelectNode = {
  title?: ReactNode;
  value?: string;
  key?: string;
  children?: unknown[];
  disabled?: boolean;
  isLeaf?: boolean;
  [key: string]: any;
};

/** Build the row model once so keys, titles and raw fields stay in sync. */
function toTreeNodes(nodes: TreeSelectNode[], parent = "n"): TreeDataNode[] {
  return nodes.map((node, index) => {
    const key = String(node.key ?? node.value ?? `${parent}-${index}`);
    return {
      ...node,
      key,
      title: node.title,
      disabled: Boolean(node.disabled),
      children: Array.isArray(node.children)
        ? toTreeNodes(node.children as TreeSelectNode[], key)
        : undefined,
    } as TreeDataNode;
  });
}

function nodeText(node: TreeDataNode): string {
  if (typeof node.title === "string" || typeof node.title === "number") {
    return String(node.title);
  }
  const label = node.label ?? node.value ?? node.key;
  return label == null ? "" : String(label);
}

/**
 * Keep a node when it matches, or when a descendant matches (so the path to a
 * hit stays visible). A matching node keeps its whole subtree.
 */
function filterNodes(
  nodes: TreeDataNode[],
  matches: (node: TreeDataNode) => boolean,
  ancestors: Set<string>,
): TreeDataNode[] {
  return nodes.flatMap((node) => {
    const self = matches(node);
    if (self) return [{ ...node }];
    const children = filterNodes(node.children ?? [], matches, ancestors);
    if (children.length === 0) return [];
    ancestors.add(node.key);
    return [{ ...node, children }];
  });
}

export function TreeSelect({
  value,
  defaultValue,
  onChange,
  treeData = [],
  placeholder = "Please select",
  disabled,
  loading,
  allowClear,
  treeDefaultExpandAll,
  treeCheckable,
  showSearch,
  className,
  style,
  open: openProp,
  defaultOpen,
  onOpenChange,
  onDropdownVisibleChange,
  treeExpandedKeys,
  onTreeExpand,
  loadData,
  filterTreeNode,
  treeNodeLabelProp,
  notFoundContent,
  classNames,
  styles,
  getPopupContainer,
  suffixIcon,
  popupMatchSelectWidth,
  ...rest
}: {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string, label?: ReactNode, extra?: unknown) => void;
  treeData?: TreeSelectNode[];
  placeholder?: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  allowClear?: boolean;
  treeDefaultExpandAll?: boolean;
  treeCheckable?: boolean;
  showSearch?: boolean;
  id?: string;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onDropdownVisibleChange?: (open: boolean) => void;
  loadData?: (node: any) => Promise<unknown> | unknown;
  treeLoadedKeys?: Array<string | number>;
  treeExpandedKeys?: Array<string | number>;
  onTreeExpand?: (keys: any[], info?: any) => void;
  filterTreeNode?: (input: string, node: any) => boolean;
  treeNodeLabelProp?: string;
  treeLine?: boolean;
  virtual?: boolean;
  notFoundContent?: ReactNode;
  popupMatchSelectWidth?: boolean | number;
  placement?: string;
  variant?: string;
  suffixIcon?: ReactNode;
  classNames?: { popup?: { root?: string } };
  styles?: { popup?: { root?: CSSProperties } };
  getPopupContainer?: (node: HTMLElement) => HTMLElement;
  className?: string;
  style?: CSSProperties;
} & Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onChange" | "defaultValue" | "style" | "className"
>) {
  void getPopupContainer;
  const [inner, setInner] = useState(defaultValue ?? "");
  const current = value ?? inner;
  const [innerOpen, setInnerOpen] = useState(Boolean(defaultOpen));
  const open = openProp ?? innerOpen;
  const [query, setQuery] = useState("");
  const [innerExpanded, setInnerExpanded] = useState<string[]>([]);
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pressOpenedRef = useRef(false);
  const autoId = useId();
  const listboxId = `octop-treeselect-${autoId}`;
  // Default is "match the trigger", with a numeric value meaning a
  // minimum width instead (a chip trigger is narrower than its tree).
  const matchWidth =
    popupMatchSelectWidth === undefined || popupMatchSelectWidth === true;
  const { surfaceRef, style: popupStyle } = useFloating(anchorRef, open, {
    placement: "bottom",
    offset: 4,
    matchWidth,
    minWidth:
      typeof popupMatchSelectWidth === "number" ? popupMatchSelectWidth : 180,
  });

  const setOpen = useCallback(
    (next: boolean) => {
      if (openProp === undefined) setInnerOpen(next);
      onOpenChange?.(next);
      onDropdownVisibleChange?.(next);
    },
    [openProp, onOpenChange, onDropdownVisibleChange],
  );
  useDismiss([anchorRef, surfaceRef], () => setOpen(false), open);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const normalized = useMemo(() => toTreeNodes(treeData), [treeData]);
  const flat = useMemo(() => flattenTree(normalized), [normalized]);

  const label = useMemo(() => {
    const found = flat.find((node) => node.key === current);
    if (!found) return current;
    if (treeNodeLabelProp) {
      const raw = found[treeNodeLabelProp];
      if (raw != null) return String(raw);
    }
    return found.title ?? current;
  }, [current, flat, treeNodeLabelProp]);

  const expanded = useMemo(() => {
    const explicit = treeExpandedKeys?.map(String);
    if (explicit) return explicit;
    if (treeDefaultExpandAll) {
      return flat
        .filter((node) => (node.children?.length ?? 0) > 0)
        .map((node) => node.key);
    }
    return innerExpanded;
  }, [flat, innerExpanded, treeDefaultExpandAll, treeExpandedKeys]);

  const { visible, autoExpanded } = useMemo(() => {
    const q = query.trim();
    if (!q) return { visible: normalized, autoExpanded: [] as string[] };
    const lower = q.toLowerCase();
    const ancestors = new Set<string>();
    const matches = (node: TreeDataNode) =>
      filterTreeNode
        ? Boolean(filterTreeNode(q, node))
        : nodeText(node).toLowerCase().includes(lower);
    const rows = filterNodes(normalized, matches, ancestors);
    return { visible: rows, autoExpanded: [...ancestors] };
  }, [filterTreeNode, normalized, query]);

  const mergedExpanded = useMemo(() => {
    if (autoExpanded.length === 0) return expanded;
    return [...new Set([...expanded, ...autoExpanded])];
  }, [autoExpanded, expanded]);

  const handleExpand = useCallback(
    (keys: string[], info?: { node: TreeDataNode; expanded: boolean }) => {
      if (treeExpandedKeys === undefined) setInnerExpanded(keys);
      onTreeExpand?.(keys, info);
    },
    [onTreeExpand, treeExpandedKeys],
  );

  /** Only DOM-safe props reach the wrapper; the rest are compat knobs. */
  const domProps = Object.fromEntries(
    Object.entries(rest).filter(
      ([key]) =>
        key === "id" || key.startsWith("data-") || key.startsWith("aria-"),
    ),
  );

  return (
    <div
      className={cn("relative w-full", className)}
      style={style}
      {...domProps}
    >
      <div
        ref={anchorRef}
        data-slot="tree-select-trigger"
        onMouseDown={() => {
          if (disabled || open) return;
          pressOpenedRef.current = true;
          setOpen(true);
          inputRef.current?.focus();
        }}
        onClick={() => {
          if (disabled) return;
          if (pressOpenedRef.current) {
            pressOpenedRef.current = false;
            return;
          }
          setOpen(!open);
          if (!open) inputRef.current?.focus();
        }}
        className={cn(
          "flex h-9 w-full cursor-pointer items-center gap-2 rounded-[8px] border border-input bg-background-primary-default px-3 text-sm shadow-(--shadow-surface) transition-[color,border-color,box-shadow,background-color] duration-150 hover:border-border-button-hover focus-within:border-(--border-strong) focus-within:ring-2 focus-within:ring-black/8 dark:hover:bg-(--chip) dark:focus-within:ring-white/12",
          open &&
            "border-(--border-strong) ring-2 ring-black/8 dark:ring-white/12",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <span
          data-slot="tree-select-value"
          className={cn(
            "min-w-0 flex-1 truncate",
            !current && "text-muted-foreground",
            // While searching the input owns the row; the label becomes its
            // placeholder so the closed value never doubles up.
            open && showSearch && "hidden",
          )}
        >
          {current ? label : placeholder}
        </span>
        {/* The combobox role lives on a real input so a `<label for>` and
            keyboard focus both land somewhere meaningful. */}
        <input
          ref={inputRef}
          id={rest["id"] as string | undefined}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="tree"
          aria-controls={open ? listboxId : undefined}
          aria-disabled={disabled || undefined}
          aria-label={rest["aria-label"] as string | undefined}
          disabled={disabled}
          readOnly={!showSearch}
          value={query}
          onChange={(event) => {
            if (!showSearch) return;
            setQuery(event.target.value);
            if (!open) setOpen(true);
          }}
          placeholder={showSearch && current ? String(label ?? "") : undefined}
          className={cn(
            "min-w-2 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground",
            !showSearch && "absolute inset-0 size-full opacity-0",
            showSearch && !open && "absolute inset-0 size-full opacity-0",
          )}
        />
        {loading ? (
          <LoadingIcon className="size-3.5 animate-spin text-muted-foreground" />
        ) : allowClear && current ? (
          <button
            type="button"
            aria-label="clear"
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              setInner("");
              onChange?.("");
            }}
            className="text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : (
          (suffixIcon ?? (
            <ChevronRight className="size-3.5 rotate-90 text-muted-foreground" />
          ))
        )}
      </div>
      {open ? (
        <Portal>
          <div
            ref={surfaceRef}
            id={listboxId}
            style={{ ...popupStyle, ...styles?.popup?.root }}
            className={cn(
              "max-h-70 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in",
              classNames?.popup?.root,
            )}
          >
            {visible.length === 0 ? (
              <div className="px-2 py-4 text-center text-sm text-muted-foreground">
                {notFoundContent ?? "No data"}
              </div>
            ) : (
              <Tree
                treeData={visible}
                expandedKeys={mergedExpanded}
                onExpand={(keys) => handleExpand(keys)}
                loadData={loadData}
                checkable={treeCheckable}
                onSelect={(keys, info) => {
                  if (treeCheckable) return;
                  setInner(keys[0] ?? "");
                  onChange?.(keys[0] ?? "", info.node.title);
                  setOpen(false);
                }}
              />
            )}
          </div>
        </Portal>
      ) : null}
    </div>
  );
}

export type TreeSelectProps = Parameters<typeof TreeSelect>[0];
