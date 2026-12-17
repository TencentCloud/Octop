import { useEffect, useMemo, useState } from "react";
import { Form, Tooltip, Checkbox, Typography } from "@/ui";

import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { preferencesApi } from "../../../api/modules/preferences";
import type { SidebarNavLayout } from "../../../layouts/sidebarNavLayout";
import { buildPermissionPickerGroups } from "./permissionPickerLayout";
import {
  CREATE_USER_PERM_ITEM_CLASS,
  ROLE_LEGEND_CLASS,
  ROLE_LEGEND_LABEL_CLASS,
  ROLE_LEGEND_TEXT_CLASS,
} from "./userStyles";
import { PermissionCatalogItem, UserRow } from "./userListModel";

const { Text } = Typography;

export const PERM_FOLD_HEADER_CLASS = "flex min-h-7 items-center gap-2";
export const PERM_COLLAPSE_BTN_CLASS =
  "m-0 flex min-w-0 flex-1 cursor-pointer items-center gap-1 self-stretch border-0 bg-transparent p-0 text-left [font:inherit] text-inherit focus-visible:rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const PERM_CHEVRON_CLASS = "inline-flex shrink-0 text-muted-foreground";
export const PERM_GROUP_TITLE_CLASS =
  "text-[13px] font-semibold text-foreground";
export const PERM_GROUP_COUNT_CLASS =
  "text-xs text-muted-foreground tabular-nums";
export const PERM_CHIP_CLASS =
  "group/perm flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-left text-foreground transition-[border-color,background,box-shadow] duration-150 ease-[ease] hover:enabled:border-border hover:enabled:bg-muted disabled:cursor-not-allowed";
export const PERM_CHIP_LABEL_CLASS = "min-w-0 flex-1 text-[13px] leading-[1.3]";
export const PERM_BADGE_CLASS =
  "inline-flex h-5.5 items-center rounded-full bg-muted px-2 text-xs leading-none whitespace-nowrap text-muted-foreground";

export interface PermissionCheckboxPickerProps {
  value?: string[];
  onChange?: (value: string[]) => void;
  catalog: PermissionCatalogItem[];
  disabled?: boolean;
}

export function PermFoldHeader({
  title,
  titleClassName,
  open,
  disabled,
  checkable,
  checked,
  indeterminate,
  countLabel,
  onToggle,
  onCheck,
}: {
  title: string;
  titleClassName: string;
  open: boolean;
  disabled?: boolean;
  checkable: boolean;
  checked: boolean;
  indeterminate: boolean;
  countLabel: string | null;
  onToggle: () => void;
  onCheck: (checked: boolean) => void;
}) {
  return (
    <div className={PERM_FOLD_HEADER_CLASS}>
      {checkable ? (
        <Checkbox
          checked={checked}
          indeterminate={indeterminate}
          disabled={disabled}
          aria-label={title}
          onChange={(e) => onCheck(e.target.checked)}
        />
      ) : null}
      <button
        type="button"
        className={PERM_COLLAPSE_BTN_CLASS}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className={PERM_CHEVRON_CLASS} aria-hidden>
          {open ? (
            <ChevronDown size={14} strokeWidth={2} />
          ) : (
            <ChevronRight size={14} strokeWidth={2} />
          )}
        </span>
        <span className={titleClassName}>{title}</span>
      </button>
      {countLabel ? (
        <span className={PERM_GROUP_COUNT_CLASS}>{countLabel}</span>
      ) : null}
    </div>
  );
}

export function PermissionCheckboxPicker({
  value,
  onChange,
  catalog,
  disabled,
}: PermissionCheckboxPickerProps) {
  const { t } = useTranslation();
  const selected = value ?? [];
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const [navLayout, setNavLayout] = useState<SidebarNavLayout | null>(null);
  const [navReady, setNavReady] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  useEffect(() => {
    let cancelled = false;
    void preferencesApi
      .get()
      .then((prefs) => {
        if (!cancelled) setNavLayout(prefs.sidebar_nav ?? null);
      })
      .catch(() => {
        // Keep the default groups when preferences cannot be loaded.
      })
      .finally(() => {
        if (!cancelled) setNavReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(
    () => buildPermissionPickerGroups(catalog, navLayout, t),
    [catalog, navLayout, t],
  );

  const toggle = (key: string, checked: boolean) => {
    if (disabled) return;
    if (checked) {
      onChange?.([...selected, key]);
      return;
    }
    onChange?.(selected.filter((k) => k !== key));
  };

  const setGroup = (keys: string[], checked: boolean) => {
    if (disabled) return;
    if (checked) {
      const next = new Set(selected);
      for (const k of keys) next.add(k);
      onChange?.(Array.from(next));
      return;
    }
    const drop = new Set(keys);
    onChange?.(selected.filter((k) => !drop.has(k)));
  };

  const toggleCollapsed = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (catalog.length === 0) {
    return (
      <div className="px-0 py-3">
        <Text type="secondary">{t("adminUsers.permCatalogEmpty")}</Text>
      </div>
    );
  }

  if (!navReady) return null;

  return (
    <div
      className={cn(
        "flex flex-col gap-3.5",
        disabled && "pointer-events-none opacity-55",
      )}
    >
      {groups.map((group) => {
        const keys = group.blocks.flatMap((block) =>
          block.kind === "page"
            ? block.items.map((item) => item.key)
            : block.items.flatMap((chip) =>
                chip.kind === "permission" ? [chip.item.key] : [],
              ),
        );
        const checkedCount = keys.filter((k) => selectedSet.has(k)).length;
        const allChecked = checkedCount === keys.length && keys.length > 0;
        const indeterminate = checkedCount > 0 && !allChecked;
        const renderChips = (
          items: (
            | { kind: "permission"; item: PermissionCatalogItem }
            | { kind: "always"; key: string; label: string }
          )[],
        ) => (
          <div
            className="grid grid-cols-2 gap-2 max-[480px]:grid-cols-1"
            role="group"
          >
            {items.map((chip) => {
              if (chip.kind === "always") {
                return (
                  <div
                    key={chip.key}
                    className={cn(
                      PERM_CHIP_CLASS,
                      "cursor-default bg-muted text-muted-foreground hover:border-border hover:bg-muted",
                    )}
                    title={t("adminUsers.permAlwaysOn")}
                  >
                    <span className={PERM_CHIP_LABEL_CLASS}>{chip.label}</span>
                    <span className="shrink-0 text-[11px] leading-[1.2] text-muted-foreground">
                      {t("adminUsers.permAlwaysOn")}
                    </span>
                  </div>
                );
              }
              const item = chip.item;
              const checked = selectedSet.has(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  aria-pressed={checked}
                  data-selected={checked}
                  className={cn(
                    PERM_CHIP_CLASS,
                    checked &&
                      "border-primary/45 bg-primary/10 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
                  )}
                  onClick={() => toggle(item.key, !checked)}
                >
                  <span
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border bg-background text-primary-foreground group-data-[selected=true]/perm:border-primary group-data-[selected=true]/perm:bg-primary"
                    aria-hidden
                  >
                    {checked ? <Check size={12} strokeWidth={2.5} /> : null}
                  </span>
                  <span className={PERM_CHIP_LABEL_CLASS}>{item.label}</span>
                </button>
              );
            })}
          </div>
        );
        const groupOpen = !collapsedIds.has(group.id);
        return (
          <section key={group.id} className="flex flex-col gap-2">
            <PermFoldHeader
              title={group.label}
              titleClassName={PERM_GROUP_TITLE_CLASS}
              open={groupOpen}
              disabled={disabled}
              checkable={keys.length > 0}
              checked={allChecked}
              indeterminate={indeterminate}
              countLabel={
                keys.length > 0 ? `${checkedCount}/${keys.length}` : null
              }
              onToggle={() => toggleCollapsed(group.id)}
              onCheck={(checked) => setGroup(keys, checked)}
            />
            {groupOpen
              ? group.blocks.map((block) => {
                  if (block.kind === "chips") {
                    const chipKey = block.items
                      .map((chip) =>
                        chip.kind === "always" ? chip.key : chip.item.key,
                      )
                      .join(",");
                    return <div key={chipKey}>{renderChips(block.items)}</div>;
                  }
                  const pageId = `${group.id}:${block.id}`;
                  const pageOpen = !collapsedIds.has(pageId);
                  const pageKeys = block.items.map((item) => item.key);
                  const pageChecked = pageKeys.filter((k) =>
                    selectedSet.has(k),
                  ).length;
                  const pageAll =
                    pageChecked === pageKeys.length && pageKeys.length > 0;
                  const pageIndeterminate = pageChecked > 0 && !pageAll;
                  return (
                    <div
                      key={block.id}
                      className={cn(
                        "flex flex-col gap-2 rounded-md bg-muted px-2.5 pt-2 pb-2.5",
                        !pageOpen && "pb-2",
                      )}
                    >
                      <PermFoldHeader
                        title={block.title}
                        titleClassName="text-xs font-semibold text-muted-foreground"
                        open={pageOpen}
                        disabled={disabled}
                        checkable={pageKeys.length > 0}
                        checked={pageAll}
                        indeterminate={pageIndeterminate}
                        countLabel={`${pageChecked}/${pageKeys.length}`}
                        onToggle={() => toggleCollapsed(pageId)}
                        onCheck={(checked) => setGroup(pageKeys, checked)}
                      />
                      {pageOpen
                        ? renderChips(
                            block.items.map((item) => ({
                              kind: "permission" as const,
                              item,
                            })),
                          )
                        : null}
                    </div>
                  );
                })
              : null}
          </section>
        );
      })}
    </div>
  );
}

/** Keeps the permissions field registered while the picker is unmounted. */
export function PermissionValueKeeper(_props: {
  value?: string[];
  onChange?: (value: string[]) => void;
}) {
  return null;
}

export function CollapsiblePermissionsField({
  catalog,
}: {
  catalog: PermissionCatalogItem[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const permissions = Form.useWatch("permissions") as string[] | undefined;
  const count = permissions?.length ?? 0;

  return (
    <div className="flex flex-col gap-2.5">
      <div className={PERM_FOLD_HEADER_CLASS}>
        <button
          type="button"
          className={PERM_COLLAPSE_BTN_CLASS}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className={PERM_CHEVRON_CLASS} aria-hidden>
            {open ? (
              <ChevronDown size={14} strokeWidth={2} />
            ) : (
              <ChevronRight size={14} strokeWidth={2} />
            )}
          </span>
          <span className={PERM_GROUP_TITLE_CLASS}>
            {t("adminUsers.colPermissions")}
          </span>
        </button>
        <span className={PERM_GROUP_COUNT_CLASS}>
          {t("adminUsers.permCount", { count })}
        </span>
      </div>
      <Form.Item
        name="permissions"
        preserve
        hidden={!open}
        className={CREATE_USER_PERM_ITEM_CLASS}
      >
        {open ? (
          <PermissionCheckboxPicker catalog={catalog} />
        ) : (
          <PermissionValueKeeper />
        )}
      </Form.Item>
    </div>
  );
}

export function PermissionSummary({
  row,
  permLabelByKey,
}: {
  row: UserRow;
  permLabelByKey: Map<string, string>;
}) {
  const { t } = useTranslation();
  if (row.role === "admin") {
    return (
      <span className={cn(PERM_BADGE_CLASS, "bg-primary/10 text-primary")}>
        {t("adminUsers.permAll")}
      </span>
    );
  }
  const keys = row.permissions ?? [];
  if (keys.length === 0) {
    return (
      <span className="inline-flex h-5.5 items-center rounded-full px-2 text-xs leading-none whitespace-nowrap text-muted-foreground">
        —
      </span>
    );
  }
  const names = keys.map((key) => permLabelByKey.get(key) ?? key);
  return (
    <Tooltip title={names.join("、")}>
      <span className={PERM_BADGE_CLASS}>
        {t("adminUsers.permCount", { count: keys.length })}
      </span>
    </Tooltip>
  );
}

export function RoleLegend() {
  const { t } = useTranslation();
  return (
    <div className={ROLE_LEGEND_CLASS} role="note">
      <span className={ROLE_LEGEND_LABEL_CLASS}>
        {t("adminUsers.roleLegendTitle")}
      </span>
      <p className={ROLE_LEGEND_TEXT_CLASS}>{t("adminUsers.roleLegend")}</p>
    </div>
  );
}
