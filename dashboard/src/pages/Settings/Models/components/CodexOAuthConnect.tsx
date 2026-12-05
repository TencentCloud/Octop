import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Space, Spin, Typography } from "antd";
import { message } from "@/utils/antdMessage";

import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  type CodexOAuthPendingResult,
  type CodexOAuthStatus,
  completeCodexOAuthCallback,
  getCodexOAuthStatus,
  logoutCodexOAuth,
  pollCodexOAuth,
  startCodexOAuth,
} from "../providerApi";

interface CodexOAuthConnectProps {
  onSuccess: () => void | Promise<void>;
}

const POLL_INTERVAL_MS = 1500;
const DEFAULT_USAGE_URL = "https://chatgpt.com/settings/usage";

export function CodexOAuthConnect({ onSuccess }: CodexOAuthConnectProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<CodexOAuthStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [submittingCallback, setSubmittingCallback] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [planNotGranted, setPlanNotGranted] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [pending, setPending] = useState<{
    stateId: string;
    authorizeUrl: string;
  } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await getCodexOAuthStatus();
      setStatus(next);
      setPlanNotGranted(next.connected && !next.plan_usage_enabled);
    } catch {
      // Status is advisory; the user can still start sign-in.
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    return stopPolling;
  }, [refreshStatus, stopPolling]);

  const handleTerminalResult = useCallback(
    async (result: CodexOAuthPendingResult) => {
      stopPolling();
      setPending(null);
      setCallbackUrl("");
      setLoading(false);
      if (result.status === "ok") {
        setPlanNotGranted(false);
        message.success(t("models.codexOAuthSuccess"));
        await refreshStatus();
        await onSuccess();
        return;
      }
      if (result.status === "plan_usage_not_granted") {
        setPlanNotGranted(true);
        await refreshStatus();
        message.warning(t("models.codexOAuthPlanNotGranted"));
        return;
      }
      message.error(
        t("models.codexOAuthFailed", {
          error: result.error ?? "unknown",
        }),
      );
    },
    [onSuccess, refreshStatus, stopPolling, t],
  );

  const handleLogin = useCallback(
    async (options?: { new_account?: boolean; force_consent?: boolean }) => {
      setLoading(true);
      setPlanNotGranted(false);
      try {
        const started = await startCodexOAuth(options);
        setPending({
          stateId: started.state_id,
          authorizeUrl: started.authorize_url,
        });
        window.open(started.authorize_url, "_blank", "noopener,noreferrer");

        pollRef.current = setInterval(async () => {
          try {
            const res = await pollCodexOAuth(started.state_id);
            if (res.status !== "pending") {
              await handleTerminalResult(res);
            }
          } catch {
            stopPolling();
            setPending(null);
            setLoading(false);
            message.error(t("models.codexOAuthFailed", { error: "poll" }));
          }
        }, POLL_INTERVAL_MS);
      } catch (err) {
        message.error(
          err instanceof Error
            ? err.message
            : t("models.codexOAuthStartFailed"),
        );
        setLoading(false);
      }
    },
    [handleTerminalResult, stopPolling, t],
  );

  const handleManualCallback = useCallback(async () => {
    if (!pending || !callbackUrl.trim()) return;
    setSubmittingCallback(true);
    try {
      const res = await completeCodexOAuthCallback(
        pending.stateId,
        callbackUrl.trim(),
      );
      await handleTerminalResult(res);
    } catch (err) {
      message.error(
        err instanceof Error
          ? err.message
          : t("models.codexOAuthFailed", { error: "callback" }),
      );
    } finally {
      setSubmittingCallback(false);
    }
  }, [callbackUrl, handleTerminalResult, pending, t]);

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      const res = await logoutCodexOAuth();
      if (res.revocation_confirmed) {
        message.success(t("models.codexOAuthSignedOut"));
      } else {
        message.warning(t("models.codexOAuthSignedOutUnconfirmed"));
      }
      await refreshStatus();
      await onSuccess();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("models.revokeFailedSimple"),
      );
    } finally {
      setSigningOut(false);
    }
  }, [onSuccess, refreshStatus, t]);

  const handleCancel = useCallback(() => {
    stopPolling();
    setPending(null);
    setCallbackUrl("");
    setLoading(false);
  }, [stopPolling]);

  const usageUrl = status?.usage_url || DEFAULT_USAGE_URL;

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
        {t("models.codexOAuthHint")}
      </Typography.Paragraph>

      {status?.legacy_token_present && !status.connected && (
        <Alert
          type="info"
          showIcon
          message={t("models.codexOAuthLegacyNotice")}
        />
      )}

      {planNotGranted && (
        <Alert
          type="warning"
          showIcon
          message={t("models.codexOAuthPlanNotGranted")}
          action={
            <Button
              size="small"
              type="primary"
              loading={loading}
              onClick={() => void handleLogin({ force_consent: true })}
            >
              {t("models.codexOAuthEnablePlanUsage")}
            </Button>
          }
        />
      )}

      {status?.connected && status.plan_usage_enabled && !pending && (
        <Alert
          type="success"
          showIcon
          message={
            status.email
              ? t("models.codexOAuthConnectedAs", { email: status.email })
              : t("models.codexOAuthConnected")
          }
        />
      )}

      {pending ? (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Typography.Paragraph style={{ marginBottom: 0 }}>
            {t("models.codexOAuthBrowserHint")}
          </Typography.Paragraph>
          <Space wrap>
            <Button
              icon={<ExternalLink size={14} />}
              onClick={() =>
                window.open(
                  pending.authorizeUrl,
                  "_blank",
                  "noopener,noreferrer",
                )
              }
            >
              {t("models.codexOAuthOpenVerification")}
            </Button>
            <Button onClick={handleCancel}>{t("common.cancel")}</Button>
          </Space>
          <Space>
            <Spin size="small" />
            <Typography.Text type="secondary">
              {t("models.codexOAuthWaiting")}
            </Typography.Text>
          </Space>
          <Space direction="vertical" size="small" style={{ width: "100%" }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t("models.codexOAuthManualCallbackHint")}
            </Typography.Text>
            <Space.Compact style={{ width: "100%" }}>
              <Input
                value={callbackUrl}
                onChange={(e) => setCallbackUrl(e.target.value)}
                placeholder="http://127.0.0.1:1455/auth/callback?code=..."
                onPressEnter={() => void handleManualCallback()}
              />
              <Button
                type="primary"
                loading={submittingCallback}
                disabled={!callbackUrl.trim()}
                onClick={() => void handleManualCallback()}
              >
                {t("models.codexOAuthCompleteManual")}
              </Button>
            </Space.Compact>
          </Space>
        </Space>
      ) : (
        <Space wrap>
          <Button
            type="primary"
            loading={loading}
            onClick={() => void handleLogin()}
          >
            {status?.email && !status.connected
              ? t("models.codexOAuthContinueAccount", { email: status.email })
              : t("models.codexOAuthLogin")}
          </Button>
          {(status?.connected || status?.client_id) && (
            <Button
              disabled={loading}
              onClick={() => void handleLogin({ new_account: true })}
            >
              {t("models.codexOAuthUseAnotherAccount")}
            </Button>
          )}
          {status?.connected && (
            <>
              <Button
                icon={<ExternalLink size={14} />}
                onClick={() =>
                  window.open(usageUrl, "_blank", "noopener,noreferrer")
                }
              >
                {t("models.codexOAuthManageUsage")}
              </Button>
              <Button
                danger
                loading={signingOut}
                onClick={() => void handleSignOut()}
              >
                {t("models.codexOAuthSignOut")}
              </Button>
            </>
          )}
        </Space>
      )}
    </Space>
  );
}
