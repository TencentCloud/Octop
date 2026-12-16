import { useTranslation } from "react-i18next";
const styles = {
  catalog: "mb-4 min-w-0 text-[var(--mem-ink)] @max-[551px]/memory:mb-3",
  bar: "flex items-stretch gap-[5px] border-b border-[var(--mem-line)] @max-[551px]/memory:hidden [&_button]:inline-flex [&_button]:min-h-[39px] [&_button]:cursor-pointer [&_button]:appearance-none [&_button]:items-center [&_button]:justify-center [&_button]:gap-[5px] [&_button]:whitespace-nowrap [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-3 [&_button]:py-2 [&_button]:font-[inherit] [&_button]:text-sm [&_button]:text-[var(--mem-muted)] [&_button:hover]:bg-[var(--fn-bg-hover)] [&_button:hover]:text-[var(--mem-accent)] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-[var(--mem-accent)] [&>button[aria-pressed=true]]:font-semibold [&>button[aria-pressed=true]]:text-[var(--mem-accent)] [&>button[aria-pressed=true]]:shadow-[inset_0_-2px_var(--mem-brand)]",
  count:
    "rounded-lg bg-[var(--mem-wash)] px-[5px] py-px text-[11px] tabular-nums text-[var(--mem-accent)]",
  compact:
    "hidden @max-[551px]/memory:flex @max-[551px]/memory:items-center @max-[551px]/memory:gap-2.5 @max-[551px]/memory:border-b @max-[551px]/memory:border-[var(--mem-line)] @max-[551px]/memory:pb-2.5 [&>span]:whitespace-nowrap [&>span]:text-[13px] [&>span]:text-[var(--mem-muted)] [&_select]:min-h-[38px] [&_select]:min-w-0 [&_select]:flex-1 [&_select]:rounded-md [&_select]:border [&_select]:border-[var(--mem-line)] [&_select]:bg-[var(--mem-sheet)] [&_select]:px-2 [&_select]:py-[5px] [&_select]:font-[inherit] [&_select]:text-[var(--mem-ink)]",
};

export type LibraryView =
  | "tree"
  | "episodes"
  | "treeManage"
  | "candidates"
  | "pending"
  | "needs_review"
  | "conflict"
  | "userFile"
  | "strong";

interface Props {
  view: LibraryView;
  pending?: number;
  onSelect: (view: LibraryView) => void;
}

export default function LibraryNav({ view, pending, onSelect }: Props) {
  const { t } = useTranslation();
  const main = [
    { value: "tree", label: t("memory.tabs.library", "记忆树") },
    { value: "candidates", label: t("memory.tabs.candidates", "记忆沉淀") },
    { value: "userFile", label: t("memory.catalog.documents", "记忆文档") },
    { value: "episodes", label: t("memory.tabs.episodes", "情绪日记") },
  ] as const;
  const active =
    view === "treeManage"
      ? "tree"
      : view === "strong"
      ? "userFile"
      : ["pending", "needs_review", "conflict"].includes(view)
      ? "candidates"
      : view;
  const title = t("memory.libraryNav.title", "记忆树导航");
  const countLabel = t("memory.libraryNav.pending", "{{count}} 条待处理草稿", {
    count: pending ?? 0,
  });
  function select(value: LibraryView) {
    // Reselecting the document section keeps the currently open file.
    if (value === "userFile" && view === "strong") return;
    onSelect(value);
  }
  return (
    <nav className={styles.catalog} aria-label={title}>
      <div className={styles.bar}>
        {main.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={active === value}
            onClick={() => select(value)}
          >
            {label}
            {value === "candidates" && pending !== undefined && pending > 0 && (
              <span
                className={styles.count}
                aria-label={countLabel}
                title={countLabel}
              >
                {pending > 99 ? "99+" : pending}
              </span>
            )}
          </button>
        ))}
      </div>
      <label className={styles.compact}>
        <span>{t("memory.catalog.choose", "库内栏目")}</span>
        <select
          value={active}
          onChange={(event) => select(event.target.value as LibraryView)}
        >
          {main.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
              {value === "candidates" && pending ? " · " + countLabel : ""}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}
