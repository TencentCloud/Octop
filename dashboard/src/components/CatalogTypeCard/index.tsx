import { memo, type CSSProperties, type ReactNode } from "react";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardTitleBlock,
} from "../OctopCard";

export interface CatalogTypeCardProps {
  accent: string;
  title: string;
  description: string;
  icon: ReactNode;
  hint?: string;
  /** Optional chip shown beside the title (e.g. a category label). */
  tag?: ReactNode;
  configuredBadge?: ReactNode;
  disabled?: boolean;
  /** When true, skip the tinted icon chip (for full-bleed brand logos). */
  plainIcon?: boolean;
  onClick: () => void;
}

export const CatalogTypeCard = memo(function CatalogTypeCard({
  accent,
  title,
  description,
  icon,
  hint,
  tag,
  configuredBadge,
  disabled = false,
  plainIcon = false,
  onClick,
}: CatalogTypeCardProps) {
  return (
    <OctopCard
      clickable={!disabled}
      style={
        {
          opacity: disabled ? 0.62 : 1,
          cursor: disabled ? "not-allowed" : undefined,
          position: "relative",
          "--catalog-accent": accent,
        } as CSSProperties
      }
      onClick={() => !disabled && onClick()}
      role="button"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => e.key === "Enter" && !disabled && onClick()}
    >
      {configuredBadge}
      <OctopCardHeader centered={!tag}>
        <OctopCardIcon
          style={
            plainIcon ? undefined : { color: accent, background: `${accent}18` }
          }
        >
          {icon}
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={title}>{title}</OctopCardName>
            {tag}
          </OctopCardNameRow>
        </OctopCardTitleBlock>
      </OctopCardHeader>
      <OctopCardDesc title={description}>
        {description || "\u00a0"}
      </OctopCardDesc>
      <OctopCardFooter>
        <OctopCardFooterStart>
          {hint ? <OctopCardHint>{hint}</OctopCardHint> : null}
        </OctopCardFooterStart>
      </OctopCardFooter>
    </OctopCard>
  );
});
