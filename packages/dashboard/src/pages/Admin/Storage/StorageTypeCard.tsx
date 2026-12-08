/**
 * StorageTypeCard — preset storage backend type card in the supported-types tab.
 */
import { memo } from "react";
import { CheckCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CatalogTypeCard } from "../../../components/CatalogTypeCard";
import { storageKindGroup, type StorageTypeDef } from "./useStorageBackends";

interface StorageTypeCardProps {
  typeDef: StorageTypeDef;
  isConfigured: boolean;
  onClick: (typeDef: StorageTypeDef) => void;
}

export const StorageTypeCard = memo(function StorageTypeCard({
  typeDef,
  isConfigured,
  onClick,
}: StorageTypeCardProps) {
  const { t } = useTranslation();
  const group = storageKindGroup(typeDef.kind);

  return (
    <CatalogTypeCard
      accent={typeDef.color}
      title={t(typeDef.nameKey)}
      description={t(typeDef.descKey)}
      hint={t("storage.clickToConfigure")}
      icon={typeDef.icon}
      plainIcon
      tag={
        group ? (
          <span
            className="inline-flex shrink-0 items-center rounded-[9px] px-[7px] py-0 text-[10px] leading-[18px] font-medium tracking-normal whitespace-nowrap normal-case"
            style={{
              color: typeDef.color,
              background: `${typeDef.color}18`,
            }}
          >
            {t(group.titleKey)}
          </span>
        ) : undefined
      }
      onClick={() => onClick(typeDef)}
      configuredBadge={
        isConfigured ? (
          <div className="absolute top-3 right-3 flex items-center gap-[3px] text-xs font-medium text-success">
            <CheckCircle size={15} />
            <span>{t("storage.configuredBadge")}</span>
          </div>
        ) : undefined
      }
    />
  );
});
