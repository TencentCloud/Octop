// dashboard/src/pages/Experts/components/ExpertCard.tsx
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle } from "lucide-react";
import { cn } from "@octop/ui";
import { pickLocale } from "../../../utils/localizedText";
import { ExpertIcon, resolveExpertAvatarUrl } from "./iconForName";
import type { QuickPrompt } from "./welcomeManifest";
import { interactiveDivProps } from "@/utils/a11y";
import {
  AGENT_CARD2_DESC_CLASS,
  AGENT_CARD2_FOOTER_CLASS,
  AGENT_CARD2_HEADER_CENTERED_CLASS,
  AGENT_CARD2_HEADER_CLASS,
  AGENT_CARD2_ICON_CLASS,
  AGENT_CARD2_ICON_FILL_CLASS,
  AGENT_CARD2_NAME_CLASS,
  AGENT_CARD2_TITLE_BLOCK_CLASS,
  EXPERT_INSTALLED_LABEL_CLASS,
  EXPERT_TEMPLATE_CARD_CLASS,
} from "../expertStyles";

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
  const accent = expert.color || "var(--primary)";
  const portraitUrl = resolveExpertAvatarUrl(expert.icon_url);
  const hasPortrait = Boolean(portraitUrl);

  return (
    <div
      className={EXPERT_TEMPLATE_CARD_CLASS}
      {...interactiveDivProps(() => onCreate(expert))}
      style={
        {
          "--expert-accent": accent,
        } as React.CSSProperties
      }
    >
      <div
        className={cn(
          AGENT_CARD2_HEADER_CLASS,
          !sceneName && AGENT_CARD2_HEADER_CENTERED_CLASS,
        )}
      >
        <div className={AGENT_CARD2_ICON_CLASS} style={{ color: accent }}>
          <ExpertIcon
            iconUrl={portraitUrl}
            iconName={expert.icon_name}
            size={hasPortrait ? 44 : 26}
            className={hasPortrait ? AGENT_CARD2_ICON_FILL_CLASS : undefined}
          />
        </div>
        <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
          <div className={AGENT_CARD2_NAME_CLASS}>{label}</div>
          {sceneName ? (
            <span className="mt-1 inline-flex max-w-full items-center truncate rounded-full bg-[color-mix(in_srgb,var(--expert-accent,var(--primary))_14%,transparent)] px-1.5 py-0 text-[11px] leading-[18px] font-medium text-[var(--expert-accent,var(--primary))]">
              {sceneName}
            </span>
          ) : null}
        </div>
      </div>

      <div className={AGENT_CARD2_DESC_CLASS}>{desc || "\u00a0"}</div>

      <div className={AGENT_CARD2_FOOTER_CLASS}>
        <div className="min-w-0 text-xs text-muted-foreground transition-colors duration-200 group-hover/template:text-[var(--expert-accent,var(--primary))]">
          {t("experts.createFromTemplate")}
        </div>
        {isInstalled ? (
          <div className={EXPERT_INSTALLED_LABEL_CLASS}>
            <CheckCircle size={12} />
            {t("experts.installedBadge")}
          </div>
        ) : null}
      </div>
    </div>
  );
});
