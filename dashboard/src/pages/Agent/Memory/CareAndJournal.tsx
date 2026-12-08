import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import EpisodesList from "./EpisodesList";
import ProactiveConfig from "./ProactiveConfig";
import styles from "./ProactiveConfig.module.less";

export default function CareAndJournal({
  agentId,
  anchor,
}: {
  agentId: string;
  anchor: string;
}) {
  const { t } = useTranslation();
  const care = useRef<HTMLElement>(null);
  const journal = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const section =
      anchor === "#episodes"
        ? journal.current
        : anchor === "#schedule"
        ? care.current
        : null;
    if (section) {
      section.focus({ preventScroll: true });
      section.scrollIntoView?.({ block: "nearest" });
    }
  }, [agentId, anchor]);
  return (
    <div className={styles.page}>
      <section
        ref={care}
        id="schedule"
        tabIndex={-1}
        aria-label={t("memory.tabs.proactive")}
      >
        <ProactiveConfig
          agentId={agentId}
          showSchedule={anchor === "#schedule"}
        />
      </section>
      <section aria-labelledby="episodes">
        <h3
          ref={journal}
          tabIndex={-1}
          id="episodes"
          className={styles.journalTitle}
        >
          {t("memory.tabs.episodes")}
        </h3>
        <EpisodesList agentId={agentId} />
      </section>
    </div>
  );
}
