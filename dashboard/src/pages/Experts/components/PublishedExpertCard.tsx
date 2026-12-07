import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "antd";
import { Download, Zap } from "lucide-react";
import cx from "classnames";
import { ExpertIcon } from "./iconForName";
import type { PublishedExpert } from "../../../api/modules/publishedExperts";
import { interactiveDivProps } from "@/utils/a11y";
import styles from "../index.module.less";

interface PublishedExpertCardProps {
  expert: PublishedExpert;
  onInstall: (expert: PublishedExpert) => void;
}

export const PublishedExpertCard = memo(function PublishedExpertCard({
  expert,
  onInstall,
}: PublishedExpertCardProps) {
  const { t } = useTranslation();
  const accent = expert.color || "var(--fn-color-brand)";

  return (
    <div
      className={styles.expertTemplateCard}
      {...interactiveDivProps(() => onInstall(expert))}
      style={{ "--expert-accent": accent } as React.CSSProperties}
    >
      <div
        className={cx(styles.agentCard2Header, styles.agentCard2HeaderCentered)}
      >
        <div className={styles.agentCard2Icon} style={{ color: accent }}>
          <ExpertIcon
            iconUrl={expert.icon_url}
            iconName={expert.icon_name}
            size={expert.icon_url ? 44 : 26}
            className={expert.icon_url ? styles.agentCard2IconFill : undefined}
          />
        </div>
        <div className={styles.agentCard2TitleBlock}>
          <div className={styles.marketCardTitleRow}>
            <div className={styles.agentCard2Name}>{expert.name}</div>
            {expert.creator_username ? (
              <span className={styles.marketMeta}>
                {t("experts.published.by", { name: expert.creator_username })}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className={styles.agentCard2Desc}>
        {expert.description || "\u00a0"}
      </div>
      <div className={styles.agentCard2Footer}>
        <div className={styles.agentCard2Chips}>
          <span className={styles.marketMeta}>
            <Zap size={13} />
            {t("experts.marketSkillCount", { count: expert.skill_count ?? 0 })}
          </span>
        </div>
        <Button
          size="small"
          type="primary"
          icon={<Download size={14} />}
          className={styles.marketCreateBtn}
          onClick={(event) => {
            event.stopPropagation();
            onInstall(expert);
          }}
        >
          {t("experts.createFromMarket")}
        </Button>
      </div>
    </div>
  );
});
