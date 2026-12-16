import { useTranslation } from "react-i18next";
import { Dropdown } from "@/ui";
import type { MenuProps } from "@/ui";
import { ArrowUpDown } from "lucide-react";
import type { ExpertSortMode } from "../utils/pinnedExpertsPrefs";

const SORT_LABELS: Record<ExpertSortMode, { key: string; fallback: string }> = {
  recent: { key: "chat.expertSortRecent", fallback: "最近对话" },
  newest: { key: "chat.expertSortNewest", fallback: "最近创建" },
  oldest: { key: "chat.expertSortOldest", fallback: "最早创建" },
};

const SORT_ORDER: readonly ExpertSortMode[] = ["recent", "newest", "oldest"];

/** Sidebar control for expert order. Pins stay above every mode. */
export default function ExpertSortMenu({
  mode,
  onChange,
}: {
  mode: ExpertSortMode;
  onChange: (mode: ExpertSortMode) => void;
}) {
  const { t } = useTranslation();
  const labelFor = (value: ExpertSortMode) => {
    const meta = SORT_LABELS[value];
    return t(meta.key, meta.fallback);
  };
  const items: NonNullable<MenuProps["items"]> = SORT_ORDER.map((value) => ({
    key: value,
    label: labelFor(value),
    onClick: () => onChange(value),
  }));
  const current = labelFor(mode);
  return (
    <Dropdown
      menu={{ items, selectedKeys: [mode] }}
      trigger={["click"]}
      placement="bottomRight"
    >
      <button
        type="button"
        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-border bg-card p-0 text-muted-foreground shadow-[var(--shadow-surface)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--chip)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--focus-accent)] focus-visible:outline-offset-[1px]"
        aria-label={t("chat.expertSortLabel", "排序：{{mode}}", {
          mode: current,
        })}
        title={current}
      >
        <ArrowUpDown size={14} strokeWidth={2} aria-hidden />
      </button>
    </Dropdown>
  );
}
