import SectionIcon from "./shared/SectionIcon";
import { useEffect, useId, useRef, type ReactNode } from "react";
import MemoryPortrait from "./MemoryPortrait";
import { ContactRound, ChevronDown, NotebookPen } from "lucide-react";
import { Button } from "@/ui";
import { useTranslation } from "react-i18next";
import {
  memoryDashboardApi as api,
  type AtomItem,
  type StatsCounts,
} from "../../../api/modules/memoryDashboard";
import { memoryOverviewStyles as styles } from "./memoryOverviewStyles";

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
  task?: AtomItem | null;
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
        <h2 id={headingId}>
          <SectionIcon icon={ContactRound} />
          {t("memory.summary.title", "用户画像")}
        </h2>
        {counts && (
          <span>
            {t(
              "memory.summary.scope",
              "{{topics}} 个主题 · {{episodes}} 段对话片段",
              {
                topics: counts.entities,
                episodes: counts.episodes,
              },
            )}
          </span>
        )}
        {onNavigate && (
          <Button
            size="small"
            className={styles.documentsButton}
            icon={<NotebookPen size={14} aria-hidden />}
            aria-haspopup="dialog"
            onClick={() => onNavigate("userFile")}
          >
            {t("memory.catalog.documents", "记忆文档")}
          </Button>
        )}
      </header>

      <MemoryPortrait
        items={items}
        task={task}
        loading={loading}
        onOpen={onOpen}
        onRetry={onRetry}
      />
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
      </footer>
      <div className={styles.digestDetails} id={detailsId} hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}
