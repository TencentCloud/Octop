import { Modal, Button } from "@/ui";
import { useTranslation } from "react-i18next";
import type { CronJobSpecOutput } from "../../../../api/types";

const ACTION_BTN_CLASS =
  "h-10 flex-1 rounded-sm max-[480px]:w-full max-[480px]:flex-none";

interface ExecuteNowModalProps {
  open: boolean;
  job: CronJobSpecOutput | null;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Polished confirm dialog for the "run task now" action. */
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
      onCancel={onCancel}
      footer={null}
      centered
      width={400}
      closable={false}
      maskClosable
    >
      <div className="flex flex-col items-center px-1 pt-1 pb-0 text-center">
        <p className="m-0 text-sm leading-[1.55] text-muted-foreground">
          {t("cronJobs.executeNowConfirmContent")}
        </p>
        {job?.name ? (
          <div className="mt-4 w-full rounded-[10px] border border-border bg-muted px-3.5 py-2.5 text-sm break-words text-foreground">
            {job.name}
          </div>
        ) : null}
      </div>
      <div className="mt-6 flex gap-3 max-[480px]:flex-col-reverse">
        <Button
          onClick={onCancel}
          disabled={loading}
          className={ACTION_BTN_CLASS}
        >
          {t("common.cancel")}
        </Button>
        <Button
          type="primary"
          loading={loading}
          onClick={onConfirm}
          className={ACTION_BTN_CLASS}
        >
          {t("cronJobs.executeNowConfirmOk")}
        </Button>
      </div>
    </Modal>
  );
}
