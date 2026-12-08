/**
 * DesktopTargetModal — asks which desktop computer use should operate when Octop
 * can reach two: the desktop session it runs in ("this computer") and its
 * virtual remote desktop.
 */

import { useEffect, useState } from "react";
import { Modal } from "@/ui";
import { Monitor, MonitorSmartphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  ComputerUseDesktop,
  ComputerUseTarget,
} from "../../../api/modules/computerUse";
<<<<<<<< HEAD:packages/dashboard/src/pages/Agent/Connectors/DesktopTargetModal.tsx
import styles from "./ComputerUseHostPanel.module.less";
========
>>>>>>>> 40dbad98 (feat(frontend): migrate the dashboard to the pnpm workspace):packages/dashboard/src/pages/Agent/Tools/DesktopTargetModal.tsx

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
      <p className="m-0 mb-3 text-[13px] leading-[1.6] text-muted-foreground">
        {t("computerUse.targetLead")}
      </p>
      <div
        className="flex flex-col gap-2.5"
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
              className={`flex w-full cursor-pointer items-start gap-3 rounded-[10px] border bg-card p-3.5 text-left transition-[border-color,background] outline-none hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-accent)] ${
                selected ? "border-primary bg-primary/5" : "border-border"
              }`}
              onClick={() => setPicked(desktop.id)}
            >
              <Icon size={22} className="mt-0.5 shrink-0 text-primary" />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  {t(`computerUse.target.${desktop.id}.title`)}
                  <span className="text-xs font-normal text-muted-foreground">
                    {desktop.display}
                  </span>
                  {desktop.connected ? (
                    <span className="rounded-full bg-success/10 px-2 py-px text-[11px] font-medium text-success">
                      {t("computerUse.connected")}
                    </span>
                  ) : null}
                </span>
                <span className="text-xs leading-[1.5] text-muted-foreground">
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
