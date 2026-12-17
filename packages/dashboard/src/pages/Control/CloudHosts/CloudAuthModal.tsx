import { Alert, Button, Input, Modal, Space, Typography } from "@/ui";
import { ExternalLink, LogIn, RefreshCw } from "lucide-react";
import { request } from "../../../api/request";
import { useCloudHostsContext } from "./cloudHostsContext";
import { clearCache, formatRemaining } from "./cloudHostsShared";

export function CloudAuthModal() {
  const {
    authOpen,
    setAuthOpen,
    t,
    authorized,
    status,
    busy,
    refreshCredential,
    loadStatus,
    setInstances,
    startAuth,
    importFromTccli,
    authUrl,
    submitFromClipboard,
    code,
    setCode,
    submitCode,
  } = useCloudHostsContext();

  return (
    <Modal
      open={authOpen}
      onCancel={() => setAuthOpen(false)}
      footer={null}
      width={520}
      title={t("cloud.authTitle")}
      destroyOnClose
    >
      {authorized ? (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Alert
            type="success"
            showIcon
            message={t("cloud.authorized")}
            description={`${t("cloud.remaining")} ${formatRemaining(status?.remaining_seconds)}`}
          />
          {status?.tccli_mirror === "failed" ? (
            <Alert
              type="warning"
              showIcon
              message={t(
                "cloud.tccliMirrorFailed",
                "已授权，但同步到本机 tccli 失败",
              )}
              description={t(
                "cloud.tccliMirrorFailedHint",
                "对话里的运维专家读的是 ~/.tccli/*.credential，本次没写成功，它可能仍然提示凭据失效。请检查该目录权限与磁盘空间。",
              )}
            />
          ) : null}
          <Space>
            <Button
              icon={<RefreshCw size={14} />}
              loading={busy}
              onClick={() => void refreshCredential()}
            >
              {t("cloud.renew")}
            </Button>
            <Button
              danger
              onClick={() => {
                void request("/cloud", { method: "DELETE" }).then(() => {
                  setAuthOpen(false);
                  clearCache();
                  void loadStatus();
                  setInstances([]);
                });
              }}
            >
              {t("cloud.logout")}
            </Button>
          </Space>
        </Space>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Alert
            type="info"
            showIcon
            message={t("cloud.authIntro")}
            description={t("cloud.authIntroDetail")}
          />
          <Space wrap>
            <Button
              type="primary"
              icon={<LogIn size={14} />}
              loading={busy}
              onClick={() => void startAuth()}
            >
              {t("cloud.authorize")}
            </Button>
            <Button loading={busy} onClick={() => void importFromTccli()}>
              {t("cloud.importTccli")}
            </Button>
          </Space>
          {authUrl ? (
            <>
              <Typography.Text type="secondary">
                {t("cloud.authSteps")}
              </Typography.Text>
              <Space wrap>
                <Button
                  icon={<ExternalLink size={14} />}
                  onClick={() =>
                    window.open(authUrl, "_blank", "noopener,noreferrer")
                  }
                >
                  {t("cloud.reopen")}
                </Button>
                <Button
                  type="primary"
                  loading={busy}
                  onClick={() => void submitFromClipboard()}
                >
                  {t("cloud.doneCopied")}
                </Button>
              </Space>
              <Input.TextArea
                rows={3}
                value={code}
                placeholder={t("cloud.pastePlaceholder")}
                onChange={(event) => setCode(event.target.value)}
              />
              <Button loading={busy} onClick={() => void submitCode(code)}>
                {t("cloud.submit")}
              </Button>
            </>
          ) : null}
        </Space>
      )}
    </Modal>
  );
}
