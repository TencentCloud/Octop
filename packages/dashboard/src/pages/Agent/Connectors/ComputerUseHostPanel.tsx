/**
 * ComputerUseHostPanel — host-platform setup section for the `open-computer-use`
 * connector drawer: macOS permissions and Linux desktop target selection.
 *
 * Host CLI detection and installation live in the drawer's shared
 * `isHostCliConnector` bar (same flow as Feishu CLI).
 */

import { useCallback, useEffect, useState } from "react";
import { App, Button, Tooltip } from "@octop/ui";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  computerUseApi,
  type ComputerUsePermission,
  type ComputerUseStatus,
  type ComputerUseTarget,
} from "../../../api/modules/computerUse";
import type { ConnectorCliInstallResult } from "../../../api/modules/connectors";
import DesktopTargetModal from "./DesktopTargetModal";
import styles from "./ComputerUseHostPanel.module.less";

interface ComputerUseHostPanelProps {
  open: boolean;
  cliInfo: ConnectorCliInstallResult | null;
  refreshKey: number;
}

const PERMISSIONS: Array<{
  key: ComputerUsePermission;
  field: "accessibility" | "screen_recording";
}> = [
  { key: "accessibility", field: "accessibility" },
  { key: "screenRecording", field: "screen_recording" },
];

export default function ComputerUseHostPanel({
  open,
  cliInfo,
  refreshKey,
}: ComputerUseHostPanelProps) {
  const cliInstalled = cliInfo?.installed === true;
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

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
    if (!open) return;
    void refreshStatus();
  }, [open, cliInstalled, refreshKey, refreshStatus]);

  const pickTarget = async (target: ComputerUseTarget) => {
    setSaving(true);
    try {
      setStatus(await computerUseApi.setTarget(target));
      setPickerOpen(false);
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

  if (!status || (!isMac && !isLinux)) {
    return null;
  }

  return (
    <section className={styles.panel} aria-label={t("computerUse.title")}>
      <div className={styles.rows}>
        {isLinux ? (
          <div className={styles.row}>
            <StatusIcon ok={Boolean(status.display)} />
            <span className={styles.rowLabel}>{t("computerUse.desktop")}</span>
            <span className={styles.rowValue}>{desktopText}</span>
            {canPick ? (
              <Button
                size="small"
                type="link"
                onClick={() => setPickerOpen(true)}
              >
                {t("computerUse.changeTarget")}
              </Button>
            ) : null}
            {status.remote_desktop || !status.display ? (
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

        {isMac && status.installed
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
        open={pickerOpen}
        desktops={desktops}
        current={status.target}
        confirming={saving}
        enabling={false}
        onConfirm={(target) => void pickTarget(target)}
        onCancel={() => setPickerOpen(false)}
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
