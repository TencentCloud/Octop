import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Switch } from "antd";
import { Settings2 } from "lucide-react";
import cx from "classnames";
import SearchablePickerPanel, {
  pickerStyles,
} from "../../../components/ChatPicker/SearchablePickerPanel";
import {
  CONNECTOR_AVATAR_PRESETS,
  ResourceAvatar,
} from "../../../components/AvatarPicker";
import { ConnectorLogo } from "../../Agent/Connectors/connectorDefs";
import styles from "../index.module.less";

export interface ChatConnectorOption {
  mcp_server_name: string;
  label: string;
  kind: string;
  default_open?: boolean;
  avatar_icon?: string | null;
  avatar_url?: string | null;
}

/** Same face as the connector card: custom avatar, otherwise the brand logo. */
export function ConnectorFace({
  kind,
  avatarIcon,
  avatarUrl,
  size = 18,
  className,
}: {
  kind: string;
  avatarIcon?: string | null;
  avatarUrl?: string | null;
  size?: number;
  className?: string;
}) {
  if (kind === "custom-mcp" && (avatarUrl || avatarIcon)) {
    return (
      <ResourceAvatar
        url={avatarUrl}
        icon={avatarIcon}
        presets={CONNECTOR_AVATAR_PRESETS}
        size={size}
        className={className}
      />
    );
  }
  return <ConnectorLogo kind={kind} size={size} />;
}

interface ConnectorPickerPopoverProps {
  connectors: ChatConnectorOption[];
  selectedConnectors: string[];
  onConnectorsChange: (names: string[]) => void;
  onNavigateAway?: () => void;
}

export default function ConnectorPickerPopover({
  connectors,
  selectedConnectors,
  onConnectorsChange,
  onNavigateAway,
}: ConnectorPickerPopoverProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const filterFn = useCallback(
    (connector: ChatConnectorOption, query: string) =>
      connector.label.toLowerCase().includes(query) ||
      connector.mcp_server_name.toLowerCase().includes(query) ||
      connector.kind.toLowerCase().includes(query),
    [],
  );

  return (
    <SearchablePickerPanel
      items={connectors}
      filterFn={filterFn}
      searchPlaceholder={t("connectors.chatPickerSearch")}
      emptyMessage={t("connectors.chatEmptyHint")}
      width="narrow"
      footerIcon={<Settings2 size={15} aria-hidden />}
      footerLabel={t("connectors.manageConnectors")}
      onFooterClick={() => {
        onNavigateAway?.();
        navigate("/connectors");
      }}
      renderItem={(connector) => {
        const active = selectedConnectors.includes(connector.mcp_server_name);
        return (
          <div
            key={connector.mcp_server_name}
            className={cx(
              styles.connectorPickerItem,
              active && styles.connectorPickerItemActive,
            )}
          >
            <span className={styles.connectorPickerAvatar}>
              <ConnectorFace
                kind={connector.kind}
                avatarIcon={connector.avatar_icon}
                avatarUrl={connector.avatar_url}
                size={24}
                className={styles.connectorPickerFace}
              />
            </span>
            <span className={pickerStyles.itemText}>
              <span className={pickerStyles.itemName}>{connector.label}</span>
              {connector.default_open ? (
                <span className={pickerStyles.itemDesc}>
                  {t("connectors.defaultOpenLockedBadge", "默认打开")}
                </span>
              ) : null}
            </span>
            <Switch
              size="small"
              className={styles.connectorPickerSwitch}
              checked={active}
              onChange={(checked) => {
                const next = checked
                  ? [...selectedConnectors, connector.mcp_server_name]
                  : selectedConnectors.filter(
                      (n) => n !== connector.mcp_server_name,
                    );
                onConnectorsChange(next);
              }}
            />
          </div>
        );
      }}
    />
  );
}
