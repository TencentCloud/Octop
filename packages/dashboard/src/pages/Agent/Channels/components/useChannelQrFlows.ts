import {
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { FormInstance } from "@octop/ui";
import { channelApi } from "@/api/modules/channel";
import type { ChannelKey } from "@/constants/channels";
import type { ChannelFormValues } from "./ChannelDrawerFields";
import type { QrPhase } from "./channelQrShared";

export function useChannelQrFlows({
  stopPolling,
  qrSessionRef,
  setQrState,
  agentId,
  pollTimerRef,
  t,
  onProvisioned,
  open,
  isEdit,
  loadingConfig,
  configMode,
  selectedKind,
  qrState,
  form,
  initialKind,
}: {
  stopPolling: () => void;
  qrSessionRef: MutableRefObject<number>;
  setQrState: Dispatch<SetStateAction<QrPhase>>;
  agentId: string;
  pollTimerRef: MutableRefObject<ReturnType<typeof setInterval> | null>;
  t: (key: string) => string;
  onProvisioned: () => void;
  open: boolean;
  isEdit: boolean;
  loadingConfig: boolean;
  configMode: "quick" | "manual";
  selectedKind: ChannelKey;
  qrState: QrPhase;
  form: FormInstance<ChannelFormValues>;
  initialKind: ChannelKey | undefined;
}) {
  // ── QQ Bot Flow ────────────────────────────────────────────────────────
  const startQqQr = async () => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({ phase: "loading" });
    try {
      const res = await channelApi.qqQrcodeGenerate(agentId);
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "qq_ready",
        qrcodeUrl: res.qrcode_url,
        qrcodeToken: res.qrcode_token,
      });
      const timer = setInterval(async () => {
        try {
          const poll = await channelApi.qqQrcodePoll(agentId, res.qrcode_token);
          if (session !== qrSessionRef.current) return;
          if (poll.status === "success" && poll.app_id && poll.secret) {
            stopPolling();
            setQrState({
              phase: "qq_success",
              appId: poll.app_id,
              secret: poll.secret,
            });
          } else if (poll.status === "error" || poll.status === "expired") {
            stopPolling();
            setQrState({
              phase: "error",
              reason: poll.message ?? t("channels.qqQrFailed"),
            });
          }
        } catch {
          // network error — keep polling
        }
      }, 2000);
      pollTimerRef.current = timer;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  };

  // ── WeCom Flow ─────────────────────────────────────────────────────────
  const startWecomQr = async () => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({ phase: "loading" });
    try {
      const res = await channelApi.wecomQrcodeGenerate(agentId);
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "wecom_ready",
        authUrl: res.auth_url,
        scode: res.scode,
      });
      const timer = setInterval(async () => {
        try {
          const poll = await channelApi.wecomQrcodePoll(agentId, res.scode);
          if (session !== qrSessionRef.current) return;
          if (poll.status === "success" && poll.bot_id && poll.secret) {
            stopPolling();
            setQrState({
              phase: "wecom_success",
              botId: poll.bot_id,
              secret: poll.secret,
            });
          } else if (poll.status === "error") {
            stopPolling();
            setQrState({
              phase: "error",
              reason: poll.reason ?? t("channels.qrFailed"),
            });
          }
        } catch {
          // network error — keep polling
        }
      }, 2000);
      pollTimerRef.current = timer;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  };

  // ── WeChat Flow ─────────────────────────────────────────────────────────
  const startWeixinQr = async () => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({ phase: "loading" });
    try {
      const res = await channelApi.weixinQrcodeGenerate(agentId);
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "weixin_ready",
        qrcodeUrl: res.qrcode_url,
        qrcodeToken: res.qrcode_token,
      });
      const timer = setInterval(async () => {
        try {
          const poll = await channelApi.weixinQrcodePoll(
            agentId,
            res.qrcode_token,
          );
          if (session !== qrSessionRef.current) return;
          if (poll.status === "success" && poll.token) {
            stopPolling();
            setQrState({
              phase: "weixin_success",
              accountId: poll.account_id ?? "",
              token: poll.token,
              baseUrl: poll.base_url ?? "",
            });
          } else if (poll.status === "error") {
            stopPolling();
            setQrState({
              phase: "error",
              reason: poll.message ?? t("channels.qrFailed"),
            });
          }
        } catch {
          // keep polling
        }
      }, 3000);
      pollTimerRef.current = timer;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  };

  // ── DingTalk Flow ───────────────────────────────────────────────────────
  const startDingtalkQr = async () => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({ phase: "loading" });
    try {
      const res = await channelApi.dingtalkQrcodeGenerate(agentId);
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "dingtalk_ready",
        qrcodeUrl: res.qrcode_url,
        userCode: res.user_code,
      });
      let polling = false;
      const timer = setInterval(
        async () => {
          if (polling) return;
          polling = true;
          try {
            const poll = await channelApi.dingtalkQrcodePoll(
              agentId,
              res.registration_id,
            );
            if (session !== qrSessionRef.current) return;
            if (poll.status === "success" && poll.channel_id) {
              stopPolling();
              setQrState({
                phase: "dingtalk_success",
                channelId: poll.channel_id,
              });
              onProvisioned();
            } else if (poll.status === "failed" || poll.status === "expired") {
              stopPolling();
              setQrState({
                phase: "error",
                reason:
                  poll.message ??
                  (poll.status === "expired"
                    ? t("channels.dingtalkQrExpired")
                    : t("channels.dingtalkQrFailed")),
              });
            }
          } catch {
            // Transient network error: keep polling until DingTalk expires the flow.
          } finally {
            polling = false;
          }
        },
        Math.max(1000, res.interval * 1000),
      );
      pollTimerRef.current = timer;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  };

  // ── Feishu Flow ─────────────────────────────────────────────────────────
  const startFeishuCreator = async (
    platform: "feishu" | "lark" = "feishu",
    replace = false,
  ) => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({
      phase: "feishu_creating",
      message: t("channels.feishuCreating"),
    });
    try {
      await channelApi.feishuBotCreatorStart(agentId, { platform, replace });
      if (session !== qrSessionRef.current) return;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
      return;
    }
    const timer = setInterval(async () => {
      try {
        const poll = await channelApi.feishuBotCreatorPoll(agentId);
        if (session !== qrSessionRef.current) return;
        if (poll.qr_url) {
          setQrState((prev) =>
            prev.phase === "feishu_progress" || prev.phase === "feishu_done"
              ? prev
              : { phase: "feishu_qr", qrUrl: poll.qr_url! },
          );
        }
        if (poll.status === "finished" && poll.app_id && poll.app_secret) {
          stopPolling();
          const finishEvent = poll.events.find(
            (e) => e.action === "finish" && e.level === "success",
          );
          const data = (finishEvent?.data ?? {}) as Record<string, unknown>;
          setQrState({
            phase: "feishu_done",
            appId: poll.app_id,
            appSecret: poll.app_secret,
            openId: typeof data.open_id === "string" ? data.open_id : undefined,
            botName: data.bot_name as string | undefined,
            manageUrl: data.manage_url as string | undefined,
          });
        } else if (poll.status === "failed") {
          stopPolling();
          const errEvent = poll.events.find(
            (e) => e.action === "finish" && e.level === "error",
          );
          setQrState({
            phase: "error",
            reason: errEvent?.message ?? t("channels.feishuCreateFailed"),
          });
        }
      } catch {
        // keep polling
      }
    }, 1500);
    pollTimerRef.current = timer;
  };

  // ── YuanBao Flow ────────────────────────────────────────────────────────
  const startYuanbaoCreator = async () => {
    stopPolling();
    const session = qrSessionRef.current;
    setQrState({
      phase: "yuanbao_creating",
      message: t("channels.yuanbaoStarting"),
    });
    try {
      await channelApi.yuanbaoBotCreatorStart(agentId, {});
      if (session !== qrSessionRef.current) return;
    } catch (e: unknown) {
      if (session !== qrSessionRef.current) return;
      setQrState({
        phase: "error",
        reason: e instanceof Error ? e.message : String(e),
      });
      return;
    }
    const timer = setInterval(async () => {
      try {
        const poll = await channelApi.yuanbaoBotCreatorPoll(agentId);
        if (session !== qrSessionRef.current) return;
        if (poll.scan_code) {
          setQrState({
            phase: "yuanbao_scan",
            scanCode: poll.scan_code,
            scanUrl: poll.scan_url,
          });
        }
        const lastEvent = poll.events[poll.events.length - 1];
        if (lastEvent?.action === "progress") {
          setQrState((prev) =>
            prev.phase === "yuanbao_scan"
              ? prev
              : { phase: "yuanbao_progress", message: lastEvent.message },
          );
        }
        if (poll.status === "finished" && poll.app_key && poll.app_secret) {
          stopPolling();
          setQrState({
            phase: "yuanbao_done",
            appKey: poll.app_key,
            appSecret: poll.app_secret,
          });
        } else if (poll.status === "failed") {
          stopPolling();
          const errEvent = poll.events.find(
            (e) => e.action === "finish" && e.level === "error",
          );
          setQrState({
            phase: "error",
            reason: errEvent?.message ?? t("channels.yuanbaoBindFailed"),
          });
        }
      } catch {
        // keep polling
      }
    }, 2000);
    pollTimerRef.current = timer;
  };

  // Entering quick-config starts QR generation immediately (no extra click).
  useEffect(() => {
    if (!open || isEdit || loadingConfig) return;
    if (configMode !== "quick" && selectedKind !== "weixin") return;
    if (qrState.phase !== "idle") return;
    // Wait for open-time kind sync, while allowing later manual switches.
    if (selectedKind !== form.getFieldValue("kind")) return;

    switch (selectedKind) {
      case "qq":
        void startQqQr();
        break;
      case "wecom":
        void startWecomQr();
        break;
      case "weixin":
        void startWeixinQr();
        break;
      case "dingtalk":
        void startDingtalkQr();
        break;
      case "feishu":
        void startFeishuCreator("feishu");
        break;
      case "yuanbao":
        void startYuanbaoCreator();
        break;
      default:
        break;
    }
    // start* omitted: recreated each render; idle-phase already one-shots.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    isEdit,
    loadingConfig,
    configMode,
    selectedKind,
    qrState.phase,
    initialKind,
    form,
  ]);
  return {
    startQqQr,
    startWecomQr,
    startWeixinQr,
    startDingtalkQr,
    startFeishuCreator,
    startYuanbaoCreator,
  };
}
