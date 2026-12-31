/**
 * OpenSandbox host environment panel for the OpenSandbox backend drawer.
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Spin, Typography } from "@octop/ui";
import { message } from "@/utils/message";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";
import { copyText } from "@/utils/copyText";

const STATUS_ROW_CLASS =
  "flex items-start gap-2 rounded-sm border border-border bg-background px-3 py-2.5";
const STATUS_TEXT_CLASS = "text-[13px] leading-normal text-muted-foreground";
const SECTION_CLASS = "flex flex-col gap-2 border-t border-border pt-3";
const SECTION_TITLE_CLASS = "text-[13px] font-semibold text-foreground";
const SECTION_DESC_CLASS = "m-0 text-xs leading-[1.55] text-muted-foreground";
const ACTIONS_CLASS = "flex flex-wrap items-center gap-2";
const PRE_BLOCK_BASE_CLASS =
  "m-0 max-h-40 overflow-auto rounded-sm border border-border bg-background px-3 py-2.5 leading-[1.55] wrap-break-word whitespace-pre-wrap text-muted-foreground";

export type OpenSandboxEnvStatus =
  | "ready"
  | "installed"
  | "missing"
  | "docker_missing"
  | "skipped"
  | "degraded";

export interface OpenSandboxEnvResult {
  status: OpenSandboxEnvStatus;
  reason?: string;
  detail?: string;
  platform?: string;
  cli?: boolean;
  docker?: boolean;
  api?: boolean;
  docs_url?: string;
  home_url?: string;
  install_script?: string;
  agent_prompt?: string;
  can_auto_install?: boolean;
  default_domain?: string;
  default_protocol?: string;
}

export function OpenSandboxEnvFooter({
  onDefaults,
}: {
  onDefaults?: (env: OpenSandboxEnvResult) => void;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [env, setEnv] = useState<OpenSandboxEnvResult | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await request<OpenSandboxEnvResult>(
        "/admin/storage-backends/opensandbox-status",
      );
      setEnv(result);
      if (onDefaults) onDefaults(result);
    } catch (err) {
      let detail = String(err);
      if (err instanceof Error) detail = err.message;
      setEnv({
        status: "degraded",
        detail,
      });
    }
    setLoading(false);
  }, [onDefaults]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleEnsure = async () => {
    setBusy(true);
    try {
      const result = await request<OpenSandboxEnvResult>(
        "/admin/storage-backends/ensure-opensandbox",
        { method: "POST" },
      );
      setEnv(result);
      if (onDefaults) onDefaults(result);
      let ready = false;
      if (result.status === "ready") ready = true;
      if (result.status === "installed") ready = true;
      if (ready) {
        message.success(t(`storage.opensandboxEnv.status.${result.status}`));
      } else {
        let detail = "";
        if (result.detail) detail = result.detail;
        message.warning(
          t(`storage.opensandboxEnv.status.${result.status}`, {
            detail,
          }),
        );
      }
    } catch (err) {
      let detail = String(err);
      if (err instanceof Error) detail = err.message;
      message.error(detail);
    }
    setBusy(false);
  };

  const handleCopyScript = async () => {
    const text = env?.install_script ?? "";
    if (!text) return;
    if (await copyText(text)) {
      message.success(t("storage.opensandboxEnv.copiedScript"));
    } else {
      message.error(t("storage.opensandboxEnv.copyFailed"));
    }
  };

  const handleCopyPrompt = async () => {
    const text = env?.agent_prompt ?? "";
    if (!text) return;
    if (await copyText(text)) {
      message.success(t("storage.opensandboxEnv.copiedPrompt"));
    } else {
      message.error(t("storage.opensandboxEnv.copyFailed"));
    }
  };

  const status = env?.status ?? "missing";
  const ok = status === "ready" || status === "installed";
  const StatusIcon = ok ? CheckCircle2 : AlertCircle;

  return (
    <div className="mt-5 flex flex-col gap-4 rounded-md border border-border bg-muted p-4">
      <div className="m-0 text-sm font-semibold text-foreground">
        {t("storage.opensandboxEnv.drawerTitle")}
      </div>

      {loading && !env ? (
        <div className={STATUS_ROW_CLASS}>
          <Spin size="small" />
          <span className={STATUS_TEXT_CLASS}>
            {t("storage.opensandboxEnv.checking")}
          </span>
        </div>
      ) : (
        <div className={STATUS_ROW_CLASS}>
          <StatusIcon
            size={16}
            className={
              ok
                ? "mt-0.5 shrink-0 text-[#52c41a]"
                : "mt-0.5 shrink-0 text-[#faad14]"
            }
            aria-hidden
          />
          <span className={STATUS_TEXT_CLASS}>
            {t(`storage.opensandboxEnv.status.${status}`, {
              detail: env?.detail ?? "",
            })}
          </span>
        </div>
      )}

      <section className={SECTION_CLASS}>
        <div className={SECTION_TITLE_CLASS}>
          {t("storage.opensandboxEnv.sectionAuto")}
        </div>
        <p className={SECTION_DESC_CLASS}>
          {env?.can_auto_install
            ? t("storage.opensandboxEnv.autoDescReady")
            : t("storage.opensandboxEnv.autoDescUnavailable")}
        </p>
        <div className={ACTIONS_CLASS}>
          <Button
            size="small"
            icon={<RefreshCw size={12} />}
            loading={loading}
            onClick={() => void refresh()}
          >
            {t("storage.opensandboxEnv.recheck")}
          </Button>
          {!ok ? (
            <Button
              size="small"
              type="primary"
              icon={<Download size={12} />}
              loading={busy}
              onClick={() => void handleEnsure()}
            >
              {env?.can_auto_install
                ? t("storage.opensandboxEnv.oneClickInstall")
                : t("storage.opensandboxEnv.tryInstall")}
            </Button>
          ) : null}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className={SECTION_TITLE_CLASS}>
          {t("storage.opensandboxEnv.sectionManual")}
        </div>
        <p className={SECTION_DESC_CLASS}>
          {t("storage.opensandboxEnv.manualDesc")}
        </p>
        {env?.install_script ? (
          <pre
            className={`${PRE_BLOCK_BASE_CLASS} [font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace] text-[11px]`}
          >
            {env.install_script}
          </pre>
        ) : null}
        <div className={ACTIONS_CLASS}>
          <Button
            size="small"
            icon={<Copy size={12} />}
            onClick={() => void handleCopyScript()}
            disabled={!env?.install_script}
          >
            {t("storage.opensandboxEnv.copyScript")}
          </Button>
          {env?.docs_url ? (
            <Typography.Link
              href={env.docs_url}
              target="_blank"
              rel="noreferrer"
              className="text-xs"
            >
              {t("storage.opensandboxEnv.docs")}
            </Typography.Link>
          ) : null}
          {env?.home_url ? (
            <Typography.Link
              href={env.home_url}
              target="_blank"
              rel="noreferrer"
              className="text-xs"
            >
              {t("storage.opensandboxEnv.home")}
            </Typography.Link>
          ) : null}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className={SECTION_TITLE_CLASS}>
          {t("storage.opensandboxEnv.sectionOctop")}
        </div>
        <p className={SECTION_DESC_CLASS}>
          {t("storage.opensandboxEnv.octopDesc")}
        </p>
        {env?.agent_prompt ? (
          <pre
            className={`${PRE_BLOCK_BASE_CLASS} [font-family:inherit] text-xs`}
          >
            {env.agent_prompt}
          </pre>
        ) : null}
        <div className={ACTIONS_CLASS}>
          <Button
            size="small"
            icon={<Copy size={12} />}
            onClick={() => void handleCopyPrompt()}
            disabled={!env?.agent_prompt}
          >
            {t("storage.opensandboxEnv.copyPrompt")}
          </Button>
        </div>
      </section>
    </div>
  );
}
