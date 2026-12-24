/**
 * DesktopTargetModal — asks which desktop computer use should operate when Octop
 * can reach two: the desktop session it runs in ("this computer") and its
 * virtual remote desktop. Shown when the user turns computer use on, and from
 * the card's "Change" button.
 */

import { useEffect, useState } from "react";
import { Modal } from "antd";
import { Monitor, MonitorSmartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  ComputerUseDesktop,
  ComputerUseTarget,
} from "../../../api/modules/computerUse";
import styles from "./ComputerUseCard.module.less";

interface DesktopTargetModalProps {
  open: boolean;
  desktops: ComputerUseDesktop[];
  current?: ComputerUseTarget | null;
  confirming?: boolean;
  /** Turning computer use on (default) or only switching the desktop. */
  enabling?: boolean;
  onConfirm: (target: ComputerUseTarget) => void;
  onCancel: () => void;
}

/** Pre-select the user's last pick, else a remote desktop someone is watching. */
export function suggestedTarget(
  desktops: ComputerUseDesktop[],
  current?: ComputerUseTarget | null,
): ComputerUseTarget {
  if (current && desktops.some((d) => d.id === current)) return current;
  const remote = desktops.find((d) => d.id === "remote");
  if (remote?.connected) return "remote";
  return desktops[0]?.id ?? "local";
}

export default function DesktopTargetModal({
  open,
  desktops,
  current,
  confirming,
  enabling = true,
  onConfirm,
  onCancel,
}: DesktopTargetModalProps) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<ComputerUseTarget>(() =>
    suggestedTarget(desktops, current),
  );

  useEffect(() => {
    if (open) setPicked(suggestedTarget(desktops, current));
  }, [open, desktops, current]);

  return (
    <Modal
      open={open}
      title={t("computerUse.targetTitle")}
      okText={enabling ? t("computerUse.targetConfirm") : t("common.confirm")}
      cancelText={t("common.cancel")}
      confirmLoading={confirming}
      onOk={() => onConfirm(picked)}
      onCancel={onCancel}
      destroyOnHidden
      width={520}
    >
      <p className={styles.modalLead}>{t("computerUse.targetLead")}</p>
      <div
        className={styles.targets}
        role="radiogroup"
        aria-label={t("computerUse.targetTitle")}
      >
        {desktops.map((desktop) => {
          const selected = picked === desktop.id;
          const Icon = desktop.id === "remote" ? MonitorSmartphone : Monitor;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              key={desktop.id}
              className={selected ? styles.targetSelected : styles.target}
              onClick={() => setPicked(desktop.id)}
            >
              <Icon size={22} className={styles.targetIcon} />
              <span className={styles.targetBody}>
                <span className={styles.targetTitle}>
                  {t(`computerUse.target.${desktop.id}.title`)}
                  <span className={styles.targetDisplay}>
                    {desktop.display}
                  </span>
                  {desktop.connected ? (
                    <span className={styles.pillOn}>
                      {t("computerUse.connected")}
                    </span>
                  ) : null}
                </span>
                <span className={styles.targetDesc}>
                  {t(`computerUse.target.${desktop.id}.desc`)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
