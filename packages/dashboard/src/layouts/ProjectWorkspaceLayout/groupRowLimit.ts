export const SIDEBAR_GROUP_VISIBLE_LIMIT = 5;
export const SIDEBAR_GROUP_MIN_HIDDEN = 2;

export interface GroupRowLimitOptions<T> {
  visibleLimit?: number;
  minHidden?: number;
  /** Disable truncation completely when a status filter is active (FR-5). */
  filterActive?: boolean;
  /** Whether the group is currently expanded to show all rows (FR-6). */
  expanded?: boolean;
  /**
   * Whether to ignore the ephemeral active-thread keep-in-sight rule for this
   * group because the user explicitly collapsed it while the active thread was
   * in the tail (FR-7).
   */
  ignoreActiveKeep?: boolean;
  /** Currently open thread ID (ephemeral keep-in-sight). */
  activeThreadId?: string | null;
  /** Extract unique row ID (compared with `activeThreadId`). */
  getId: (item: T) => string;
  /**
   * Persistent keep-in-sight predicate (pinned, awaiting confirmation,
   * running, or holding an unsent composer draft).
   */
  isPersistentKeep: (item: T) => boolean;
}

export interface GroupRowLimitResult<T> {
  /** Rows to render right now, preserving input order. */
  visibleItems: T[];
  /** Number of rows currently hidden (or would be hidden if collapsed). */
  hiddenCount: number;
  /**
   * Whether the group has enough collapsible tail rows to show the
   * "再显示 n 个" / "收起" toggle button.
   */
  collapsible: boolean;
  /** True when the group is expanded while still collapsible. */
  isExpanded: boolean;
  /**
   * True if `activeThreadId` lives in the tail (index >= visibleLimit) and
   * would be hidden when collapsed without the ephemeral keep rule.
   */
  activeInCollapsibleTail: boolean;
  /**
   * IDs of rows that belong to the collapsible tail (animated in/out when
   * toggling "再显示 n 个" / "收起"). Empty when `collapsible` is false.
   */
  hiddenIds: Set<string>;
}

function selectVisibleRows<T>(
  items: readonly T[],
  visibleLimit: number,
  keepPredicate: (item: T) => boolean,
): T[] {
  const result: T[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (i < visibleLimit || keepPredicate(item)) {
      result.push(item);
    }
  }
  return result;
}

/**
 * Determine whether `activeThreadId` sits past `visibleLimit` in a group and
 * would be truncated under persistent keep-in-sight rules alone.
 */
export function shouldRevealActiveThread<T>(
  items: readonly T[],
  options: Pick<
    GroupRowLimitOptions<T>,
    | "visibleLimit"
    | "minHidden"
    | "filterActive"
    | "activeThreadId"
    | "getId"
    | "isPersistentKeep"
  >,
): boolean {
  if (options.filterActive || !options.activeThreadId) return false;
  const visibleLimit = options.visibleLimit ?? SIDEBAR_GROUP_VISIBLE_LIMIT;
  const minHidden = options.minHidden ?? SIDEBAR_GROUP_MIN_HIDDEN;

  const activeIdx = items.findIndex(
    (item) => options.getId(item) === options.activeThreadId,
  );
  if (activeIdx < visibleLimit) return false;
  if (options.isPersistentKeep(items[activeIdx])) return false;

  const persistentVisible = selectVisibleRows(
    items,
    visibleLimit,
    options.isPersistentKeep,
  );
  const persistentHiddenCount = items.length - persistentVisible.length;
  return persistentHiddenCount >= minHidden;
}

/**
 * Compute visible rows, hidden count `n`, and toggle-button visibility for a
 * single sidebar group according to FR-1 through FR-7.
 */
export function computeGroupRowLimit<T>(
  items: readonly T[],
  options: GroupRowLimitOptions<T>,
): GroupRowLimitResult<T> {
  const visibleLimit = options.visibleLimit ?? SIDEBAR_GROUP_VISIBLE_LIMIT;
  const minHidden = options.minHidden ?? SIDEBAR_GROUP_MIN_HIDDEN;
  const expanded = Boolean(options.expanded);

  if (options.filterActive) {
    return {
      visibleItems: items.slice(),
      hiddenCount: 0,
      collapsible: false,
      isExpanded: expanded,
      activeInCollapsibleTail: false,
      hiddenIds: new Set<string>(),
    };
  }

  const persistentVisible = selectVisibleRows(
    items,
    visibleLimit,
    options.isPersistentKeep,
  );
  const persistentHiddenCount = items.length - persistentVisible.length;
  const activeInCollapsibleTail = shouldRevealActiveThread(items, {
    visibleLimit,
    minHidden,
    filterActive: false,
    activeThreadId: options.activeThreadId,
    getId: options.getId,
    isPersistentKeep: options.isPersistentKeep,
  });

  // FR-7: while expanded, collapsibility is judged strictly by persistent
  // keep-in-sight conditions so "收起" remains clickable even when the active
  // thread is in the tail.
  if (expanded) {
    const collapsible = persistentHiddenCount >= minHidden;
    const persistentVisibleIds = new Set(persistentVisible.map(options.getId));
    const hiddenIds = collapsible
      ? new Set(
          items
            .map(options.getId)
            .filter((id) => !persistentVisibleIds.has(id)),
        )
      : new Set<string>();
    return {
      visibleItems: items.slice(),
      hiddenCount: collapsible ? persistentHiddenCount : 0,
      collapsible,
      isExpanded: collapsible,
      activeInCollapsibleTail,
      hiddenIds,
    };
  }

  const includeActiveKeep =
    Boolean(options.activeThreadId) && !options.ignoreActiveKeep;
  const collapsedVisible = selectVisibleRows(items, visibleLimit, (item) => {
    if (options.isPersistentKeep(item)) return true;
    return includeActiveKeep && options.getId(item) === options.activeThreadId;
  });
  const hiddenCount = items.length - collapsedVisible.length;

  // FR-4: do not hide fewer than `minHidden` rows.
  if (hiddenCount < minHidden) {
    return {
      visibleItems: items.slice(),
      hiddenCount: 0,
      collapsible: false,
      isExpanded: false,
      activeInCollapsibleTail,
      hiddenIds: new Set<string>(),
    };
  }

  const collapsedVisibleIds = new Set(collapsedVisible.map(options.getId));
  const hiddenIds = new Set(
    items.map(options.getId).filter((id) => !collapsedVisibleIds.has(id)),
  );

  return {
    visibleItems: collapsedVisible,
    hiddenCount,
    collapsible: true,
    isExpanded: false,
    activeInCollapsibleTail,
    hiddenIds,
  };
}
