/**
 * ComputerUseCard — per-expert "Computer use" switch on the built-in tools tab.
 *
 * Built on the bundled Open Computer Use runtime: the switch enables the
 * `open-computer-use` skill and its MCP connector; the card also shows whether
 * the runtime is present and, on macOS, the two permissions it needs.
 */

import { useCallback, useEffect, useState } from "react";
import { App, Button, Switch, Tooltip } from "antd";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { getConnectorLogo } from "../../../assets/connectors";
import { useTranslation } from "react-i18next";
import {
  computerUseApi,
  type AgentComputerUse,
  type ComputerUsePermission,
  type ComputerUseStatus,
} from "../../../api/modules/computerUse";
import styles from "./ComputerUseCard.module.less";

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
  const { message } = App.useApp();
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
    <section className={styles.card} aria-label={t("computerUse.title")}>
      <div className={styles.header}>
        <span className={styles.icon}>
          <img src={getConnectorLogo("open-computer-use")} alt="" />
        </span>
        <div className={styles.titleBlock}>
          <div className={styles.titleRow}>
            <span className={styles.title}>{t("computerUse.title")}</span>
            {agent?.enabled ? (
              <span className={status?.ready ? styles.pillOn : styles.pillWarn}>
                {status?.ready
                  ? t("computerUse.stateReady")
                  : t("computerUse.stateNeedsSetup")}
              </span>
            ) : null}
          </div>
          <p className={styles.desc}>{t("computerUse.desc")}</p>
        </div>
        <Switch
          checked={Boolean(agent?.enabled)}
          loading={saving}
          disabled={agent === null}
          onChange={(value) => void toggle(value)}
          aria-label={t("computerUse.title")}
        />
      </div>

      <div className={styles.rows}>
        <div className={styles.row}>
          <StatusIcon ok={Boolean(status?.installed)} />
          <span className={styles.rowLabel}>{t("computerUse.runtime")}</span>
          <span className={styles.rowValue}>{runtimeText}</span>
        </div>
        {status && !status.installed ? (
          <p className={styles.hint}>{t("computerUse.installHint")}</p>
        ) : null}

        {isMac && status?.installed
          ? PERMISSIONS.map(({ key, field }) => {
              const granted = Boolean(status[field]);
              return (
                <div className={styles.row} key={key}>
                  <StatusIcon ok={granted} />
                  <span className={styles.rowLabel}>
                    {t(`computerUse.permissions.${key}`)}
                  </span>
                  <span className={styles.rowValue}>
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
          <p className={styles.hint}>{t("computerUse.permissionHint")}</p>
        ) : null}

        <div className={styles.actions}>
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
    <CheckCircle2 size={15} className={styles.ok} />
  ) : (
    <CircleAlert size={15} className={styles.warn} />
  );
}
