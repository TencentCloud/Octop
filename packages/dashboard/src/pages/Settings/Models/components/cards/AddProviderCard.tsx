/**
 * AddProviderCard — dashed "+" card that opens the custom-provider drawer.
 */
import { Card } from "@/ui";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";
import { OctopCard } from "../../../../../components/OctopCard";
import {
  PROVIDER_CARD_CLASS,
  PROVIDER_CARD_HOVER_CLASS,
  PROVIDER_CARD_NORMAL_CLASS,
} from "../../modelStyles";

const ADD_LABEL_CLASS =
  "max-w-[8.5em] text-center text-[13px] leading-[1.4] font-medium text-muted-foreground max-md:max-w-[7.5em] max-md:text-xs";

interface AddProviderCardProps {
  onClick: () => void;
  isHover: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  label?: string;
  /** Expert-style catalog card. Chat models keep the existing card. */
  catalog?: boolean;
}

export function AddProviderCard({
  onClick,
  isHover,
  onMouseEnter,
  onMouseLeave,
  label,
  catalog = false,
}: AddProviderCardProps) {
  const { t } = useTranslation();
  const text = label ?? t("models.addEmbeddingProvider");
  if (catalog) {
    return (
      <OctopCard
        clickable
        className="min-h-[196px] cursor-pointer items-center justify-center gap-2 border-dashed text-muted-foreground"
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <Plus size={28} strokeWidth={1.75} />
        <span className={ADD_LABEL_CLASS}>{text}</span>
      </OctopCard>
    );
  }
  return (
    <Card
      hoverable
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        PROVIDER_CARD_CLASS,
        !isHover && PROVIDER_CARD_NORMAL_CLASS,
        isHover && PROVIDER_CARD_HOVER_CLASS,
        "group min-h-[148px] border-dashed border-input bg-muted hover:border-primary hover:bg-primary/10",
        isHover &&
          "border-primary bg-primary/10",
      )}
      classNames={{ body: "flex flex-col" }}
    >
      <div className="flex min-h-full w-full flex-1 flex-col items-center justify-center gap-2.5">
        <Plus
          size={28}
          strokeWidth={1.75}
          className={cn(
            "shrink-0 text-muted-foreground group-hover:text-primary",
            isHover && "text-primary",
          )}
        />
        <span
          className={cn(
            ADD_LABEL_CLASS,
            "group-hover:text-foreground",
            isHover && "text-foreground",
          )}
        >
          {text}
        </span>
      </div>
    </Card>
  );
}
