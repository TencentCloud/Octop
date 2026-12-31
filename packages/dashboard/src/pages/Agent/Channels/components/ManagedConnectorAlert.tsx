import { Alert, Button } from "@octop/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { connectorsApi } from "@/api/modules/connectors";
import { message } from "@/utils/message";
import type { ChannelManagedConnector } from "../useChannels";

interface ManagedConnectorAlertProps {
  managedConnector: ChannelManagedConnector;
  onRefresh: () => void;
  onCloseDrawer: () => void;
}

export function ManagedConnectorAlert({
  managedConnector: mc,
  onRefresh,
  onCloseDrawer,
}: ManagedConnectorAlertProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [retryingCli, setRetryingCli] = useState(false);

  const alertType =
    mc.status === "ready"
      ? "success"
      : mc.status === "installing_cli"
        ? "info"
        : mc.status === "failed"
          ? "error"
          : "warning";

  const title =
    mc.status === "installing_cli"
      ? t("channels.managedToolsInstalling")
      : mc.status === "ready"
        ? t("channels.managedToolsReady")
        : mc.status === "awaiting_auth"
          ? t("channels.managedToolsAwaitingAuth")
          : mc.status === "failed"
            ? t("channels.managedToolsFailed")
            : t("channels.managedToolsCliMissing");

  const canRetry = mc.status === "failed" || mc.status === "cli_missing";

  return (
    <Alert
      type={alertType}
      showIcon
      style={{ marginBottom: 16 }}
      message={title}
      description={
        <div className="mt-1 flex flex-col gap-2">
          {mc.error && (
            <div className="text-xs break-all opacity-90">{mc.error}</div>
          )}
          {canRetry && mc.install_command && (
            <code className="rounded bg-black/5 px-1.5 py-0.5 text-xs dark:bg-white/10">
              {mc.install_command}
            </code>
          )}
          <div className="flex flex-wrap gap-2">
            {canRetry && (
              <Button
                size="small"
                loading={retryingCli}
                onClick={async () => {
                  setRetryingCli(true);
                  try {
                    const res = await connectorsApi.installCli(mc.kind);
                    if (res.ok) {
                      message.success(t("channels.retryInstallCliSuccess"));
                      onRefresh();
                    } else {
                      let errorMessage = t("channels.managedToolsFailed");
                      if (res.error) errorMessage = res.error;
                      message.error(errorMessage);
                    }
                  } catch {
                    message.error(t("channels.managedToolsFailed"));
                  }
                  setRetryingCli(false);
                }}
              >
                {t("channels.retryInstallCli")}
              </Button>
            )}
            <Button
              size="small"
              onClick={() => {
                onCloseDrawer();
                navigate("/connectors");
              }}
            >
              {mc.status === "awaiting_auth"
                ? t("channels.goToAuthorize")
                : t("channels.goToConnectors")}
            </Button>
          </div>
        </div>
      }
    />
  );
}
