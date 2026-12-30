import { Switch, Tooltip, message, Modal } from "@octop/ui";
import {
  SharedAvatarMark,
  SharedResourceBadge,
} from "@/components/SharedResourceBadge";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  connectorsApi,
  type ConnectorCatalogEntry,
  type ConnectorInstance,
} from "@/api/modules/connectors";
import { connectorCardId } from "./connectorCardId";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import {
  CONNECTOR_AVATAR_PRESETS,
  ResourceAvatar,
} from "@/components/AvatarPicker";
import {
  OctopCard,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardHint,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
  OctopCardDesc,
} from "@/components/OctopCard";
import { ConnectorLogo, connectorAccent } from "@/components/connectorDefs";
import { CUSTOM_MCP_AVATAR_MARK_CLASS } from "./connectorStyles";

interface ConnectorInstanceCardProps {
  instance: ConnectorInstance;
  catalogEntry: ConnectorCatalogEntry | undefined;
  onEdit: (instance: ConnectorInstance) => void;
  onChanged: () => void | Promise<void>;
}

export function ConnectorInstanceCard({
  instance,
  catalogEntry,
  onEdit,
  onChanged,
}: ConnectorInstanceCardProps) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const accent = catalogEntry ? connectorAccent(catalogEntry) : "#8c8c8c";
  const isOwner = user?.id === instance.owner_user_id;
  const ownerLabel =
    instance.owner_display_name || instance.owner_username || "";
  const editable =
    instance.can_manage &&
    (catalogEntry != null || (instance.kind === "custom-mcp" && isOwner));
  const active = instance.status === "active";

  const handleDelete = () => {
    Modal.confirm({
      title: t("connectors.deleteConfirm", { name: instance.display_name }),
      okText: t("common.delete"),
      okButtonProps: { danger: true },
      cancelText: t("common.cancel"),
      onOk: async () => {
        await connectorsApi.deleteInstance(instance.instance_id);
        message.success(t("connectors.deleteSuccess", "已删除"));
        await onChanged();
      },
    });
  };

  const handleToggle = async (enabled: boolean) => {
    try {
      await connectorsApi.patchInstance(instance.instance_id, {
        status: enabled ? "active" : "disabled",
      });
      message.success(
        enabled
          ? t("connectors.enableSuccess", "已启用")
          : t("connectors.disableSuccess", "已停用"),
      );
      await onChanged();
    } catch (error) {
      console.error(error);
      message.error(t("connectors.toggleFailed", "更新失败"));
    }
  };

  const desc =
    instance.description ||
    catalogEntry?.description ||
    catalogEntry?.name ||
    instance.kind;

  return (
    <OctopCard
      clickable={editable}
      style={{ "--connector-accent": accent } as React.CSSProperties}
      onClick={() => editable && onEdit(instance)}
      role={editable ? "button" : undefined}
      tabIndex={editable ? 0 : -1}
      onKeyDown={(e) => e.key === "Enter" && editable && onEdit(instance)}
    >
      <OctopCardHeader>
        <SharedAvatarMark
          shared={instance.shared}
          owned={isOwner}
          ownerName={ownerLabel}
        >
          <OctopCardIcon
            className="bg-transparent after:hidden dark:bg-transparent"
            style={{ color: accent }}
          >
            {instance.kind === "custom-mcp" &&
            (instance.avatar_url || instance.avatar_icon) ? (
              <ResourceAvatar
                url={instance.avatar_url}
                icon={instance.avatar_icon}
                presets={CONNECTOR_AVATAR_PRESETS}
                className={CUSTOM_MCP_AVATAR_MARK_CLASS}
              />
            ) : (
              <ConnectorLogo
                kind={instance.kind}
                icon={catalogEntry?.icon}
                size={44}
              />
            )}
          </OctopCardIcon>
        </SharedAvatarMark>
        <OctopCardTitleBlock>
          <OctopCardNameRow>
            <OctopCardName title={instance.display_name}>
              {instance.display_name}
            </OctopCardName>
            <OctopCardState
              style={
                active
                  ? { color: "#52c41a", background: "rgba(82, 196, 26, 0.12)" }
                  : undefined
              }
            >
              {active ? t("common.enabled") : t("common.disabled")}
            </OctopCardState>
            <SharedResourceBadge
              shared={instance.shared && isOwner}
              owned
              ownerName={ownerLabel}
            />
          </OctopCardNameRow>
          <OctopCardId
            value={instance.instance_id}
            display={connectorCardId(instance.instance_id)}
            label={t("skills.idLabel")}
            copyTitle={
              connectorCardId(instance.instance_id) === instance.instance_id
                ? t("skills.copyId")
                : instance.instance_id
            }
          />
        </OctopCardTitleBlock>
        {instance.can_manage ? (
          <OctopCardHeaderActions
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Switch
              size="small"
              checked={active}
              onChange={(enabled) => void handleToggle(enabled)}
            />
          </OctopCardHeaderActions>
        ) : null}
      </OctopCardHeader>

      <OctopCardDesc title={desc}>{desc || "\u00a0"}</OctopCardDesc>

      <OctopCardFooter>
        <OctopCardFooterStart>
          <OctopCardHint>
            {instance.source_channel_name
              ? t("connectors.fromChannel", {
                  name: instance.source_channel_name,
                  defaultValue: `来自通道：${instance.source_channel_name}`,
                })
              : !instance.has_credentials
                ? t("connectors.noCredentials", "缺少凭证")
                : editable
                  ? t("connectors.clickToManage", "点击管理此连接")
                  : t(
                      "connectors.sharedReadonly",
                      "共享连接器，仅所有者可管理",
                    )}
          </OctopCardHint>
        </OctopCardFooterStart>
        {instance.can_manage ? (
          <OctopCardFooterRight
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Tooltip title={t("common.delete")} mouseEnterDelay={0.5}>
              <OctopCardIconBtn
                onClick={handleDelete}
                aria-label={t("common.delete")}
              >
                <Trash2 size={13} />
              </OctopCardIconBtn>
            </Tooltip>
          </OctopCardFooterRight>
        ) : null}
      </OctopCardFooter>
    </OctopCard>
  );
}
