import { useTranslation } from "react-i18next";
import styles from "./LibraryNav.module.less";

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
