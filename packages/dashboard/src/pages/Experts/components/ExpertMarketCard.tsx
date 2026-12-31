import type { CSSProperties } from "react";
import { Button, Tooltip, cn } from "@octop/ui";
import { Bookmark, CheckCircle, Zap } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type {
  ExpertMarketQuickPrompt,
  MarketExpert,
} from "@/api/modules/expertMarket";
import { pickLocale } from "@/utils/localizedText";
import { ExpertIcon } from "@/components/iconForName";
import { interactiveDivProps } from "@/utils/a11y";
import {
  AGENT_CARD2_CHIPS_CLASS,
  AGENT_CARD2_DESC_CLASS,
  AGENT_CARD2_FOOTER_CLASS,
  AGENT_CARD2_HEADER_CENTERED_CLASS,
  AGENT_CARD2_HEADER_CLASS,
  AGENT_CARD2_ICON_CLASS,
  AGENT_CARD2_ICON_FILL_CLASS,
  AGENT_CARD2_NAME_CLASS,
  AGENT_CARD2_NAME_ROW_CLASS,
  AGENT_CARD2_TITLE_BLOCK_CLASS,
  EXPERT_INSTALLED_LABEL_CLASS,
  EXPERT_TEMPLATE_CARD_CLASS,
  MARKET_CREATE_BTN_CLASS,
  MARKET_META_CLASS,
} from "../expertStyles";

export function marketDescOf(expert: MarketExpert, lang: "zh" | "en"): string {
  return pickLocale(expert.description, lang) || "";
}

export function marketLabelOf(expert: MarketExpert, lang: "zh" | "en"): string {
  return pickLocale(expert.label, lang) || expert.slug;
}

export function marketSceneLabel(scene: string, t: TFunction): string {
  if (!scene) return t("experts.sceneAll", "全部");
  return t(`experts.scenes.${scene}`, { defaultValue: scene });
}

export function marketPromptText(
  prompt: ExpertMarketQuickPrompt,
  lang: "zh" | "en",
  field: "title" | "description",
): string {
  return pickLocale(prompt[field], lang) || "";
}

export function marketTaskExampleTexts(
  expert: MarketExpert,
  lang: "zh" | "en",
): string[] {
  const raw = expert.task_examples;
  if (!raw) return [];
  const primary = lang === "zh" ? raw.zh : raw.en;
  const fallback = lang === "zh" ? raw.en : raw.zh;
  const picked = primary?.length ? primary : fallback;
  return (picked ?? []).map((item) => item.trim()).filter(Boolean);
}

export function ExpertMarketCard({
  expert,
  lang,
  installed,
  onOpenDetail,
  onOpenCreate,
}: {
  expert: MarketExpert;
  lang: "zh" | "en";
  installed: boolean;
  onOpenDetail: (expert: MarketExpert) => void;
  onOpenCreate: (expert: MarketExpert) => void;
}) {
  const { t } = useTranslation();
  const label = marketLabelOf(expert, lang);
  const desc = marketDescOf(expert, lang);
  const accent = expert.color || "#6366f1";
  const featured = expert.featured === true;

  return (
    <div
      className={EXPERT_TEMPLATE_CARD_CLASS}
      {...interactiveDivProps(() => onOpenDetail(expert))}
      style={
        {
          "--expert-accent": accent,
        } as CSSProperties
      }
    >
      {featured ? (
        <Tooltip title={t("experts.featuredHint")}>
          <span
            className="absolute top-2.5 right-3.5 z-1 inline-flex cursor-default leading-none text-(--expert-accent,var(--primary))"
            aria-label={t("experts.sceneFeatured", "精选")}
          >
            <Bookmark
              size={16}
              fill="currentColor"
              strokeWidth={1.75}
              aria-hidden
            />
          </span>
        </Tooltip>
      ) : null}
      <div
        className={cn(
          AGENT_CARD2_HEADER_CLASS,
          AGENT_CARD2_HEADER_CENTERED_CLASS,
          featured && "pr-9",
        )}
      >
        <div className={AGENT_CARD2_ICON_CLASS} style={{ color: accent }}>
          <ExpertIcon
            iconUrl={expert.icon_url}
            iconName={expert.icon_name || "zap"}
            size={expert.icon_url ? 44 : 26}
            className={
              expert.icon_url ? AGENT_CARD2_ICON_FILL_CLASS : undefined
            }
          />
        </div>
        <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
          <div className={AGENT_CARD2_NAME_ROW_CLASS}>
            <div className={AGENT_CARD2_NAME_CLASS}>{label}</div>
          </div>
        </div>
      </div>
      <div className={AGENT_CARD2_DESC_CLASS}>
        {desc || t("experts.noMarketDescription")}
      </div>
      <div className={AGENT_CARD2_FOOTER_CLASS}>
        <div className={AGENT_CARD2_CHIPS_CLASS}>
          <span className={MARKET_META_CLASS}>
            <Zap size={13} />
            {t("experts.marketSkillCount", {
              count: expert.skill_count ?? expert.skill_slugs?.length ?? 0,
            })}
          </span>
          {installed ? (
            <div className={EXPERT_INSTALLED_LABEL_CLASS}>
              <CheckCircle size={12} />
              {t("experts.installedBadge")}
            </div>
          ) : null}
        </div>
        <Button
          size="small"
          type="default"
          className={MARKET_CREATE_BTN_CLASS}
          onClick={(e) => {
            e.stopPropagation();
            onOpenCreate(expert);
          }}
        >
          {installed
            ? t("experts.createAgainFromMarket")
            : t("experts.createFromMarket")}
        </Button>
      </div>
    </div>
  );
}
