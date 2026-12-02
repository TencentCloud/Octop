import { Checkbox } from "antd";
import {
  Archive,
  Code2,
  FileSpreadsheet,
  FileText,
  Image,
  Info,
  Presentation,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  OctopCard,
  OctopCardChip,
  OctopCardDesc,
  OctopCardEnabled,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardOutlineBtn,
  OctopCardTitleBlock,
} from "../../../../components/OctopCard";
import {
  resolveBuiltinSkillIcon,
  resolveFigurativeSkillIcon,
} from "../builtinSkillIcon";
import type { SkillSpec } from "../useSkills";
import { useSkillDisplayName } from "../skillDisplayNames";
import styles from "../index.module.less";

interface SkillCardProps {
  skill: SkillSpec;
  isHover: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onToggleEnabled: (e: React.MouseEvent) => void;
  onDelete?: (e?: React.MouseEvent) => void;
  selected?: boolean;
  onToggleSelected?: () => void;
  /** When false, hide the enable/disable action (e.g. package not mounted). */
  showEnableToggle?: boolean;
}

const DEFAULT_COLOR = "#8B5CF6";
const FILE_ICON_SIZE = 16;

const getFileIcon = (filePath: string) => {
  const extension = filePath.split(".").pop()?.toLowerCase() || "";
  switch (extension) {
    case "txt":
    case "md":
    case "markdown":
      return (
        <FileText
          size={FILE_ICON_SIZE}
          color="var(--fn-color-info)"
          strokeWidth={2}
        />
      );
    case "zip":
    case "rar":
    case "7z":
    case "tar":
    case "gz":
      return (
        <Archive
          size={FILE_ICON_SIZE}
          color="var(--fn-color-file-zip)"
          strokeWidth={2}
        />
      );
    case "pdf":
      return (
        <FileText
          size={FILE_ICON_SIZE}
          color="var(--fn-color-danger)"
          strokeWidth={2}
        />
      );
    case "doc":
    case "docx":
      return (
        <FileText
          size={FILE_ICON_SIZE}
          color="var(--fn-color-file-word)"
          strokeWidth={2}
        />
      );
    case "xls":
    case "xlsx":
      return (
        <FileSpreadsheet
          size={FILE_ICON_SIZE}
          color="var(--fn-color-success)"
          strokeWidth={2}
        />
      );
    case "ppt":
    case "pptx":
      return (
        <Presentation
          size={FILE_ICON_SIZE}
          color="var(--fn-color-file-ppt)"
          strokeWidth={2}
        />
      );
    case "jpg":
    case "jpeg":
    case "png":
    case "gif":
    case "svg":
    case "webp":
      return (
        <Image
          size={FILE_ICON_SIZE}
          color="var(--fn-color-file-image)"
          strokeWidth={2}
        />
      );
    case "py":
    case "js":
    case "ts":
    case "jsx":
    case "tsx":
    case "java":
    case "cpp":
    case "c":
    case "go":
    case "rs":
    case "rb":
    case "php":
      return (
        <Code2
          size={FILE_ICON_SIZE}
          color="var(--fn-color-success)"
          strokeWidth={2}
        />
      );
    default:
      return (
        <FileText
          size={FILE_ICON_SIZE}
          color="var(--fn-color-info)"
          strokeWidth={2}
        />
      );
  }
};

const CustomizedSkillIcon = () => (
  <svg width="0" height="0" style={{ position: "absolute" }}>
    <defs>
      <linearGradient
        id="customSkillGradient"
        x1="0%"
        y1="0%"
        x2="100%"
        y2="100%"
      >
        <stop offset="0%" stopColor="#8B5CF6" />
        <stop offset="100%" stopColor="#F59E0B" />
      </linearGradient>
    </defs>
  </svg>
);

const renderSkillIcon = (skill: SkillSpec) => {
  if (skill.emoji) {
    return <span style={{ fontSize: 22, lineHeight: 1 }}>{skill.emoji}</span>;
  }
  if (skill.kind === "workspace") {
    return (
      <>
        <CustomizedSkillIcon />
        <Sparkles size={22} style={{ stroke: "url(#customSkillGradient)" }} />
      </>
    );
  }
  return getFileIcon(skill.slug);
};

export function SkillCard({
  skill,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onToggleEnabled,
  onDelete,
  selected = false,
  onToggleSelected,
  showEnableToggle = true,
}: SkillCardProps) {
  const { t } = useTranslation();
  const skillDisplayName = useSkillDisplayName();
  const isBuiltin = skill.kind === "builtin";
  const isCustomized = skill.kind === "workspace";
  const displayName = skillDisplayName(skill);
  const tileLabel = [skill.name, skill.displayName, displayName]
    .filter(Boolean)
    .join(" ");
  const tileVisual = isBuiltin
    ? resolveBuiltinSkillIcon(skill.slug, skill.emoji, 42, tileLabel)
    : resolveFigurativeSkillIcon(skill.slug, skill.emoji, tileLabel, 42);
  const iconColor = tileVisual?.color ?? DEFAULT_COLOR;
  const iconBg = `${iconColor}18`;
  const displayDesc = skill.description;
  const hubIcon = skill.iconUrl;

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!skill.enabled && onDelete) {
      onDelete(e);
    }
  };

  return (
    <OctopCard
      clickable
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
    >
      <OctopCardHeader>
        {onToggleSelected ? (
          <Checkbox
            className={styles.cardSelect}
            checked={selected}
            onClick={(event) => event.stopPropagation()}
            onChange={() => onToggleSelected()}
          />
        ) : null}
        <OctopCardIcon
          style={{
            color: iconColor,
            backgroundColor:
              hubIcon || tileVisual?.image ? "transparent" : iconBg,
          }}
        >
          {hubIcon ? (
            <img
              src={hubIcon}
              alt=""
              style={{
                width: 42,
                height: 42,
                borderRadius: 6,
                objectFit: "cover",
              }}
            />
          ) : tileVisual ? (
            tileVisual.node
          ) : (
            renderSkillIcon(skill)
          )}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{displayName}</OctopCardName>
            {isBuiltin ? (
              <OctopCardFlag>{t("skills.kindBuiltin")}</OctopCardFlag>
            ) : null}
          </OctopCardNameRow>
          <OctopCardId
            value={skill.slug}
            label={t("skills.idLabel")}
            copyTitle={t("skills.copyId")}
          />
        </OctopCardTitleBlock>
      </OctopCardHeader>

      <OctopCardDesc title={displayDesc || undefined}>
        {displayDesc || t("skills.noDescription")}
      </OctopCardDesc>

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
          {skill.enabled ? <OctopCardEnabled /> : null}
        </OctopCardFooterStart>

        {(isCustomized && onDelete) || showEnableToggle ? (
          <OctopCardFooterRight>
            {isCustomized && onDelete ? (
              <OctopCardIconBtn
                onClick={handleDeleteClick}
                disabled={skill.enabled}
                aria-label={t("common.delete")}
                title={
                  skill.enabled
                    ? t("skills.disableBeforeDelete")
                    : (t("common.delete") as string)
                }
              >
                <Trash2 size={14} />
              </OctopCardIconBtn>
            ) : null}
            {showEnableToggle ? (
              <OctopCardOutlineBtn
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleEnabled(e);
                }}
              >
                {skill.enabled ? t("common.disable") : t("skills.applyNow")}
              </OctopCardOutlineBtn>
            ) : null}
          </OctopCardFooterRight>
        ) : null}
      </OctopCardFooter>
    </OctopCard>
  );
}
