import type { ReactNode } from "react";
import { Tag } from "antd";
import { useTranslation } from "react-i18next";

import { CopyableResourceId } from "../../../components/CopyableResourceId";
import { PluginIconView } from "./PluginIconView";
import styles from "./index.module.less";

/** Basic-info block, same shape as the expert profile drawer. */
export function PluginDetailIdentity({
  icon,
  name,
  id,
  description,
  version,
  author,
  trailing,
  crossOrigin,
  error,
  children,
}: {
  icon?: string | null;
  name?: string | null;
  id: string;
  description?: string | null;
  version?: string | null;
  author?: string | null;
  trailing?: ReactNode;
  crossOrigin?: "anonymous" | "use-credentials";
  error?: string | null;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const displayAuthor = author?.trim() || t("plugins.officialAuthor");

  return (
    <section className={styles.drawerSection}>
      <h4 className={styles.drawerSectionTitle}>{t("plugins.detailInfo")}</h4>
      <div className={styles.profileNameRow}>
        <PluginIconView
          icon={icon}
          size={28}
          className={styles.profileIcon}
          crossOrigin={crossOrigin}
        />
        <div className={styles.profileName}>{name || id}</div>
        {version?.trim() ? (
          <span className={styles.profileVersion}>v{version.trim()}</span>
        ) : null}
        <CopyableResourceId
          label={t("plugins.colPluginId")}
          value={id}
          copyTitle={t("skills.copyId")}
        />
      </div>
      {error ? <p className={styles.profileError}>{error}</p> : null}
      {description || !error ? (
        <p className={styles.profileDesc}>
          {description || t("plugins.noDescription")}
        </p>
      ) : null}
      <div className={styles.profileTrailing}>
        <Tag bordered={false}>
          {t("plugins.colAuthor")}: {displayAuthor}
        </Tag>
        {trailing}
      </div>
      {children}
    </section>
  );
}
