import { FileText, GraduationCap, MessageSquareText, X } from "lucide-react";
import cx from "classnames";
import { useTranslation } from "react-i18next";
import styles from "./ComposerReferenceChip.module.less";

export default function ComposerReferenceChip({
  title,
  tooltip = title,
  kind = "history",
  onRemove,
}: {
  title: string;
  kind?: "history" | "expert" | "file";
  tooltip?: string;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const Icon = {
    history: MessageSquareText,
    expert: GraduationCap,
    file: FileText,
  }[kind];
  return (
    <span className={cx(styles.chip, styles[kind])} title={tooltip}>
      <Icon size={13} aria-hidden />
      <span className={styles.title}>{title}</span>
      {onRemove && (
        <button
          type="button"
          className={styles.remove}
          aria-label={t("common.delete")}
          onClick={onRemove}
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </span>
  );
}
