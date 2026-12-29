import { Popconfirm } from "@octop/ui";
import { FileCode2, Info, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SkillPackageSkill } from "@/api/types/skillPackage";
import {
  OctopCard,
  OctopCardChip,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "@/components/OctopCard";
import { PackageIcon } from "@/components/PackageIcon";
import { SHRINK_CARD_CLASS } from "../Agent/Skills/skillStyles";

interface PackageSkillCardProps {
  skill: SkillPackageSkill;
  canMutate: boolean;
  onClick: () => void;
  onDelete?: () => void;
}

const DEFAULT_COLOR = "var(--primary)";

export function PackageSkillCard({
  skill,
  canMutate,
  onClick,
  onDelete,
}: PackageSkillCardProps) {
  const { t } = useTranslation();
  const iconUrl = skill.icon_url || undefined;
  const emoji = skill.emoji;
  const displayName = skill.name;
  const displayDesc = skill.description || t("skills.noDescription");

  return (
    <OctopCard
      className={SHRINK_CARD_CLASS}
      clickable
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
    >
      <OctopCardHeader>
        <OctopCardIcon
          style={{
            color: DEFAULT_COLOR,
            backgroundColor: "transparent",
          }}
        >
          {iconUrl ? (
            <PackageIcon
              iconUrl={iconUrl}
              size={44}
              imageClassName="block size-full rounded-[inherit] object-cover"
            />
          ) : emoji ? (
            <span style={{ fontSize: 26, lineHeight: 1 }}>{emoji}</span>
          ) : (
            <FileCode2 size={26} strokeWidth={2} />
          )}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{displayName}</OctopCardName>
          </OctopCardNameRow>
          <OctopCardId
            value={skill.slug}
            label={t("skills.idLabel")}
            copyTitle={t("skills.copyId")}
          />
        </OctopCardTitleBlock>
      </OctopCardHeader>

      <OctopCardDesc title={displayDesc}>{displayDesc}</OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          <OctopCardChip
            onClick={(e) => {
              e.stopPropagation();
              onClick();
            }}
          >
            <Info size={12} />
            {t("common.viewDetail")}
          </OctopCardChip>
        </OctopCardFooterStart>
        {canMutate && onDelete ? (
          <OctopCardFooterRight>
            <Popconfirm
              title={t("skillPackages.deleteSkillConfirm")}
              okText={t("common.delete")}
              cancelText={t("common.cancel")}
              okButtonProps={{ danger: true }}
              onConfirm={onDelete}
            >
              <OctopCardIconBtn
                danger
                onClick={(e) => e.stopPropagation()}
                aria-label={t("common.delete")}
              >
                <Trash2 size={14} />
              </OctopCardIconBtn>
            </Popconfirm>
          </OctopCardFooterRight>
        ) : null}
      </OctopCardFooter>
    </OctopCard>
  );
}
