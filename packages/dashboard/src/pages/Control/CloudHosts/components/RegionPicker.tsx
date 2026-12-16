import { useCallback, useMemo, useState } from "react";
import { Popover } from "@/ui";
import { cn } from "@octop/ui";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

const SECTION_TITLE_CLASS = "mb-4 text-sm font-semibold text-foreground";
const ITEM_CLASS =
  "inline-flex max-w-full cursor-pointer items-baseline self-start rounded-[6px] border-0 bg-transparent px-2.5 py-[5px] text-left text-sm leading-[22px] text-foreground transition-[background,color] duration-120 ease-in-out hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const TRIGGER_CLASS =
  "inline-flex h-8 max-w-[360px] min-w-[240px] flex-none cursor-pointer items-center gap-1.5 rounded-[8px] border border-input bg-background px-2.5 text-sm text-foreground transition-[border-color,box-shadow] duration-150 ease-in-out hover:enabled:border-[var(--border-strong)] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none";

export type CloudRegion = { id: string; name: string };

interface RegionPickerProps {
  regions: CloudRegion[];
  /** 每个地域的节点数（`region` → 实例数量）。 */
  counts: Record<string, number>;
  /** 已选地域 id，空数组表示"全部地域"。 */
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

interface RegionItem {
  id: string;
  short: string;
  area: string;
  count: number;
}

const RECENT_KEY = "octop:cloud:recent-regions";
const RECENT_MAX = 6;

/** 大区排序：与腾讯云控制台地域选择器一致，未命中的排在末尾。 */
const AREA_ORDER = [
  "华南地区",
  "华东地区",
  "华北地区",
  "华中地区",
  "西南地区",
  "西北地区",
  "东北地区",
  "港澳台地区",
  "亚太东南",
  "亚太东北",
  "亚太南部",
  "欧洲地区",
  "北美地区",
  "南美地区",
  "中东地区",
  "非洲地区",
];

/** "华南地区（广州 OPEN）" → { area: "华南地区", short: "广州 OPEN" } */
function parseRegionName(
  name: string,
  id: string,
): { area: string; short: string } {
  const match = /^\s*(.+?)\s*[（(](.+?)[)）]\s*$/.exec(name ?? "");
  if (match) {
    return { area: match[1].trim(), short: match[2].trim() };
  }
  return { area: "", short: (name || id).trim() };
}

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeRecent(ids: string[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(ids));
  } catch {
    // 隐私模式 / 配额满：只是便利功能，失败不影响筛选
  }
}

export default function RegionPicker({
  regions,
  counts,
  value,
  onChange,
  disabled = false,
}: RegionPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(readRecent);

  const items = useMemo<RegionItem[]>(
    () =>
      regions.map((region) => {
        const { area, short } = parseRegionName(region.name, region.id);
        return { id: region.id, short, area, count: counts[region.id] ?? 0 };
      }),
    [regions, counts],
  );

  const groups = useMemo(() => {
    const map = new Map<string, RegionItem[]>();
    for (const item of items) {
      const bucket = map.get(item.area);
      if (bucket) bucket.push(item);
      else map.set(item.area, [item]);
    }
    return [...map.entries()]
      .map(([area, list]) => ({
        area,
        label: area || t("cloud.regionOtherArea", "其他地区"),
        items: list,
      }))
      .sort((a, b) => {
        const ia = AREA_ORDER.indexOf(a.area);
        const ib = AREA_ORDER.indexOf(b.area);
        return (
          (ia < 0 ? AREA_ORDER.length : ia) - (ib < 0 ? AREA_ORDER.length : ib)
        );
      });
  }, [items, t]);

  const recentItems = useMemo(
    () =>
      recent
        .map((id) => items.find((item) => item.id === id))
        .filter((item): item is RegionItem => Boolean(item))
        .slice(0, RECENT_MAX),
    [recent, items],
  );

  const selected = useMemo(
    () => items.filter((item) => value.includes(item.id)),
    [items, value],
  );
  const totalCount = useMemo(
    () => items.reduce((sum, item) => sum + item.count, 0),
    [items],
  );
  const selectedCount = selected.reduce((sum, item) => sum + item.count, 0);
  const restCount = Math.max(0, totalCount - selectedCount);

  const toggle = useCallback(
    (id: string) => {
      const next = value.includes(id)
        ? value.filter((item) => item !== id)
        : [...value, id];
      onChange(next);
      setRecent((prev) => {
        const merged = [id, ...prev.filter((item) => item !== id)].slice(
          0,
          RECENT_MAX,
        );
        writeRecent(merged);
        return merged;
      });
    },
    [onChange, value],
  );

  const triggerLabel =
    selected.length === 0
      ? t("cloud.regionAll", "全部地域")
      : selected.length === 1
      ? selected[0].short
      : t("cloud.regionSelectedMulti", {
          name: selected[0].short,
          count: selected.length,
          defaultValue: "{{name}} 等 {{count}} 个",
        });

  const renderItem = (item: RegionItem) => {
    const active = value.includes(item.id);
    return (
      <button
        key={item.id}
        type="button"
        className={cn(
          ITEM_CLASS,
          active && "bg-accent font-medium text-foreground",
        )}
        aria-pressed={active}
        title={`${item.short} · ${item.id}`}
        onClick={() => toggle(item.id)}
      >
        <span className="truncate">{item.short}</span>
        {item.count > 0 ? (
          <>
            <span className="ml-[3px] text-[11px] text-inherit tabular-nums">
              {item.count}
            </span>
            <span
              className="mt-1.5 ml-[3px] h-1 w-1 flex-none self-start rounded-full bg-destructive"
              aria-hidden
            />
          </>
        ) : null}
      </button>
    );
  };

  const body = (
    <div className="box-border max-h-[min(76vh,680px)] w-[min(1060px,calc(100vw-32px))] overflow-auto px-6 pt-4 pb-5">
      {recentItems.length > 0 ? (
        <div className="pb-4">
          <div className={SECTION_TITLE_CLASS}>
            {t("cloud.regionRecent", "最近访问")}
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-x-6 gap-y-2">
            {recentItems.map((item) => renderItem(item))}
          </div>
        </div>
      ) : null}

      <div className="pb-4">
        <div className={SECTION_TITLE_CLASS}>
          {t("cloud.regionAllAreas", "全部地区")}
        </div>
        <div className="[column-fill:balance] [column-gap:24px] [column-width:128px]">
          {groups.map((group) => (
            <div
              key={group.area || "_other"}
              className="mb-[18px] break-inside-avoid"
            >
              <div className="mb-3.5 text-xs font-normal text-muted-foreground">
                {group.label}
              </div>
              <div className="flex flex-col gap-1.5">
                {group.items.map((item) => renderItem(item))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {value.length > 0 ? (
        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border px-1.5 pt-2 pb-0.5">
          <span className="text-xs text-muted-foreground">
            {t("cloud.regionSelectedTotal", {
              count: value.length,
              defaultValue: "已选 {{count}} 个地域",
            })}
          </span>
          <button
            type="button"
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 text-xs text-primary hover:bg-accent"
            onClick={() => onChange([])}
          >
            {t("cloud.regionClear", "清空筛选")}
          </button>
        </div>
      ) : null}
    </div>
  );

  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      open={open && !disabled}
      onOpenChange={(next) => setOpen(disabled ? false : next)}
      content={body}
      arrow={false}
    >
      <button
        type="button"
        className={cn(
          TRIGGER_CLASS,
          disabled &&
            "cursor-not-allowed border-border bg-muted text-muted-foreground",
        )}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open && !disabled}
      >
        <span className="inline-flex min-w-0 items-baseline gap-0.5 font-medium">
          <span className="truncate">{triggerLabel}</span>
          {selected.length > 0 && selectedCount > 0 ? (
            <>
              <span className="text-xs text-inherit tabular-nums">
                {selectedCount}
              </span>
              <span
                className="mt-[3px] ml-0.5 h-1 w-1 flex-none self-start rounded-full bg-destructive"
                aria-hidden
              />
            </>
          ) : null}
        </span>
        {selected.length > 0 && restCount > 0 ? (
          <span className="flex-none text-[13px] whitespace-nowrap text-muted-foreground before:pr-1.5 before:text-[var(--border)] before:content-['|']">
            {t("cloud.regionOthers", {
              count: restCount,
              defaultValue: "其它地域({{count}})",
            })}
          </span>
        ) : null}
        <ChevronDown
          size={12}
          className={cn(
            "ml-auto flex-none text-muted-foreground transition-transform duration-150 ease-in-out",
            open && !disabled && "rotate-180",
          )}
        />
      </button>
    </Popover>
  );
}
