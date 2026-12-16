import { Modal } from "@/ui";
import { useTranslation } from "react-i18next";
import type { CronJobSpecOutput } from "../../../../api/types";

interface ExecuteNowModalProps {
  open: boolean;
  job: CronJobSpecOutput | null;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirmation dialog for the "run task now" action using standard Modal chrome. */
export function ExecuteNowModal({
  open,
  job,
  loading = false,
  onCancel,
  onConfirm,
}: ExecuteNowModalProps) {
  const { t } = useTranslation();

  return (
    <Modal
      open={open}
      title={t("cronJobs.executeNowConfirmTitle")}
      onCancel={onCancel}
      onOk={onConfirm}
      okText={t("cronJobs.executeNowConfirmOk")}
      cancelText={t("common.cancel")}
      confirmLoading={loading}
      cancelButtonProps={{ disabled: loading }}
      centered
      width={416}
      maskClosable={!loading}
    >
      <div className="pt-1">
        <p className="m-0 text-sm leading-[1.55] text-muted-foreground">
          {t("cronJobs.executeNowConfirmContent")}
        </p>
        {job?.name ? (
          <div className="mt-3 w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm font-medium break-words text-foreground">
            {job.name}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
