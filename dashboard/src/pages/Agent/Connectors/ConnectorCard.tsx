import { memo } from "react";
import { Button, Typography } from "antd";
import { CheckCircle2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import cx from "classnames";

import type {
  ConnectorCatalogEntry,
  ConnectorInstance,
} from "../../../api/modules/connectors";
import { ConnectorLogo, connectorAccent } from "./connectorDefs";
import styles from "./index.module.less";

interface ConnectorCardProps {
  entry: ConnectorCatalogEntry;
  connectedCount?: number;
  connectedInstance?: ConnectorInstance | null;
  onConfigure: (
    entry: ConnectorCatalogEntry,
    instance: ConnectorInstance | null,
  ) => void;
}

export const ConnectorCard = memo(function ConnectorCard({
  entry,
  connectedCount = 0,
  connectedInstance = null,
  onConfigure,
}: ConnectorCardProps) {
  const { t } = useTranslation();
  const accent = connectorAccent(entry);
  const disabled = entry.phase !== "available";
  const isConnected = connectedCount > 0;
  const openTarget = () => {
    if (disabled) return;
    onConfigure(entry, isConnected ? connectedInstance : null);
  };

  return (
    <div
      className={cx(styles.typeCard, disabled && styles.typeCardDisabled)}
      style={{ "--connector-accent": accent } as React.CSSProperties}
      onClick={openTarget}
      role="button"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => e.key === "Enter" && openTarget()}
    >
      {isConnected && (
        <span className={styles.typeConfiguredBadge}>
          <CheckCircle2 size={12} aria-hidden />
          {t("connectors.configuredBadge", "已连接")}
          {connectedCount > 1 ? ` (${connectedCount})` : ""}
        </span>
      )}
      <div className={styles.typeCardBody}>
        <div className={styles.typeCardHeader}>
          <div className={styles.typeCardIconLarge}>
            <ConnectorLogo kind={entry.kind} icon={entry.icon} size={40} />
          </div>
          <div
            className={styles.typeCardTitleCol}
            style={isConnected ? { paddingRight: 64 } : undefined}
          >
            <Typography.Text
              className={styles.typeCardTitle}
              ellipsis={{ tooltip: entry.name }}
            >
              {entry.name}
            </Typography.Text>
            <span
              className={styles.categoryChip}
              style={{ color: accent, background: `${accent}18` }}
            >
              {t(`connectors.category.${entry.category}`, entry.category)}
            </span>
          </div>
        </div>

        <div className={styles.typeCardDesc}>{entry.description}</div>
      </div>

      {!disabled ? (
        <div className={styles.typeCardFooter}>
          <div className={styles.typeCardHint}>
            {isConnected && connectedInstance
              ? t("common.edit", "编辑")
              : t("connectors.clickToConnect", "点击连接")}
          </div>
          {isConnected && connectedInstance && (
            <Button
              type="link"
              size="small"
              icon={<Plus size={12} aria-hidden />}
              style={{ padding: 0, height: "auto" }}
              onClick={(e) => {
                e.stopPropagation();
                onConfigure(entry, null);
              }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {t("common.add", "添加")}
            </Button>
          )}
        </div>
      ) : (
        <div className={styles.typeCardFooterSpacer} aria-hidden />
      )}
    </div>
  );
});
