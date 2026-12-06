import { Switch, Tooltip } from "antd";
import { useTranslation } from "react-i18next";
import type { ACPRunnerConfig } from "../../../../api/types/acp";
import {
  OctopCard,
  OctopCardDesc,
  OctopCardFooter,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../../components/OctopCard";
import {
  isBuiltinRunner,
  runnerIcon,
  runnerIntroKey,
  runnerLabelKey,
} from "../constants";
import acpStyles from "../index.module.less";

interface ACPCardProps {
  runnerKey: string;
  config: ACPRunnerConfig;
  isHover: boolean;
  toggleLoading?: boolean;
  /** When true (e.g. current agent directory sandbox), runner enable is locked. */
  interactionDisabled?: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onToggleEnabled: (runnerKey: string, checked: boolean) => void;
}

function isConfigured(config: ACPRunnerConfig): boolean {
  return Boolean(config.command?.trim());
}

export function ACPCard({
  runnerKey,
  config,
  toggleLoading,
  interactionDisabled = false,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onToggleEnabled,
}: ACPCardProps) {
  const { t } = useTranslation();
  const label = isBuiltinRunner(runnerKey)
    ? t(runnerLabelKey(runnerKey))
    : runnerKey;
  const intro = isBuiltinRunner(runnerKey)
    ? t(runnerIntroKey(runnerKey))
    : t("acp.intro_custom", {
        command: config.command || t("acp.notSet"),
      });
  const configured = isConfigured(config);
  const icon = runnerIcon(runnerKey);
  // Under sandbox, block turning runners on; still allow turning them off
  // so account-global config is not stuck while viewing a jailed agent.
  const switchDisabled =
    (interactionDisabled && !config.enabled) ||
    (!configured && !config.enabled);

  const renderStatus = () => {
    if (interactionDisabled && !config.enabled) {
      return <OctopCardState>{t("acp.runnerUnavailable")}</OctopCardState>;
    }
    if (config.enabled) {
      return (
        <OctopCardState
          style={{ color: "#52c41a", background: "rgba(82, 196, 26, 0.12)" }}
        >
          {configured ? t("common.enabled") : t("acp.runnerNeedsConfig")}
        </OctopCardState>
      );
    }
    return <OctopCardState>{t("common.disabled")}</OctopCardState>;
  };

  return (
    <OctopCard
      clickable={!interactionDisabled}
      style={interactionDisabled ? { opacity: 0.72 } : undefined}
      onClick={interactionDisabled ? undefined : onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <OctopCardHeader centered>
        <OctopCardIcon style={{ background: "transparent" }}>
          <img
            src={icon}
            alt={label}
            className={runnerKey === "pi" ? acpStyles.invertOnDark : undefined}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              display: "block",
              borderRadius: "inherit",
            }}
          />
        </OctopCardIcon>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName>{label}</OctopCardName>
            {renderStatus()}
          </OctopCardNameRow>
        </OctopCardTitleBlock>
        <OctopCardHeaderActions onClick={(e) => e.stopPropagation()}>
          <Tooltip
            title={
              interactionDisabled && !config.enabled
                ? t("acp.outboundBlockedTooltip")
                : !configured && !config.enabled
                ? t("acp.clickCardToConfigure")
                : undefined
            }
          >
            <Switch
              size="small"
              checked={config.enabled}
              loading={toggleLoading}
              disabled={switchDisabled}
              onChange={(checked) => onToggleEnabled(runnerKey, checked)}
            />
          </Tooltip>
        </OctopCardHeaderActions>
      </OctopCardHeader>

      <OctopCardDesc>{intro}</OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          {!interactionDisabled ? (
            <OctopCardHint>{t("acp.clickToConfigure")}</OctopCardHint>
          ) : (
            <OctopCardHint>{t("acp.outboundBlockedTooltip")}</OctopCardHint>
          )}
        </OctopCardFooterStart>
      </OctopCardFooter>
    </OctopCard>
  );
}
