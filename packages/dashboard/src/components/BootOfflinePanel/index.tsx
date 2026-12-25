import { Button, Result } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { OctopEmptyMascot } from "../EmptyState";

interface BootOfflinePanelProps {
  /** Defaults to a full page reload. */
  onRetry?: () => void;
}

/**
 * Full-viewport panel when startup health / setup / auth probes cannot reach
 * the API (offline or backend down). Prefer this over a blank spinner shell.
 */
export default function BootOfflinePanel({ onRetry }: BootOfflinePanelProps) {
  const { t } = useTranslation();

  const handleRetry = () => {
    if (onRetry) {
      onRetry();
      return;
    }
    window.location.reload();
  };

  return (
    <div
      role="alert"
      className="box-border flex h-dvh items-center justify-center bg-sidebar px-6 pt-6 pb-[18vh]"
    >
      <Result
        icon={<OctopEmptyMascot />}
        title={t("errors.offlineTitle")}
        subTitle={t("errors.offlineSubtitle")}
        extra={
          <Button type="primary" onClick={handleRetry}>
            {t("errors.retry")}
          </Button>
        }
      />
    </div>
  );
}
