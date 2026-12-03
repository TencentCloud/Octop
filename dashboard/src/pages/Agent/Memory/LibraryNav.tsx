import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./LibraryNav.module.less";

export type LibraryView =
  | "tree"
  | "treeManage"
  | "atoms"
  | "candidates"
  | "pending"
  | "needs_review"
  | "conflict"
  | "userFile"
  | "strong"
  | "conversations"
  | "raw"
  | "journal";

interface Props {
  view: LibraryView;
  pending?: number;
  onSelect: (view: LibraryView) => void;
}

export default function LibraryNav({ view, pending, onSelect }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const main = [
    { value: "tree", label: t("memory.tabs.library", "记忆树") },
    { value: "atoms", label: t("memory.workspace.all", "全部记忆") },
    { value: "candidates", label: t("memory.tabs.candidates", "记忆沉淀") },
    { value: "userFile", label: t("memory.catalog.documents", "记忆文档") },
  ] as const;
  const records = [
    {
      value: "conversations",
      label: t("memory.conversationHistory", "对话记录"),
    },
    { value: "raw", label: t("memory.library.viewRaw", "原始素材") },
    { value: "journal", label: t("memory.tabs.journal", "整理记录") },
  ] as const;
  const active =
    view === "treeManage"
      ? "tree"
      : view === "strong"
      ? "userFile"
      : ["pending", "needs_review", "conflict"].includes(view)
      ? "candidates"
      : view;
  const selectedRecord = records.find((item) => item.value === active);
  const sources = t("memory.libraryNav.records", "来源与记录");
  const title = t("memory.libraryNav.title", "记忆库导航");
  const countLabel = t("memory.libraryNav.pending", "{{count}} 条待处理草稿", {
    count: pending ?? 0,
  });
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target))
        setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  function select(value: LibraryView) {
    setOpen(false);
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
        <div
          className={styles.sources}
          ref={menu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
        >
          <button
            type="button"
            ref={trigger}
            aria-expanded={open}
            aria-controls={id}
            data-current={Boolean(selectedRecord)}
            aria-label={
              selectedRecord ? sources + " · " + selectedRecord.label : sources
            }
            onClick={() => setOpen(!open)}
          >
            {selectedRecord?.label ?? sources}
            <ChevronDown size={14} aria-hidden />
          </button>
          <div id={id} className={styles.choices} hidden={!open}>
            {records.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => {
                  select(value);
                  trigger.current?.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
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
          <optgroup label={sources}>
            {records.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
    </nav>
  );
}
