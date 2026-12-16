import { Modal } from "antd";
import { useTranslation } from "react-i18next";
import type { CronJobSpecOutput } from "../../../../api/types";
import styles from "../index.module.less";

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
      <div className={styles.executeModalBody}>
        <p className={styles.executeModalDesc}>
          {t("cronJobs.executeNowConfirmContent")}
        </p>
        {job?.name ? (
          <div className={styles.executeModalHighlight}>{job.name}</div>
        ) : null}
      </div>
    </Modal>
  );
}
