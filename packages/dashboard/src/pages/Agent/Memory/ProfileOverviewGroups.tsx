import { useState } from "react";
import { Skeleton, Tooltip, cn } from "@octop/ui";
import { ChevronRight, Tags } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { EntityItem } from "@/api/modules/memoryDashboard";
import { entityTypeLabel, type ConceptItem } from "./profileOverviewHelpers";

const STAT_ITEM_CLASS =
  "flex min-w-0 flex-1 flex-col items-center gap-0.5 px-3 [&+&]:border-l [&+&]:border-border";
const GROUP_TITLE_CLASS = "text-sm font-semibold text-foreground";

/** Maximum visible rows per section before moving overflow behind view-all. */
export const SECTION_VISIBLE = 6;

export function ProfileStat({
  value,
  label,
  warn,
}: {
  value: React.ReactNode;
  label: string;
  warn?: boolean;
}) {
  return (
    <div className={STAT_ITEM_CLASS}>
      <span
        className={cn(
          "text-[19px] leading-[1.1] font-[650] tracking-[-0.02em] tabular-nums text-foreground",
          warn && "text-[#f59e0b]",
        )}
      >
        {value}
      </span>
      <span className="text-center text-[11px] leading-[1.3] text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

/**
 * One profile group: icon, title, subtitle, and a list of rows.
 * Shows at most SECTION_VISIBLE rows, then routes overflow to the memory tree.
 */
export function ProfileGroup({
  embedded,
  icon,
  title,
  subtitle,
  loading,
  items,
  emptyHint,
  total,
  onViewAll,
}: {
  embedded: boolean;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  loading: boolean;
  items: ConceptItem[];
  emptyHint: string;
  total: number;
  onViewAll?: (entityId?: string) => void;
}) {
  const { t } = useTranslation();
  const visible = items.slice(0, SECTION_VISIBLE);
  const hasMore = total > SECTION_VISIBLE;
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (!loading && !items.length && total > 0) return null;

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="pl-8.5">
        <Skeleton paragraph={{ rows: 2 }} active title={false} />
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div
        className={
          embedded
            ? "pt-0.5 ps-6.25 text-xs text-(--mem-muted)"
            : "py-0.5 pl-8.5 text-xs text-muted-foreground"
        }
      >
        {emptyHint}
      </div>
    );
  } else {
    body = (
      <>
        <div className="m-0 list-none p-0">
          {visible.map((it) => (
            <Tooltip
              key={it.id}
              title={
                onViewAll
                  ? t(
                      "memory.overview.rowHintToLibrary",
                      "如有误，可在记忆树中弃用",
                    )
                  : undefined
              }
              placement="top"
              mouseEnterDelay={0.4}
            >
              {onViewAll ? (
                <button
                  type="button"
                  className={cn(
                    embedded
                      ? "flex w-full cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[6px] border-0 bg-transparent py-1.5 ps-6.25 pe-0 text-left transition-colors duration-150 hover:bg-accent @max-[621px]/memory:ps-1"
                      : "-mx-2 flex w-full cursor-pointer items-start justify-between gap-3 rounded-[6px] border-0 bg-transparent py-2 pr-2 pl-10.5 text-left transition-colors duration-150 hover:bg-accent [&+&]:border-t [&+&]:border-dashed [&+&]:border-border",
                  )}
                  onMouseEnter={() => setHoveredId(it.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onViewAll(it.entityId)}
                >
                  <span
                    className={
                      embedded
                        ? "min-w-0 flex-[1_1_240px] text-[13px] leading-normal wrap-break-word text-foreground"
                        : "min-w-0 flex-1 text-[13px] leading-normal wrap-break-word text-foreground"
                    }
                  >
                    {it.title}
                  </span>
                  <span
                    className={
                      embedded
                        ? "flex flex-[0_1_auto] items-center gap-1.5 pt-px"
                        : "flex shrink-0 items-center gap-1.5 pt-px"
                    }
                  >
                    {it.meta}
                    <span
                      className={cn(
                        embedded
                          ? "hidden"
                          : "pointer-events-none text-[11px] whitespace-nowrap text-primary opacity-0 transition-opacity duration-150",
                        !embedded && hoveredId === it.id && "opacity-100",
                      )}
                    >
                      {t("memory.overview.rowGoLibrary", "去记忆树 →")}
                    </span>
                  </span>
                </button>
              ) : (
                <div
                  className={
                    embedded
                      ? "flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[6px] border-0 bg-transparent py-1.5 ps-6.25 pe-0 text-left transition-colors duration-150 @max-[621px]/memory:ps-1"
                      : "flex w-full items-start justify-between gap-3 rounded-[6px] border-0 bg-transparent py-2 pr-0 pl-8.5 text-left transition-colors duration-150 [&+&]:border-t [&+&]:border-dashed [&+&]:border-border"
                  }
                >
                  <span
                    className={
                      embedded
                        ? "min-w-0 flex-[1_1_240px] text-[13px] leading-normal wrap-break-word text-foreground"
                        : "min-w-0 flex-1 text-[13px] leading-normal wrap-break-word text-foreground"
                    }
                  >
                    {it.title}
                  </span>
                  <span
                    className={
                      embedded
                        ? "flex flex-[0_1_auto] items-center gap-1.5 pt-px"
                        : "flex shrink-0 items-center gap-1.5 pt-px"
                    }
                  >
                    {it.meta}
                  </span>
                </div>
              )}
            </Tooltip>
          ))}
        </div>
        {hasMore && onViewAll ? (
          <button
            type="button"
            className="mt-2 mr-0 mb-0 ml-8.5 inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 text-xs text-primary transition-opacity duration-200 hover:opacity-75"
            onClick={() => onViewAll()}
          >
            {t("memory.overview.viewAll", "查看全部")}
            <ChevronRight className="text-[10px]" size={14} />
          </button>
        ) : null}
      </>
    );
  }

  return (
    <div
      className={
        embedded
          ? "border-t border-(--mem-line) px-0 py-2.5"
          : "px-4.5 py-4 [&+&]:border-t [&+&]:border-border"
      }
    >
      <div
        className={
          embedded
            ? "mt-0 mb-1 flex flex-wrap items-center gap-1.75"
            : "mb-2 flex items-center gap-2"
        }
      >
        <span
          className={
            embedded
              ? "flex h-5.5 w-4.5 shrink-0 items-center justify-center rounded-lg bg-transparent text-sm text-(--mem-accent)"
              : "flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-sm text-primary"
          }
          aria-hidden
        >
          {icon}
        </span>
        <span className={GROUP_TITLE_CLASS}>{title}</span>
        <span
          className={
            embedded
              ? "text-xs text-(--mem-muted)"
              : "text-xs text-muted-foreground"
          }
        >
          {subtitle}
        </span>
      </div>
      {body}
    </div>
  );
}

/** Key people/things rendered as a bottom chip row. */
export function EntityGroup({
  embedded,
  loading,
  entities,
  t,
}: {
  embedded: boolean;
  loading: boolean;
  entities: EntityItem[];
  t: TFunction;
}) {
  return (
    <div
      className={
        embedded
          ? "border-t border-(--mem-line) px-0 py-2.5"
          : "px-4.5 py-4 [&+&]:border-t [&+&]:border-border"
      }
    >
      <div
        className={
          embedded
            ? "mt-0 mb-1 flex flex-wrap items-center gap-1.75"
            : "mb-2 flex items-center gap-2"
        }
      >
        <span
          className={
            embedded
              ? "flex h-5.5 w-4.5 shrink-0 items-center justify-center rounded-lg bg-transparent text-sm text-(--mem-accent)"
              : "flex size-6.5 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-sm text-primary"
          }
          aria-hidden
        >
          <Tags size={16} />
        </span>
        <span className={GROUP_TITLE_CLASS}>
          {t("memory.terminal.entities", "关键人事物")}
        </span>
        <span
          className={
            embedded
              ? "text-xs text-(--mem-muted)"
              : "text-xs text-muted-foreground"
          }
        >
          {t("memory.terminal.entitiesDesc", "记忆中出现最频繁的主题")}
        </span>
      </div>
      {loading ? (
        <div className="pl-8.5">
          <Skeleton paragraph={{ rows: 1 }} active title={false} />
        </div>
      ) : entities.length === 0 ? (
        <div
          className={
            embedded
              ? "pt-0.5 ps-6.25 text-xs text-(--mem-muted)"
              : "py-0.5 pl-8.5 text-xs text-muted-foreground"
          }
        >
          {t("memory.terminal.emptyEntities", "暂时还没有高频人事物")}
        </div>
      ) : (
        <div
          className={
            embedded
              ? "ml-6.25 flex flex-wrap gap-2 pl-0"
              : "flex flex-wrap gap-2 pl-8.5"
          }
        >
          {entities.map((e) => (
            <span
              key={e.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-xs text-muted-foreground transition-colors duration-200 hover:border-primary"
              title={entityTypeLabel(e.entity_type, t)}
            >
              <span className="font-medium text-foreground">
                {e.canonical_name}
              </span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {e.atom_count}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
