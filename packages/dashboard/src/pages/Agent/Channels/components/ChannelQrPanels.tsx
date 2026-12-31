import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { Alert, Button, Spin } from "@octop/ui";
import { QRCodeSVG } from "qrcode.react";
import { useTranslation } from "react-i18next";
import type { ChannelKey } from "@/constants/channels";
import {
  YUANBAO_DEFAULT_API_DOMAIN,
  YUANBAO_DEFAULT_WS_URL,
  type QrPhase,
} from "./channelQrShared";

const QR_PANEL_CLASS = "flex flex-col items-center gap-2.5 pt-1 pb-2";
const QR_CARD_WRAP_CLASS = "flex justify-center";
const QR_FRAME_CLASS =
  "box-content flex size-50 min-h-50 min-w-50 shrink-0 items-center justify-center rounded-[10px] border border-border bg-white p-2 shadow-[0_2px_8px_rgba(0,0,0,0.08)]";
const QR_SCAN_HINT_CLASS =
  "m-0 flex items-center gap-1.25 text-xs text-muted-foreground";
const QR_STEP_CLASS =
  "flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-muted py-1 pr-2.5 pl-1.25 text-xs text-muted-foreground";
const QR_DOT_CLASS =
  "inline-flex size-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-white";
const QR_STEP_DIVIDER_CLASS = "h-px w-5 shrink-0 bg-(--border)";

export function ChannelQrPanels({
  selectedKind,
  qrState,
  saving,
  autoSaveFailed,
  autoSaveTriggeredRef,
  setAutoSaveFailed,
  submitChannel,
  mergeDisplayConfig,
  getQqGroupContextConfig,
  startQqQr,
  startWecomQr,
  startWeixinQr,
  startDingtalkQr,
  startFeishuCreator,
  startYuanbaoCreator,
}: {
  selectedKind: ChannelKey;
  qrState: QrPhase;
  saving: boolean;
  autoSaveFailed: boolean;
  autoSaveTriggeredRef: MutableRefObject<boolean>;
  setAutoSaveFailed: Dispatch<SetStateAction<boolean>>;
  submitChannel: (
    kind: ChannelKey,
    name: string,
    config: Record<string, unknown>,
    enabledOverride?: boolean,
  ) => Promise<boolean>;
  mergeDisplayConfig: (
    config: Record<string, unknown>,
  ) => Record<string, unknown>;
  getQqGroupContextConfig: () => unknown;
  startQqQr: () => Promise<void>;
  startWecomQr: () => Promise<void>;
  startWeixinQr: () => Promise<void>;
  startDingtalkQr: () => Promise<void>;
  startFeishuCreator: (
    platform?: "feishu" | "lark",
    replace?: boolean,
  ) => Promise<void>;
  startYuanbaoCreator: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const renderQrAutoSaveStatus = (retrySave?: () => Promise<boolean>) => {
    if (saving) {
      return (
        <div
          style={{
            marginTop: 12,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Spin size="small" />
          <span style={{ color: "var(--muted-foreground)", fontSize: 13 }}>
            {t("channels.qrAutoSaving")}
          </span>
        </div>
      );
    }
    if (autoSaveFailed && retrySave) {
      return (
        <Button
          type="primary"
          loading={saving}
          onClick={() => {
            autoSaveTriggeredRef.current = true;
            setAutoSaveFailed(false);
            void retrySave().then((ok) => {
              if (!ok) {
                autoSaveTriggeredRef.current = false;
                setAutoSaveFailed(true);
              }
            });
          }}
          style={{ marginTop: 12 }}
        >
          {t("channels.qrRetrySave")}
        </Button>
      );
    }
    return null;
  };

  // ── QR Panels ───────────────────────────────────────────────────────────
  function renderQrSteps(step1: string, step2: string, step3: string) {
    return (
      <div className="mb-2 flex w-full items-center justify-center gap-1.5">
        <span className={QR_STEP_CLASS}>
          <span className={QR_DOT_CLASS}>1</span>
          {step1}
        </span>
        <span className={QR_STEP_DIVIDER_CLASS} />
        <span className={QR_STEP_CLASS}>
          <span className={QR_DOT_CLASS}>2</span>
          {step2}
        </span>
        <span className={QR_STEP_DIVIDER_CLASS} />
        <span className={QR_STEP_CLASS}>
          <span className={QR_DOT_CLASS}>3</span>
          {step3}
        </span>
      </div>
    );
  }

  function renderQrLoading(step1: string, step2: string, step3: string) {
    return (
      <div className={QR_PANEL_CLASS}>
        {renderQrSteps(step1, step2, step3)}
        <div className={QR_CARD_WRAP_CLASS}>
          <div className={QR_FRAME_CLASS}>
            <Spin />
          </div>
        </div>
        <p className={QR_SCAN_HINT_CLASS}>{t("channels.qrLoading")}</p>
      </div>
    );
  }

  function renderQqPanel() {
    const s = qrState;
    if (s.phase === "loading" || s.phase === "idle")
      return renderQrLoading(
        t("channels.qqQrStep1"),
        t("channels.qqQrStep2"),
        t("channels.qqQrStep3"),
      );
    if (s.phase === "qq_success") {
      const retrySave = () =>
        submitChannel(
          "qq",
          "qq",
          mergeDisplayConfig({
            app_id: s.appId,
            secret: s.secret,
            group_context: getQqGroupContextConfig(),
          }),
          true,
        );
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={t("channels.qqQrSuccess")}
            description={`App ID: ${s.appId}`}
            style={{ width: "100%", marginBottom: 12 }}
          />
          {renderQrAutoSaveStatus(retrySave)}
        </div>
      );
    }
    if (s.phase === "qq_ready") {
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.qqQrStep1"),
            t("channels.qqQrStep2"),
            t("channels.qqQrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              <QRCodeSVG value={s.qrcodeUrl} size={200} />
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>{t("channels.qqQrScanHint")}</p>
          <Button
            size="small"
            onClick={() => void startQqQr()}
            style={{ marginTop: 4 }}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startQqQr()}>
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    return null;
  }

  function renderWecomPanel() {
    const s = qrState;
    if (s.phase === "loading" || s.phase === "idle")
      return renderQrLoading(
        t("channels.qrStep1"),
        t("channels.qrStep2"),
        t("channels.qrStep3"),
      );
    if (s.phase === "wecom_success") {
      const retrySave = () =>
        submitChannel(
          "wecom",
          "wecom",
          mergeDisplayConfig({ bot_id: s.botId, secret: s.secret }),
          true,
        );
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={t("channels.wecomQrSuccess")}
            description={`Bot ID: ${s.botId}`}
            style={{ width: "100%", marginBottom: 12 }}
          />
          {renderQrAutoSaveStatus(retrySave)}
        </div>
      );
    }
    if (s.phase === "wecom_ready") {
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.qrStep1"),
            t("channels.qrStep2"),
            t("channels.qrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              <QRCodeSVG value={s.authUrl} size={200} />
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>{t("channels.qrScanHint")}</p>
          <Button
            size="small"
            onClick={() => void startWecomQr()}
            style={{ marginTop: 4 }}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startWecomQr()}>
            {t("channels.qrRetryBtn")}
          </Button>
        </div>
      );
    }
    return null;
  }

  function renderWeixinPanel() {
    const s = qrState;
    if (s.phase === "loading" || s.phase === "idle")
      return renderQrLoading(
        t("channels.weixinQrStep1"),
        t("channels.weixinQrStep2"),
        t("channels.weixinQrStep3"),
      );
    if (s.phase === "weixin_success") {
      const weixinConfig = mergeDisplayConfig({
        accounts: [
          {
            account_id: s.accountId || "weixin",
            token: s.token,
            base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
            bot_uin: s.accountId || "",
          },
        ],
        bot_uin: s.accountId || "",
        token: s.token,
        base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
      });
      const retrySave = () =>
        submitChannel("weixin", "weixin", weixinConfig, true);
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={t("channels.weixinQrSuccess")}
            description={t("channels.weixinAccountId", { id: s.accountId })}
            style={{ width: "100%", marginBottom: 12 }}
          />
          {renderQrAutoSaveStatus(retrySave)}
        </div>
      );
    }
    if (s.phase === "weixin_ready") {
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.weixinQrStep1"),
            t("channels.weixinQrStep2"),
            t("channels.weixinQrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              <QRCodeSVG value={s.qrcodeUrl} size={200} />
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>{t("channels.weixinQrScanHint")}</p>
          <Button
            size="small"
            onClick={() => void startWeixinQr()}
            style={{ marginTop: 4 }}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startWeixinQr()}>
            {t("channels.qrRetryBtn")}
          </Button>
        </div>
      );
    }
    return null;
  }

  function renderDingtalkPanel() {
    const s = qrState;
    if (s.phase === "loading" || s.phase === "idle") {
      return renderQrLoading(
        t("channels.dingtalkQrStep1"),
        t("channels.dingtalkQrStep2"),
        t("channels.dingtalkQrStep3"),
      );
    }
    if (s.phase === "dingtalk_success") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={t("channels.dingtalkBindSuccess")}
            style={{ width: "100%" }}
          />
        </div>
      );
    }
    if (s.phase === "dingtalk_ready") {
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.dingtalkQrStep1"),
            t("channels.dingtalkQrStep2"),
            t("channels.dingtalkQrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              <QRCodeSVG value={s.qrcodeUrl} size={200} />
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>
            {t("channels.dingtalkQrScanHint")}
          </p>
          <p className={QR_SCAN_HINT_CLASS}>
            {t("channels.dingtalkUserCode")}: <code>{s.userCode}</code>
          </p>
          <Button
            size="small"
            onClick={() => void startDingtalkQr()}
            style={{ marginTop: 4 }}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startDingtalkQr()}>
            {t("channels.qrRetryBtn")}
          </Button>
        </div>
      );
    }
    return null;
  }

  function renderFeishuPanel() {
    const s = qrState;
    const feishuPending =
      s.phase === "idle" ||
      s.phase === "loading" ||
      s.phase === "feishu_creating" ||
      s.phase === "feishu_progress";
    if (feishuPending || s.phase === "feishu_qr") {
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.feishuQrStep1"),
            t("channels.feishuQrStep2"),
            t("channels.feishuQrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              {s.phase === "feishu_qr" ? (
                <QRCodeSVG value={s.qrUrl} size={200} />
              ) : (
                <Spin />
              )}
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>
            {s.phase === "feishu_qr"
              ? t("channels.feishuQrScanHint")
              : t("channels.qrLoading")}
          </p>
          <Button
            size="small"
            style={{
              marginTop: 4,
              visibility: s.phase === "feishu_qr" ? "visible" : "hidden",
            }}
            onClick={() => void startFeishuCreator("feishu", true)}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "feishu_done") {
      const retrySave = () =>
        submitChannel(
          "feishu",
          "feishu",
          mergeDisplayConfig({
            app_id: s.appId,
            app_secret: s.appSecret,
            ...(s.openId ? { open_id: s.openId } : {}),
          }),
          true,
        );
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={
              s.botName
                ? t("channels.feishuCreateSuccessNamed", { name: s.botName })
                : t("channels.feishuCreateSuccess")
            }
            style={{ width: "100%", marginBottom: 12 }}
          />
          {s.manageUrl && (
            <a
              href={s.manageUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 13, marginBottom: 12, display: "block" }}
            >
              {t("channels.feishuManageBot")}
            </a>
          )}
          {renderQrAutoSaveStatus(retrySave)}
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startFeishuCreator("feishu", true)}>
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    return renderQrLoading(
      t("channels.feishuQrStep1"),
      t("channels.feishuQrStep2"),
      t("channels.feishuQrStep3"),
    );
  }

  function renderYuanbaoPanel() {
    const s = qrState;
    if (
      s.phase === "idle" ||
      s.phase === "loading" ||
      s.phase === "yuanbao_creating" ||
      s.phase === "yuanbao_progress"
    ) {
      return renderQrLoading(
        t("channels.yuanbaoQrStep1"),
        t("channels.yuanbaoQrStep2"),
        t("channels.yuanbaoQrStep3"),
      );
    }
    if (s.phase === "yuanbao_scan") {
      const qrValue = s.scanUrl ?? s.scanCode;
      return (
        <div className={QR_PANEL_CLASS}>
          {renderQrSteps(
            t("channels.yuanbaoQrStep1"),
            t("channels.yuanbaoQrStep2"),
            t("channels.yuanbaoQrStep3"),
          )}
          <div className={QR_CARD_WRAP_CLASS}>
            <div className={QR_FRAME_CLASS}>
              <QRCodeSVG value={qrValue} size={200} />
            </div>
          </div>
          <p className={QR_SCAN_HINT_CLASS}>
            {t("channels.yuanbaoQrScanHint")}
          </p>
          <Button
            size="small"
            onClick={() => void startYuanbaoCreator()}
            style={{ marginTop: 4 }}
          >
            {t("channels.qrRegenerate")}
          </Button>
        </div>
      );
    }
    if (s.phase === "yuanbao_done") {
      const retrySave = () =>
        submitChannel(
          "yuanbao",
          "yuanbao",
          mergeDisplayConfig({
            app_key: s.appKey,
            app_secret: s.appSecret,
            api_domain: YUANBAO_DEFAULT_API_DOMAIN,
            ws_url: YUANBAO_DEFAULT_WS_URL,
          }),
          true,
        );
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="success"
            message={t("channels.yuanbaoCreateSuccess")}
            style={{ width: "100%", marginBottom: 12 }}
          />
          {renderQrAutoSaveStatus(retrySave)}
        </div>
      );
    }
    if (s.phase === "error") {
      return (
        <div className={QR_PANEL_CLASS}>
          <Alert
            type="error"
            message={s.reason}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <Button onClick={() => void startYuanbaoCreator()}>
            {t("channels.qrRetryBtn")}
          </Button>
        </div>
      );
    }
    return renderQrLoading(
      t("channels.yuanbaoQrStep1"),
      t("channels.yuanbaoQrStep2"),
      t("channels.yuanbaoQrStep3"),
    );
  }
  switch (selectedKind) {
    case "qq":
      return renderQqPanel();
    case "wecom":
      return renderWecomPanel();
    case "weixin":
      return renderWeixinPanel();
    case "dingtalk":
      return renderDingtalkPanel();
    case "feishu":
      return renderFeishuPanel();
    case "yuanbao":
      return renderYuanbaoPanel();
    default:
      return null;
  }
}
