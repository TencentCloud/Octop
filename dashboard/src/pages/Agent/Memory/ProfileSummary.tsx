import { useEffect, useId, useRef, type ReactNode } from "react";
import { Skeleton } from "antd";
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Fingerprint,
  NotebookPen,
  Pin,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  memoryDashboardApi as api,
  type AtomItem,
  type StatsCounts,
} from "../../../api/modules/memoryDashboard";
import styles from "./Overview.module.less";

export type ProfilePage = "userFile" | "strong";
export type Judgment = "needs_review" | "conflict";

export async function readUserPreferences(
  agentId: string,
): Promise<AtomItem[]> {
  const users = await api.listEntities(agentId, {
    entity_type: "User",
    limit: 2,
  });
  const owner = users.items[0];
  if (users.total !== 1 || owner?.entity_type !== "User") return [];

  const preferences = await api.listAtoms(agentId, {
    entity_id: owner.id,
    candidate_type: "Preference",
    include_deprecated: false,
    order_by: "importance",
    order: "desc",
    limit: 20,
  });
  const seen = new Set<string>();
  return preferences.items
    .filter((atom) => {
      const text = atom.assertion.trim();
      if (
        !text ||
        seen.has(text) ||
        atom.entity_id !== owner.id ||
        atom.kind !== "Preference" ||
        atom.deprecated_at ||
        atom.confidence === "low" ||
        !(
          atom.verbatim_quote?.trim() ||
          atom.raw_event_ids?.length ||
          atom.candidate_id
        )
      )
        return false;
      seen.add(text);
      return true;
    })
    .slice(0, 2);
}

interface Props {
  recent: ReactNode;
  counts: StatsCounts | null;
  expanded: boolean;
  onToggle: (expanded: boolean) => void;
  children?: ReactNode;
  items: AtomItem[] | null;
  task?: AtomItem;
  loading: boolean;
  onOpen: (atom: AtomItem) => void;
  onNavigate?: (page: ProfilePage) => void;
  onRetry: () => void;
}

export default function ProfileSummary({
  items,
  task,
  loading,
  onOpen,
  onNavigate,
  onRetry,
  expanded,
  onToggle,
  children,
  recent,
  counts,
}: Props) {
  const { t } = useTranslation();
  const detailsId = useId();
  const headingId = useId();
  const section = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (
      expanded &&
      toggle.current &&
      document.activeElement !== toggle.current
    ) {
      toggle.current.focus({ preventScroll: true });
      section.current?.scrollIntoView({ block: "start" });
    }
  }, [expanded]);

  return (
    <section
      ref={section}
      id="profile"
      className={styles.memoryDigest}
      aria-labelledby={headingId}
    >
      <header className={styles.digestHeading}>
        <h2 id={headingId}>{t("memory.summary.digestTitle", "记忆摘要")}</h2>
        {counts && (
          <span>
            {t(
              "memory.summary.scope",
              "{{topics}} 个主题 · {{episodes}} 段对话片段",
              { topics: counts.entities, episodes: counts.episodes },
            )}
          </span>
        )}
      </header>

      <div className={styles.digestRow} data-section="profile">
        <h3>
          <Fingerprint size={17} aria-hidden />
          {t("memory.summary.title", "用户画像")}
        </h3>
        <div>
          {loading ? (
            <Skeleton active title={false} paragraph={{ rows: 1 }} />
          ) : items === null ? (
            <p>
              {t("memory.summary.failed", "暂时无法读取用户画像。")}{" "}
              <button
                type="button"
                className={styles.moreLink}
                onClick={onRetry}
              >
                {t("memory.digest.retry", "重试")}
              </button>
            </p>
          ) : items.length ? (
            <ul
              aria-label={t("memory.summary.prefs", "当前专家记下的个人偏好")}
            >
              {items.map((atom) => (
                <li key={atom.id}>
                  <button
                    type="button"
                    className={styles.digestStatement}
                    onClick={() => onOpen(atom)}
                  >
                    <span>{atom.assertion}</span>
                    <ChevronRight size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("memory.summary.empty", "还没有可明确归到你名下的偏好。")}</p>
          )}
        </div>
      </div>
      {task && (
        <div className={styles.digestRow}>
          <h3>
            <ClipboardList size={17} aria-hidden />
            {t("memory.summary.currentTask", "近期任务")}
          </h3>
          <button
            type="button"
            className={styles.digestStatement}
            onClick={() => onOpen(task)}
          >
            <span>{task.assertion}</span>
            <ChevronRight size={14} aria-hidden />
          </button>
        </div>
      )}
      {recent}
      <footer className={styles.digestFooter}>
        <button
          ref={toggle}
          className={styles.digestToggle}
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => onToggle(!expanded)}
        >
          {expanded
            ? t("memory.summary.collapse", "收起画像")
            : t("memory.summary.expand", "展开完整画像")}
          <ChevronDown size={14} aria-hidden />
        </button>
        {onNavigate && (
          <div>
            <button type="button" onClick={() => onNavigate("userFile")}>
              <NotebookPen size={14} aria-hidden />
              {t("memory.summary.file", "编辑用户档案")}
            </button>
            <button type="button" onClick={() => onNavigate("strong")}>
              <Pin size={14} aria-hidden />
              {t("memory.summary.strong", "编辑强记忆")}
            </button>
          </div>
        )}
      </footer>
      <div className={styles.digestDetails} id={detailsId} hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}
