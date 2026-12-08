import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, App, Button } from "@/ui";
import { Copy, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@octop/ui";

import {
  decisionApi,
  type LayaPhase,
  type LayaStatus,
} from "../../../../api/modules/decision";
import { copyText } from "../../../../utils/copyText";
import { apiErrorMessage } from "../../../../utils/apiError";

const PHASE_CLASS = "text-xs text-muted-foreground";
const STATUS_ITEM_CLASS =
  "inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2 py-[5px] text-xs leading-none text-muted-foreground";
const STATUS_DOT_CLASS = "size-[7px] rounded-full bg-[var(--muted-foreground)]";
const MONO_BOX_CLASS =
  "overflow-auto rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs leading-[1.5] whitespace-pre-wrap text-muted-foreground";

const EMPTY: LayaStatus = {
  installed: false,
  running: false,
  managed: false,
  phase: "missing",
  endpoint: "",
  port: 8000,
  command: "",
  logs: [],
};

export function LayaLocalInstall({
  active,
  onReady,
  onStatusChange,
}: {
  active: boolean;
  onReady: () => void;
  onStatusChange: (status: LayaStatus) => void;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [status, setStatus] = useState<LayaStatus>(EMPTY);
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement | null>(null);
  const installRef = useRef<AbortController | null>(null);

  const apply = useCallback(
    (next: LayaStatus) => {
      setStatus(next);
      onStatusChange(next);
      if (next.logs.length > 0) setLogs(next.logs);
    },
    [onStatusChange],
  );

  useEffect(() => {
    let cancelled = false;
    void decisionApi
      .layaStatus()
      .then((next) => {
        if (cancelled) return;
        apply(next);
        if (next.phase === "installing") startInstall();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      installRef.current?.abort();
    };
    // Attach once when the Laya drawer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status.phase !== "starting") return undefined;
    const timer = window.setInterval(() => {
      void decisionApi
        .layaStatus()
        .then(apply)
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [apply, status.phase]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  const startInstall = () => {
    if (installRef.current) return;
    setStatus((prev) => ({ ...prev, phase: "installing" }));
    setLogs([]);
    installRef.current = decisionApi.installLaya(
      (line) => setLogs((prev) => [...prev, line]),
      (success) => {
        installRef.current = null;
        void decisionApi
          .layaStatus()
          .then((next) => {
            apply(next);
            if (success) {
              onReady();
              message.success(t("models.decisionLayaReadyHint"));
            }
          })
          .catch(() => {
            setStatus((prev) => ({
              ...prev,
              phase: success ? "running" : "failed",
            }));
          });
      },
    );
  };

  const phaseLabel: Record<LayaPhase, string> = {
    missing: t("models.decisionLayaMissing"),
    installing: t("models.decisionLayaInstalling"),
    starting: t("models.decisionLayaStarting"),
    running: t("models.decisionLayaRunning"),
    stopped: t("models.decisionLayaStopped"),
    failed: t("models.decisionLayaFailed"),
  };

  const copyLog = async () => {
    const body =
      logs.length > 0 ? logs.join("\n") : t("common.installLogEmpty");
    const command = status.command ? `\n${status.command}\n` : "";
    const payload = `${t("models.decisionLayaFailed")}\n${t(
      "models.decisionLayaFailGuide",
    )}\n${command}\n${body}`;
    const ok = await copyText(payload);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  };

  const copyCommand = async () => {
    if (!status.command) return;
    const ok = await copyText(status.command);
    if (ok) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  };

  const run = async (action: "start" | "stop") => {
    setBusy(true);
    try {
      const next =
        action === "start"
          ? await decisionApi.startLaya()
          : await decisionApi.stopLaya();
      apply(next);
    } catch (error) {
      message.error(apiErrorMessage(error, t("common.saveFailed"), t));
    } finally {
      setBusy(false);
    }
  };

  const showLog =
    status.phase === "installing" ||
    status.phase === "starting" ||
    status.phase === "failed" ||
    logs.length > 0;
  const external = status.running && !status.managed;

  return (
    <div className="mb-[18px] flex flex-col gap-2.5 rounded-md border border-border bg-background p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="mb-3 text-[13px] font-semibold text-foreground">
          {t("models.decisionLayaInstallTitle")}
        </span>
        <span className={PHASE_CLASS}>{phaseLabel[status.phase]}</span>
      </div>
      <p className="m-0 text-xs leading-[1.5] text-muted-foreground">
        {t("models.decisionLayaInstallDesc")}
      </p>
      <div className="flex flex-wrap gap-2">
        <span
          className={cn(
            STATUS_ITEM_CLASS,
            status.running &&
              "border-[color-mix(in_srgb,#10b981_28%,transparent)] bg-success/10 text-[#047857]",
          )}
        >
          <span
            className={cn(
              STATUS_DOT_CLASS,
              status.running && "bg-[#10b981]",
            )}
          />
          {status.running
            ? t("models.decisionServiceReady")
            : t("models.decisionServiceNotReady")}
        </span>
        <span
          className={cn(
            STATUS_ITEM_CLASS,
            active &&
              "border-[color-mix(in_srgb,var(--primary)_28%,transparent)] bg-primary/10 text-primary",
          )}
        >
          <span
            className={cn(
              STATUS_DOT_CLASS,
              active && "bg-primary",
            )}
          />
          {active
            ? t("models.decisionDefaultActive")
            : t("models.decisionDefaultInactive")}
        </span>
      </div>
      {status.command ? (
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className={PHASE_CLASS}>
              {t("models.decisionLayaCommand")}
            </span>
            <Button
              size="small"
              icon={<Copy size={14} />}
              onClick={() => void copyCommand()}
            >
              {t("models.decisionLayaCopyCommand")}
            </Button>
          </div>
          <pre className={cn(MONO_BOX_CLASS, "mt-2 mb-0 max-h-[140px]")}>
            {status.command}
          </pre>
        </div>
      ) : null}
      {external ? (
        <Alert
          type="info"
          showIcon
          message={t("models.decisionLayaExternal")}
        />
      ) : null}
      {(status.phase === "installing" || status.phase === "starting") && (
        <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <RefreshCw size={14} className="animate-spin" />
          {phaseLabel[status.phase]}
        </div>
      )}
      {showLog ? (
        <div ref={logRef} className={cn(MONO_BOX_CLASS, "max-h-[220px]")}>
          {logs.length === 0 ? (
            <div>{t("models.decisionLayaInstalling")}</div>
          ) : (
            logs.map((line, index) => (
              <div key={`${index}-${line}`}>{line}</div>
            ))
          )}
        </div>
      ) : null}
      {status.phase === "failed" ? (
        <Alert
          type="error"
          showIcon
          message={t("models.decisionLayaFailed")}
          description={t("models.decisionLayaFailGuide")}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {external ? (
          <Button type="primary" onClick={onReady}>
            {t("models.decisionLayaUseLocal")}
          </Button>
        ) : null}
        {!external &&
        (status.phase === "missing" || status.phase === "failed") ? (
          <Button type="primary" onClick={startInstall}>
            {status.phase === "failed"
              ? t("models.decisionLayaInstallRetry")
              : t("models.decisionLayaInstall")}
          </Button>
        ) : null}
        {!external && status.phase === "stopped" ? (
          <>
            <Button
              type="primary"
              loading={busy}
              onClick={() => void run("start")}
            >
              {t("models.decisionLayaStart")}
            </Button>
            <Button onClick={startInstall}>
              {t("models.decisionLayaInstallRetry")}
            </Button>
          </>
        ) : null}
        {status.managed && status.phase === "running" ? (
          <Button loading={busy} onClick={() => void run("stop")}>
            {t("models.decisionLayaStop")}
          </Button>
        ) : null}
        {status.phase === "failed" ? (
          <Button icon={<Copy size={14} />} onClick={() => void copyLog()}>
            {t("common.copyErrorForOctop")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
