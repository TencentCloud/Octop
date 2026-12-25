import { Segmented } from "antd";
import { useTranslation } from "react-i18next";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Experts also split cloud-collab shadows out of local. */
  includeCloud?: boolean;
  /** Admins can widen the list to experts created by every user. */
  includeAllUsers?: boolean;
};

/** All / Local / Shared, with optional Cloud and admin-only All experts segments. */
export function ResourceAudienceFilter({
  value,
  onChange,
  includeCloud = false,
  includeAllUsers = false,
}: Props) {
  const { t } = useTranslation();
  const options = [
    { value: "all", label: t("resourceAudience.all") },
    { value: "local", label: t("resourceAudience.local") },
    ...(includeCloud
      ? [{ value: "cloud", label: t("resourceAudience.cloud") }]
      : []),
    { value: "shared", label: t("resourceAudience.shared") },
    ...(includeAllUsers
      ? [{ value: "all_users", label: t("resourceAudience.allExperts") }]
      : []),
  ];
  return (
    <Segmented
      size="small"
      value={value}
      onChange={(next) => onChange(String(next))}
      options={options}
    />
  );
}
