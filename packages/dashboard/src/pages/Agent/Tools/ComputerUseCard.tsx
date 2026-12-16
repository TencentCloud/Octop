/**
 * ComputerUseCard — per-expert "Computer use" switch on the built-in tools tab.
 *
 * Built on the bundled Open Computer Use runtime: the switch enables the
 * `open-computer-use` skill and its MCP connector; the card also shows whether
 * the runtime is present and, on macOS, the two permissions it needs.
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Switch, Tooltip, cn } from "@/ui";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { message } from "@/utils/message";
import { getConnectorLogo } from "../../../assets/connectors";
import { useTranslation } from "react-i18next";
import {
  computerUseApi,
  type AgentComputerUse,
  type ComputerUsePermission,
  type ComputerUseStatus,
} from "../../../api/modules/computerUse";

interface ComputerUseCardProps {
  agentId: string;
}

const PERMISSIONS: Array<{
  key: ComputerUsePermission;
  field: "accessibility" | "screen_recording";
}> = [
  { key: "accessibility", field: "accessibility" },
  { key: "screenRecording", field: "screen_recording" },
];

export default function ComputerUseCard({ agentId }: ComputerUseCardProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [agent, setAgent] = useState<AgentComputerUse | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    try {
      setStatus(await computerUseApi.status());
    } catch {
      setStatus(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void computerUseApi
      .getAgent(agentId)
      .then((res) => !cancelled && setAgent(res))
      .catch(() => !cancelled && setAgent(null));
    void refreshStatus();
    return () => {
      cancelled = true;
    };
  }, [agentId, refreshStatus]);

  const toggle = async (enabled: boolean) => {
    setSaving(true);
    try {
      setAgent(await computerUseApi.setAgent(agentId, enabled));
      if (enabled) void refreshStatus();
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("toolSettings.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const requestPermissions = async () => {
    try {
      await computerUseApi.requestPermissions();
    } finally {
      void refreshStatus();
    }
  };

  const isMac = status?.platform === "macos";
  const needsPermissions = Boolean(
    isMac && status?.installed && status.missing_permissions.length,
  );
  const runtimeText = !status
    ? t("computerUse.runtimeUnknown")
    : status.installed
    ? t("computerUse.runtimeReady", { version: status.version ?? "" })
    : t("computerUse.runtimeMissing");

  return (
    <section
      className="mr-3 mb-3 flex flex-col gap-3 rounded-[14px] border border-border bg-card px-4.5 py-4 shadow-[var(--shadow-surface)] max-md:mr-0"
      aria-label={t("computerUse.title")}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] shadow-[0_2px_6px_rgb(88_80_236/22%)]">
          <img
            className="block size-full"
            src={getConnectorLogo("open-computer-use")}
            alt=""
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[15px] font-bold text-foreground">
              {t("computerUse.title")}
            </span>
            {agent?.enabled ? (
              <span
                className={cn(
                  "rounded-full px-2 py-px text-[11px] font-medium",
                  status?.ready
                    ? "bg-success/10 text-success"
                    : "bg-warning/10 text-warning-foreground",
                )}
              >
                {status?.ready
                  ? t("computerUse.stateReady")
                  : t("computerUse.stateNeedsSetup")}
              </span>
            ) : null}
          </div>
          <p className="m-0 mt-1 text-[13px] leading-[1.5] text-muted-foreground">
            {t("computerUse.desc")}
          </p>
        </div>
        <Switch
          checked={Boolean(agent?.enabled)}
          loading={saving}
          disabled={agent === null}
          onChange={(value) => void toggle(value)}
          aria-label={t("computerUse.title")}
        />
      </div>

      <div className="flex flex-col gap-1.5 pl-12 max-md:pl-0">
        <div className="flex min-h-6 items-center gap-2 text-[13px]">
          <StatusIcon ok={Boolean(status?.installed)} />
          <span className="font-medium text-foreground">
            {t("computerUse.runtime")}
          </span>
          <span className="text-muted-foreground">{runtimeText}</span>
        </div>
        {status && !status.installed ? (
          <p className="m-0 text-xs leading-[1.5] text-muted-foreground">
            {t("computerUse.installHint")}
          </p>
        ) : null}

        {isMac && status?.installed
          ? PERMISSIONS.map(({ key, field }) => {
              const granted = Boolean(status[field]);
              return (
                <div
                  className="flex min-h-6 items-center gap-2 text-[13px]"
                  key={key}
                >
                  <StatusIcon ok={granted} />
                  <span className="font-medium text-foreground">
                    {t(`computerUse.permissions.${key}`)}
                  </span>
                  <span className="text-muted-foreground">
                    {granted
                      ? t("computerUse.granted")
                      : t("computerUse.notGranted")}
                  </span>
                  {!granted ? (
                    <Button
                      size="small"
                      type="link"
                      onClick={() => void computerUseApi.openPermission(key)}
                    >
                      {t("computerUse.openSettings")}
                    </Button>
                  ) : null}
                </div>
              );
            })
          : null}

        {needsPermissions ? (
          <p className="m-0 text-xs leading-[1.5] text-muted-foreground">
            {t("computerUse.permissionHint")}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {needsPermissions ? (
            <Button size="small" onClick={() => void requestPermissions()}>
              {t("computerUse.requestPermissions")}
            </Button>
          ) : null}
          <Tooltip title={t("computerUse.recheckHint")}>
            <Button
              size="small"
              type="text"
              loading={checking}
              onClick={() => void refreshStatus()}
            >
              {t("computerUse.recheck")}
            </Button>
          </Tooltip>
        </div>
      </div>
    </section>
  );
}

function StatusIcon({ ok }: { ok: boolean }) {
  return ok ? (
    <CheckCircle2 size={15} className="shrink-0 text-success" />
  ) : (
    <CircleAlert size={15} className="shrink-0 text-warning" />
  );
}
