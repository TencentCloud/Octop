// dashboard/src/pages/Experts/components/ExpertCard.tsx
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle } from "lucide-react";
import cx from "classnames";
import { pickLocale } from "../../../utils/localizedText";
import { ExpertIcon, resolveExpertAvatarUrl } from "./iconForName";
import type { QuickPrompt } from "./welcomeManifest";
import { interactiveDivProps } from "@/utils/a11y";
import styles from "../index.module.less";

export interface ExpertSummary {
  id: string;
  label: { zh?: string; en?: string };
  description: { zh?: string; en?: string };
  welcome_message?: { zh?: string; en?: string };
  quick_prompts?: QuickPrompt[];
  icon_name?: string | null;
  icon_url?: string | null;
  color?: string | null;
  scene?: string | null;
  files?: string[];
  task_examples?: { zh?: string[]; en?: string[] } | null;
}

interface ExpertCardProps {
  expert: ExpertSummary;
  lang: "zh" | "en";
  isInstalled: boolean;
  onCreate: (expert: ExpertSummary) => void;
}

export const ExpertCard = memo(function ExpertCard({
  expert,
  lang,
  isInstalled,
  onCreate,
}: ExpertCardProps) {
  const { t } = useTranslation();
  const label = pickLocale(expert.label, lang) || expert.id;
  const desc = pickLocale(expert.description, lang);
  const scene = (expert.scene || "").trim();
  const sceneName = scene
    ? t(`experts.scenes.${scene}`, { defaultValue: scene })
    : "";
  const accent = expert.color || "var(--fn-color-brand)";
  const portraitUrl = resolveExpertAvatarUrl(expert.icon_url);
  const hasPortrait = Boolean(portraitUrl);

  return (
    <div
      className={styles.expertTemplateCard}
      {...interactiveDivProps(() => onCreate(expert))}
      style={
        {
          "--expert-accent": accent,
        } as React.CSSProperties
      }
    >
      <div
        className={cx(
          styles.agentCard2Header,
          !sceneName && styles.agentCard2HeaderCentered,
        )}
      >
        <div className={styles.agentCard2Icon} style={{ color: accent }}>
          <ExpertIcon
            iconUrl={portraitUrl}
            iconName={expert.icon_name}
            size={hasPortrait ? 44 : 26}
            className={hasPortrait ? styles.agentCard2IconFill : undefined}
          />
        </div>
        <div className={styles.agentCard2TitleBlock}>
          <div className={styles.agentCard2Name}>{label}</div>
          {sceneName ? (
            <span className={styles.expertSceneBadge}>{sceneName}</span>
          ) : null}
        </div>
      </div>

      <div className={styles.agentCard2Desc}>{desc || "\u00a0"}</div>

      <div className={styles.agentCard2Footer}>
        <div className={styles.expertCardHint}>
          {t("experts.createFromTemplate")}
        </div>
        {isInstalled ? (
          <div className={styles.expertInstalledLabel}>
            <CheckCircle size={12} />
            {t("experts.installedBadge")}
          </div>
        ) : null}
      </div>
    </div>
  );
});
