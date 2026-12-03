/**
 * AddProviderCard — dashed "+" card that opens the custom-provider drawer.
 */
import { Card } from "antd";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";
import { OctopCard } from "../../../../../components/OctopCard";
import styles from "../../index.module.less";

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
        className={styles.addCatalogCard}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <Plus size={28} strokeWidth={1.75} />
        <span className={styles.addProviderLabel}>{text}</span>
      </OctopCard>
    );
  }
  return (
    <Card
      hoverable
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cx(
        styles.providerCard,
        isHover && styles.hover,
        !isHover && styles.normal,
        styles.addProviderCard,
      )}
    >
      <div className={styles.addProviderCardInner}>
        <Plus size={28} strokeWidth={1.75} className={styles.addProviderIcon} />
        <span className={styles.addProviderLabel}>{text}</span>
      </div>
    </Card>
  );
}
