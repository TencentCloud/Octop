import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal, Tooltip, cn } from "@octop/ui";
import { message } from "@/utils/message";
import { CheckCircle, Download, Trash2, Zap } from "lucide-react";
import { ExpertIcon } from "@/components/iconForName";
import {
  publishedExpertsApi,
  type PublishedExpert,
} from "@/api/modules/publishedExperts";
import { apiErrorMessage } from "@/utils/apiError";
import { useCurrentUser } from "@/hooks/useCurrentUser";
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
  AGENT_CARD2_TITLE_BLOCK_CLASS,
  EXPERT_INSTALLED_LABEL_CLASS,
  EXPERT_TEMPLATE_CARD_CLASS,
  MARKET_CREATE_BTN_CLASS,
  MARKET_META_CLASS,
} from "../expertStyles";

interface PublishedExpertCardProps {
  expert: PublishedExpert;
  installed?: boolean;
  onInstall: (expert: PublishedExpert) => void;
  onDeleted?: () => void;
}

export const PublishedExpertCard = memo(function PublishedExpertCard({
  expert,
  installed = false,
  onInstall,
  onDeleted,
}: PublishedExpertCardProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const accent = expert.color || "var(--primary)";
  const canDelete = Boolean(
    onDeleted &&
    user &&
    (String(user.id) === String(expert.created_by) || user.role === "admin"),
  );

  const handleDelete = (event: React.MouseEvent) => {
    event.stopPropagation();
    Modal.confirm({
      title: t("experts.published.unpublishConfirm"),
      okText: t("experts.published.unpublish"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        try {
          await publishedExpertsApi.unpublish(expert.id);
          message.success(t("experts.published.unpublishSuccess"));
          onDeleted?.();
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.published.unpublishFailed"), t),
          );
        }
      },
    });
  };

  return (
    <div
      className={EXPERT_TEMPLATE_CARD_CLASS}
      {...interactiveDivProps(() => onInstall(expert))}
      style={{ "--expert-accent": accent } as React.CSSProperties}
    >
      <div
        className={cn(
          AGENT_CARD2_HEADER_CLASS,
          AGENT_CARD2_HEADER_CENTERED_CLASS,
        )}
      >
        <div className={AGENT_CARD2_ICON_CLASS} style={{ color: accent }}>
          <ExpertIcon
            iconUrl={expert.icon_url}
            iconName={expert.icon_name}
            size={expert.icon_url ? 44 : 26}
            className={
              expert.icon_url ? AGENT_CARD2_ICON_FILL_CLASS : undefined
            }
          />
        </div>
        <div className={AGENT_CARD2_TITLE_BLOCK_CLASS}>
          <div className="flex min-w-0 items-center gap-2">
            <div className={cn(AGENT_CARD2_NAME_CLASS, "flex-initial")}>
              {expert.name}
            </div>
            {installed ? (
              <div className={cn(EXPERT_INSTALLED_LABEL_CLASS, "shrink-0")}>
                <CheckCircle size={12} />
                {t("experts.installedBadge")}
              </div>
            ) : null}
            {expert.creator_username ? (
              <span className={MARKET_META_CLASS}>
                {t("experts.published.by", { name: expert.creator_username })}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className={AGENT_CARD2_DESC_CLASS}>
        {expert.description || "\u00a0"}
      </div>
      <div className={AGENT_CARD2_FOOTER_CLASS}>
        <div className={AGENT_CARD2_CHIPS_CLASS}>
          <span className={MARKET_META_CLASS}>
            <Zap size={13} />
            {t("experts.marketSkillCount", { count: expert.skill_count ?? 0 })}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {canDelete ? (
            <Tooltip title={t("experts.published.unpublish")}>
              <Button
                size="small"
                type="text"
                danger
                icon={<Trash2 size={14} />}
                aria-label={t("experts.published.unpublish")}
                onClick={handleDelete}
              />
            </Tooltip>
          ) : null}
          <Button
            size="small"
            type="default"
            icon={<Download size={14} />}
            className={MARKET_CREATE_BTN_CLASS}
            onClick={(event) => {
              event.stopPropagation();
              onInstall(expert);
            }}
          >
            {installed
              ? t("experts.createAgainFromMarket")
              : t("experts.createFromMarket")}
          </Button>
        </div>
      </div>
    </div>
  );
});
