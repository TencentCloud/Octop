import { memo } from "react";
import { Button } from "antd";
import { CheckCircle2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  ConnectorCatalogEntry,
  ConnectorInstance,
} from "../../../api/modules/connectors";
import { connectorCardId, isPlatformConnector } from "./connectorCardId";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHint,
  OctopCardIcon,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import { ConnectorLogo, connectorAccent } from "./connectorDefs";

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
    <OctopCard
      clickable={!disabled}
      style={
        {
          opacity: disabled ? 0.62 : 1,
          cursor: disabled ? "not-allowed" : undefined,
          "--connector-accent": accent,
        } as React.CSSProperties
      }
      onClick={openTarget}
      role="button"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => e.key === "Enter" && openTarget()}
    >
      <OctopCardHeader>
        <OctopCardIcon style={{ color: accent, background: "transparent" }}>
          <ConnectorLogo kind={entry.kind} icon={entry.icon} size={44} />
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={entry.name}>{entry.name}</OctopCardName>
            <OctopCardFlag style={{ color: accent, background: `${accent}18` }}>
              {t(`connectors.category.${entry.category}`, entry.category)}
            </OctopCardFlag>
            {isConnected ? (
              <OctopCardState>
                <CheckCircle2 size={12} aria-hidden />
                {t("connectors.configuredBadge", "已连接")}
                {connectedCount > 1 ? ` (${connectedCount})` : ""}
              </OctopCardState>
            ) : null}
            {disabled ? (
              <OctopCardState>{t("common.comingSoon")}</OctopCardState>
            ) : null}
          </OctopCardNameRow>
          <OctopCardId
            value={entry.kind}
            display={
              isPlatformConnector(entry.kind)
                ? t("connectors.platformId")
                : connectorCardId(entry.kind)
            }
            label={t("skills.idLabel")}
            copyTitle={
              !isPlatformConnector(entry.kind) &&
              connectorCardId(entry.kind) === entry.kind
                ? t("skills.copyId")
                : entry.kind
            }
          />
        </OctopCardTitleBlock>
      </OctopCardHeader>

      <OctopCardDesc title={entry.description}>
        {entry.description || "\u00a0"}
      </OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          {!disabled ? (
            <OctopCardHint>
              {isConnected && connectedInstance
                ? t("common.edit", "编辑")
                : t("connectors.clickToConnect", "点击连接")}
            </OctopCardHint>
          ) : null}
        </OctopCardFooterStart>
        {isConnected && connectedInstance ? (
          <OctopCardFooterRight>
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
          </OctopCardFooterRight>
        ) : null}
      </OctopCardFooter>
    </OctopCard>
  );
});
