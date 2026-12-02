import { Input } from "antd";
import { useTranslation } from "react-i18next";
import styles from "./MemoryRuleField.module.less";

interface Props {
  id: string;
  kind: "keep" | "skip";
  value: string;
  onChange: (value: string) => void;
  inheritedRule?: string;
  disabled?: boolean;
  rows?: number;
}

export default function MemoryRuleField({
  id,
  kind,
  value,
  onChange,
  inheritedRule,
  disabled,
  rows = 3,
}: Props) {
  const { t } = useTranslation();
  const inherited = inheritedRule !== undefined;
  const keep = kind === "keep";
  const label = keep
    ? t("memory.settings.keepRulesLabel", "值得保留为长期记忆的信息")
    : t("memory.settings.skipRulesLabel", "应当跳过的信息");
  const placeholder = keep
    ? t(
        "memory.settings.builtinKeepSummary",
        "默认保留稳定的偏好、明确的决定、后续任务和可复用的经验。",
      )
    : t(
        "memory.settings.builtinSkipSummary",
        "默认跳过一次性提问、寒暄、未经确认的猜测，以及重试或超时等临时运行信息。",
      );

  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <Input.TextArea
        id={id}
        rows={rows}
        autoSize={inherited ? { minRows: 2, maxRows: 6 } : false}
        readOnly={inherited}
        disabled={disabled}
        showCount={!inherited}
        maxLength={2000}
        placeholder={placeholder}
        value={inheritedRule ?? value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
