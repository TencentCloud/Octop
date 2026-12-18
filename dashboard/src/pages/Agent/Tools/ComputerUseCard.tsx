/**
 * ComputerUseCard — per-expert "Computer use" switch on the built-in tools tab.
 *
 * Built on the bundled Open Computer Use runtime: the switch enables the
 * `open-computer-use` skill and its MCP connector; the card also shows whether
 * the runtime is present and, on macOS, the two permissions it needs. On Linux
 * it names the desktop it operates (Octop's remote desktop on a headless server)
 * and links to the remote desktop page to watch the expert work.
 */

import { useCallback, useEffect, useState } from "react";
import { App, Button, Switch, Tooltip } from "antd";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { getConnectorLogo } from "../../../assets/connectors";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  computerUseApi,
  type AgentComputerUse,
  type ComputerUsePermission,
  type ComputerUseStatus,
  type ComputerUseTarget,
} from "../../../api/modules/computerUse";
import DesktopTargetModal from "./DesktopTargetModal";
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
  const navigate = useNavigate();
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [agent, setAgent] = useState<AgentComputerUse | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<{
    error: string | null;
    command: string;
  } | null>(null);
  // Open while asking which desktop to operate; `enable` turns the switch on after.
  const [picker, setPicker] = useState<{ enable: boolean } | null>(null);

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    try {
      const fresh = await computerUseApi.status();
      setStatus(fresh);
      if (fresh.installed) setInstallError(null);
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
    if (saving) return;
    if (enabled) {
      // Two desktops reachable (this computer and the remote desktop): ask first.
      // The status probe can take a moment, so the switch shows busy meanwhile.
      setSaving(true);
      const fresh = await computerUseApi.status().catch(() => null);
      setSaving(false);
      if (fresh) setStatus(fresh);
      // Probe failed: decide from the status already on the card.
      const known = fresh ?? status;
      if ((known?.desktops?.length ?? 0) > 1) {
        setPicker({ enable: true });
        return;
      }
    }
    await applyEnabled(enabled);
  };

  const applyEnabled = async (enabled: boolean) => {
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

  const pickTarget = async (target: ComputerUseTarget) => {
    setSaving(true);
    try {
      setStatus(await computerUseApi.setTarget(target));
    } catch (err) {
      message.error(
        err instanceof Error ? err.message : t("toolSettings.saveFailed"),
      );
      setSaving(false);
      return;
    }
    setSaving(false);
    const enable = picker?.enable;
    setPicker(null);
    if (enable) await applyEnabled(true);
  };

  const requestPermissions = async () => {
    try {
      await computerUseApi.requestPermissions();
    } finally {
      void refreshStatus();
    }
  };

  const installRuntime = async () => {
    if (installing) return;
    setInstalling(true);
    setInstallError(null);
    try {
      const res = await computerUseApi.install();
      setStatus(res.status);
      if (res.ok) {
        message.success(t("computerUse.installSuccess"));
      } else {
        setInstallError({
          error: res.error ?? null,
          command: res.install_command,
        });
      }
    } catch (err) {
      setInstallError({
        error: err instanceof Error ? err.message : null,
        command: "npm install -g open-computer-use",
      });
    } finally {
      setInstalling(false);
    }
  };

  const isMac = status?.platform === "macos";
  const isLinux = status?.platform === "linux";
  const missing = status?.missing_components ?? [];
  const desktops = status?.desktops ?? [];
  const canPick = desktops.length > 1;
  const desktopText = !status?.display
    ? t("computerUse.desktopMissing")
    : status.remote_desktop
    ? t("computerUse.desktopRemote", { display: status.display })
    : canPick
    ? t("computerUse.desktopLocal", { display: status.display })
    : t("computerUse.desktopSession", { display: status.display });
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
          {status && !status.installed ? (
            <Button
              size="small"
              type="primary"
              loading={installing}
              onClick={() => void installRuntime()}
            >
              {installing
                ? t("computerUse.installing")
                : t("computerUse.install")}
            </Button>
          ) : null}
        </div>
        {installError && !status?.installed ? (
          <div className={styles.errorHint}>
            {installError.error ? (
              <p className={styles.errorText}>
                {t("computerUse.installFailed", { error: installError.error })}
              </p>
            ) : null}
            <p className={styles.hint}>
              {t("computerUse.installFailedManual", {
                command: installError.command,
              })}
            </p>
          </div>
        ) : null}

        {isLinux ? (
          <div className={styles.row}>
            <StatusIcon ok={Boolean(status?.display)} />
            <span className={styles.rowLabel}>{t("computerUse.desktop")}</span>
            <span className={styles.rowValue}>{desktopText}</span>
            {canPick ? (
              <Button
                size="small"
                type="link"
                onClick={() => setPicker({ enable: false })}
              >
                {t("computerUse.changeTarget")}
              </Button>
            ) : null}
            {status?.remote_desktop || !status?.display ? (
              <Button
                size="small"
                type="link"
                onClick={() => navigate("/remote-desktop/desktop")}
              >
                {t("computerUse.openRemoteDesktop")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {isLinux && missing.includes("desktop") ? (
          <p className={styles.hint}>{t("computerUse.desktopHint")}</p>
        ) : null}
        {isLinux && missing.includes("at-spi2-core") ? (
          <p className={styles.hint}>{t("computerUse.atspiHint")}</p>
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

      <DesktopTargetModal
        open={picker !== null}
        desktops={desktops}
        current={status?.target}
        confirming={saving}
        enabling={picker?.enable ?? true}
        onConfirm={(target) => void pickTarget(target)}
        onCancel={() => setPicker(null)}
      />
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
